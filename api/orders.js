import { handle, only, send, body, fail, site, db, digits, log, publicOrder, storageReady, limit, notifyCustomer, notifyStaff, updateOrder } from "./_lib/core.js";
import { buildOrder, readPrescription } from "./_lib/neworder.js";

/* POST: place an order. Prices and delivery are recalculated on the server from the catalogue (api/_lib/neworder.js).
   POST { action: "rx-upload", id, phone, prescription }: the customer uploads the prescription for an order that was
   keyed in from WhatsApp or by phone without one (order number plus the last 4 digits of the phone, as for tracking). */
export default handle(async (req, res) => {
  if (!only(req, res, "POST")) return;
  if (!storageReady()) throw fail(503, "Online ordering isn't switched on yet. Please call the pharmacy to order.");
  const b = await body(req);
  if (b && b.action === "rx-upload") return send(res, 200, await uploadRx(req, b));
  const paused = (site().config.orders || {}).paused;
  if (paused) throw fail(503, `Online ordering is paused. ${paused}`);
  await limit(req, "orders", 10, 3600, "You've placed several orders in a short time. Please call the pharmacy if you need to place more.");

  const { o, file } = await buildOrder(b);
  await db.set("order:" + o.id, o);
  if (file) await db.set("rx:" + o.id, file);
  await db.index("orders", o.id, Date.parse(o.createdAt));
  await notifyCustomer(o, "placed"); await notifyStaff(o, "placed"); // one after the other: both write their result onto the order
  send(res, 201, { order: publicOrder(o) });
});

const waitingForRx = o => !!o && o.rx && !o.hasFile && o.status === "info_needed";

async function uploadRx(req, b) {
  await limit(req, "rx-upload", 8, 3600, "You've tried several uploads. Please call the pharmacy and we'll help.");
  const id = String(b.id || "").toUpperCase().trim().slice(0, 30), phone = digits(b.phone);
  const o = id ? await db.get("order:" + id) : null;
  if (!o || phone.length < 4 || digits(o.customer.phone).slice(-4) !== phone.slice(-4)) throw fail(404, "We can't find an order with that number and phone. Check your confirmation and try again.");
  if (!waitingForRx(o)) throw fail(409, o.hasFile ? "We already have the prescription for this order." : "This order isn't waiting for a prescription.");
  const { prescriber, file } = readPrescription(b.prescription);
  // Claim the order first, so two uploads at once can't both go through; the file is saved straight after
  const { order: done } = await updateOrder(o.id, x => {
    if (!waitingForRx(x)) throw fail(409, "This order has just changed. Please refresh the page.");
    x.prescriber = prescriber; x.hasFile = true; x.status = "pending_review"; x.note = "";
    log(x, "Prescription uploaded by the customer · waiting for pharmacist review");
  });
  try { await db.set("rx:" + o.id, file); }
  catch (e) { // put the order back so the customer can try again, rather than leave a review with no file
    await updateOrder(o.id, x => { x.hasFile = false; x.status = "info_needed"; x.prescriber = null; x.note = o.note || ""; log(x, "Prescription upload failed · please try again"); });
    throw fail(503, "We couldn't save your prescription just now. Please try again in a minute.");
  }
  try { await notifyStaff(done, "placed"); } catch (e) { console.error("Staff alert failed", e); }
  return { order: publicOrder(done) };
}
