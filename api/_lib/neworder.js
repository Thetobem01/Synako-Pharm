import { site, newId, digits, log, fail, catalogueNow } from "./core.js";

/* Building a new order, shared by the website checkout (api/orders.js) and orders that staff key in for a customer
   who ordered on WhatsApp or by phone (api/staff/order.js). Prices and delivery are always worked out here from the
   catalogue, never taken from the request. */

export const MAX_FILE = 900 * 1024; // bytes of base64 text; images are compressed in the browser first
export const clean = (s, n = 200) => String(s == null ? "" : s).trim().slice(0, n);
export const CHANNELS = { whatsapp: "WhatsApp", phone: "phone", walkin: "in the shop" };

/* Prescriber details and the prescription file. Both are required when the customer sends them (checkout and the
   upload link); an order keyed in by staff may come without them, and then the customer uploads them later. */
export function readPrescription(p) {
  p = p || {};
  const prescriber = { name: clean(p.pname, 80), reg: clean(p.preg, 40), phone: clean(p.pphone, 20), clinic: clean(p.pclinic, 160), issued: clean(p.pdate, 10), allergies: clean(p.allergies, 500) };
  if (!prescriber.name || !prescriber.reg || !prescriber.phone || !prescriber.clinic || !prescriber.issued) throw fail(400, "Please fill in all the prescriber details from your prescription.");
  const months = (Date.now() - new Date(prescriber.issued)) / (30.44 * 864e5);
  if (!(months >= 0 && months <= 6)) throw fail(400, "Prescriptions are valid for 6 months from the date issued. Please upload a current one.");
  const f = p.file || {};
  if (typeof f.data !== "string" || !/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(f.data)) throw fail(400, "Please upload your prescription as a photo or PDF.");
  if (f.data.length > MAX_FILE) throw fail(413, "That file is too large. Please upload a smaller photo or PDF (under about 650 KB).");
  return { prescriber, file: { name: clean(f.name, 120), data: f.data } };
}

/* Returns { o, file } ready to save. staff = { by, channel } for an order keyed in on the Desk. */
export async function buildOrder(b, staff) {
  b = b && typeof b === "object" ? b : {};
  const { config, pricing } = site();
  const P = await catalogueNow();

  const c = b.customer || {}, d = b.delivery || {};
  const customer = { name: clean(c.name, 80), phone: clean(c.phone, 20), email: clean(c.email, 120), dob: clean(c.dob, 10) };
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email);
  // Customers who order on WhatsApp often have no email: staff may leave it empty, but a wrong one is still refused
  if (!customer.name || digits(customer.phone).length < 10 || (staff ? customer.email && !emailOk : !emailOk)) throw fail(400, staff ? "Please check the customer's name, phone number and email (email can be left empty)." : "Please check your name, phone number and email.");
  const age = (Date.now() - new Date(customer.dob)) / (365.25 * 864e5);
  if (!(age >= 18)) throw fail(400, staff ? "Enter the customer's date of birth: medicines can only be supplied to adults aged 18 or over." : "Our medicines can only be supplied to adults aged 18 or over.");
  if (!b.consent) throw fail(400, staff ? "Confirm the customer agreed to the privacy notice (send them the link on WhatsApp)." : "Please agree to the privacy notice to continue.");
  const delivery = { state: clean(d.state, 40), city: clean(d.city, 60), addr: clean(d.addr, 200), landmark: clean(d.landmark, 120), note: clean(d.note, 300) };
  if (!delivery.state || !delivery.city || !delivery.addr) throw fail(400, staff ? "Enter the customer's full delivery address." : "Please enter your full delivery address.");

  const rxRequest = !!b.rxRequest;
  const q = pricing.quote({ items: Array.isArray(b.items) ? b.items : [], state: delivery.state, city: delivery.city, speed: d.speed, rxRequest, promo: clean(b.promo, 30) }, config, P);
  if (b.promo && !q.promo) throw fail(400, q.promoError || "That code isn't valid.");
  if (q.unavailable.length) throw fail(409, `Sorry, ${q.unavailable.join(", ")} ${q.unavailable.length === 1 ? "is" : "are"} out of stock. Please remove ${q.unavailable.length === 1 ? "it" : "them"} from ${staff ? "the order" : "your basket"}.`);
  if (!q.lines.length && !rxRequest) throw fail(400, staff ? "Add at least one product, or tick that the customer sent a prescription for the pharmacist to price." : "Your basket is empty.");
  if (q.overLimit) throw fail(400, `Orders above ${pricing.fmtMoney(q.maxTotal, config)} are handled as trade orders. Please request a quote on our Wholesale page and we'll confirm stock and delivery.`);
  const rx = rxRequest || q.lines.some(l => l.cls === "pom");

  // The website always sends the prescription with the order. Staff attach it only if the customer gave full details;
  // otherwise the order waits for the customer to upload it from their order page (never kept on a staff phone).
  let prescriber = null, file = null;
  if (rx && (!staff || (b.prescription && b.prescription.file))) ({ prescriber, file } = readPrescription(b.prescription));
  const waitingForRx = rx && !file;

  const now = Date.now();
  const channel = staff ? (typeof b.channel === "string" && Object.hasOwn(CHANNELS, b.channel) ? b.channel : "whatsapp") : "web";
  const o = {
    id: newId(), createdAt: new Date(now).toISOString(), rx, rxRequest, channel,
    status: waitingForRx ? "info_needed" : rx ? "pending_review" : "awaiting_payment",
    items: q.lines.map(({ id, unit, n, unitLabel, name, qty, price, total, cls, age }) => ({ id, unit, n, unitLabel, name, qty, price, total, cls, age })),
    packs: q.packs, ageRestricted: q.age >= 18,
    subtotal: q.subtotal, deliveryFee: q.deliveryFee, discount: q.discount || 0, promo: q.promo, total: q.total, priced: !rxRequest,
    delivery: Object.assign(delivery, { speed: q.speed, label: q.speedLabel }),
    customer, prescriber, hasFile: !!file, history: [], payment: { attempts: 0 }
  };
  if (waitingForRx) o.note = "Please upload your prescription on this page. Our pharmacist checks it before you pay.";
  if (staff) {
    o.placedBy = clean(staff.by, 60) || "Staff";
    log(o, `Order placed for the customer on ${CHANNELS[channel]}`);
    log(o, `Keyed in by ${o.placedBy} from a ${CHANNELS[channel]} order${staff.note ? ` · “${clean(staff.note, 300)}”` : ""}`, { internal: true });
  } else log(o, "Order placed");
  if (rx && file) log(o, `Prescription received${staff ? ` (attached by ${o.placedBy})` : ""} · waiting for pharmacist review`);
  if (waitingForRx) log(o, "Waiting for the customer to upload their prescription");
  if (q.big) log(o, "Order above the express limit · next-day delivery");
  if (q.lines.some(l => l.n > 1)) log(o, `Wholesale quantities · ${q.packs} packs in total`, { internal: true });
  if (q.age >= 18) log(o, "Contains alcohol · rider must check photo ID (18+) on delivery", { internal: true });
  return { o, file };
}
