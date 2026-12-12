/* Shared server helpers for Synako Pharmacy's API (Vercel serverless functions). */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";

/* ---------- Catalogue, settings and pricing (same files the website uses) ---------- */
let cache;
export function site() {
  if (cache) return cache;
  const sandbox = { window: {}, Intl, Math, Number, String, Date };
  sandbox.globalThis = sandbox.window;
  vm.createContext(sandbox);
  for (const f of ["js/config.js", "js/data.js", "js/pricing.js", "js/journal.js", "js/pos.js"]) {
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), f), "utf8"), sandbox, { filename: f });
  }
  const w = sandbox.window;
  cache = { config: w.SYNAKO_CONFIG, P: w.SYNAKO.P, CATS: w.SYNAKO.CATS, DEPTS: w.SYNAKO.DEPTS, pricing: w.SYNAKO_PRICING, journal: w.SYNAKO_JOURNAL, pos: w.SYNAKO_POS };
  return cache;
}

/* A hosting setting by name. Vercel Marketplace connections may add a prefix of the owner's choosing
   (e.g. storage_KV_REST_API_URL, messaging_RESEND_API_KEY), so a prefixed copy is accepted too. */
export function setting(...names) {
  for (const n of names) if (process.env[n]) return process.env[n];
  for (const n of names) { const k = Object.keys(process.env).find(key => key.endsWith("_" + n) && process.env[key]); if (k) return process.env[k]; }
  return "";
}

/* ---------- Storage: Upstash Redis over REST (Vercel Marketplace "Upstash for Redis") ---------- */
const REDIS_URL = setting("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL");
const REDIS_TOKEN = setting("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN");
const DEV = process.env.SYNAKO_DEV === "1";
const mem = globalThis.__synakoMem || (globalThis.__synakoMem = { kv: new Map(), z: new Map() });

export const storageReady = () => !!(REDIS_URL && REDIS_TOKEN) || DEV;

/* Dev only: SYNAKO_DEV_LATENCY_MS makes each in-memory call take as long as a trip to Upstash, so tests see real races */
const DEV_LATENCY = DEV ? Number(process.env.SYNAKO_DEV_LATENCY_MS) || 0 : 0;
async function redis(cmd) {
  if (!REDIS_URL) { if (DEV_LATENCY) await new Promise(r => setTimeout(r, DEV_LATENCY)); return devRedis(cmd); }
  const r = await fetch(REDIS_URL, { method: "POST", headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  if (j.error) throw new Error("Storage error: " + j.error);
  return j.result;
}
function devRedis([op, key, ...a]) { // in-memory stand-in, only when SYNAKO_DEV=1
  if (!DEV) throw new Error("Storage isn't configured.");
  switch (op) {
    case "GET": return mem.kv.has(key) ? mem.kv.get(key) : null;
    case "SET": { // supports SET key value [NX] [EX seconds]
      const u = a.map(x => String(x).toUpperCase());
      if (u.includes("NX") && mem.kv.has(key)) return null;
      mem.kv.set(key, a[0]);
      const ex = u.indexOf("EX"); if (ex > 0) { const t = setTimeout(() => mem.kv.delete(key), Number(a[ex + 1]) * 1000); if (t.unref) t.unref(); }
      return "OK";
    }
    case "INCR": { const n = Number(mem.kv.get(key) || 0) + 1; mem.kv.set(key, String(n)); return n; }
    case "INCRBY": { const n = Number(mem.kv.get(key) || 0) + Number(a[0]); mem.kv.set(key, String(n)); return n; }
    case "MGET": return [key, ...a].map(k => mem.kv.has(k) ? mem.kv.get(k) : null);
    case "EXPIRE": { const t = setTimeout(() => mem.kv.delete(key), Number(a[0]) * 1000); if (t.unref) t.unref(); return 1; }
    case "ZADD": { const z = mem.z.get(key) || new Map(); z.set(a[1], Number(a[0])); mem.z.set(key, z); return 1; }
    case "ZREVRANGE": { const z = [...(mem.z.get(key) || new Map()).entries()].sort((x, y) => y[1] - x[1]).map(e => e[0]); return z.slice(Number(a[0]), Number(a[1]) + 1); }
    case "EVAL": { // only the compare-and-set script below: EVAL script 1 key old new
      if (key !== CAS_SCRIPT) throw new Error("Unsupported script");
      const [, k, old, val] = a, cur = mem.kv.has(k) ? mem.kv.get(k) : null;
      if (cur !== old) return 0;
      mem.kv.set(k, val); return 1;
    }
    default: throw new Error("Unsupported " + op);
  }
}
/* Write ARGV[2] only if the key still holds ARGV[1]: one atomic step in Redis, so a read-change-write can't overwrite
   someone else's change made in between (a payment landing while staff press "Cancel", for example) */
const CAS_SCRIPT = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]) return 1 end return 0";
export const db = {
  async get(key) { const v = await redis(["GET", key]); return v ? JSON.parse(v) : null; },
  async set(key, val) { return redis(["SET", key, JSON.stringify(val)]); },
  async raw(key) { return redis(["GET", key]); },
  /* true if the value was still `old` (the exact stored text) and has now been replaced */
  async cas(key, old, val) { return Number(await redis(["EVAL", CAS_SCRIPT, "1", key, old, JSON.stringify(val)])) === 1; },
  /* Atomic add to a whole number (counts on the shelf); a missing key starts at 0 */
  async incrBy(key, n) { return Number(await redis(["INCRBY", key, String(Math.round(n))])); },
  /* Several numbers at once; null where a key isn't set */
  async nums(keys) {
    const out = [];
    for (let i = 0; i < keys.length; i += 200) out.push(...((await redis(["MGET", ...keys.slice(i, i + 200)])) || []));
    return out.map(v => v == null ? null : Number(JSON.parse(v)));
  },
  async index(list, member, score) { return redis(["ZADD", list, String(score), member]); },
  async latest(list, n) { return (await redis(["ZREVRANGE", list, "0", String(n - 1)])) || []; },
  /* true the first time in each window: for jobs that should run at most every few minutes */
  async once(key, seconds) { return (await redis(["SET", key, "1", "NX", "EX", String(seconds)])) === "OK"; }
};

/* ---------- Stock set from the Pharmacist Desk (on top of out: true in js/data.js) ---------- */
export async function outOfStock() {
  if (!storageReady()) return new Set();
  try { return new Set((await db.get("stock:out")) || []); } catch (e) { console.error("Stock list unavailable", e); return new Set(); }
}
/* The catalogue with the desk's out-of-stock marks applied, for pricing one request (never changes the shared copy) */
export async function catalogueNow() {
  const out = await outOfStock(), { P } = site();
  return out.size ? P.map(p => out.has(p.id) ? Object.assign({}, p, { out: true }) : p) : P;
}

/* ---------- Rate limits (per visitor IP; the window starts at their first attempt) ---------- */
export function clientIp(req) {
  const h = req.headers || {};
  return String(h["x-real-ip"] || String(h["x-forwarded-for"] || "").split(",")[0] || (req.socket && req.socket.remoteAddress) || "unknown").trim();
}
export async function limit(req, bucket, max, seconds, message) {
  if (process.env.RATE_LIMIT_OFF === "1") return;
  const key = `rl:${bucket}:${clientIp(req)}`;
  let n;
  try { n = await redis(["INCR", key]); if (n === 1) await redis(["EXPIRE", key, String(seconds)]); }
  catch (e) { console.error("Rate limit check failed", e); return; } // never block customers because the counter is down
  if (n > max) throw fail(429, message || "Too many attempts. Please wait a few minutes and try again.");
}

/* ---------- HTTP helpers ---------- */
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
export async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}
export async function body(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const raw = typeof req.body === "string" ? req.body : await rawBody(req);
  try { const v = raw ? JSON.parse(raw) : {}; return v && typeof v === "object" ? v : {}; }
  catch (e) { throw fail(400, "We couldn't read that request. Please refresh the page and try again."); }
}
export const query = req => Object.fromEntries(new URL(req.url, "http://x").searchParams);
export function only(req, res, ...methods) {
  if (methods.includes(req.method)) return true;
  res.setHeader("Allow", methods.join(", "));
  send(res, 405, { error: "Method not allowed." });
  return false;
}
export function handle(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      send(res, status, { error: status >= 500 ? "Something went wrong on our side. Please try again." : e.message });
    }
  };
}
export function fail(status, message) { const e = new Error(message); e.status = status; return e; }

/* ---------- Staff sign-in ---------- */
const SECRET = process.env.SESSION_SECRET || process.env.STAFF_PASSWORD || "";
const hmac = s => crypto.createHmac("sha256", SECRET).update(s).digest("hex");
export function staffReady() { return !!process.env.STAFF_PASSWORD; }
export function checkPassword(pw) {
  const a = Buffer.from(String(pw || "")), b = Buffer.from(process.env.STAFF_PASSWORD || "");
  return a.length === b.length && b.length > 0 && crypto.timingSafeEqual(a, b);
}
/* Riders have their own password (RIDER_PASSWORD) and only see the delivery list, never the full desk */
export function riderReady() { return !!process.env.RIDER_PASSWORD; }
export function checkRiderPassword(pw) {
  const a = Buffer.from(String(pw || "")), b = Buffer.from(process.env.RIDER_PASSWORD || "");
  return a.length === b.length && b.length > 0 && crypto.timingSafeEqual(a, b);
}
/* The till (/pos) has its own password too (POS_PASSWORD): counter sales, stock and customers, but not the desk */
export function posReady() { return !!process.env.POS_PASSWORD; }
export function checkPosPassword(pw) {
  const a = Buffer.from(String(pw || "")), b = Buffer.from(process.env.POS_PASSWORD || "");
  return a.length === b.length && b.length > 0 && crypto.timingSafeEqual(a, b);
}
/* Tokens: "expiry.role.account.signature". The master password (STAFF_PASSWORD) gives "expiry.signature" (an admin with no account),
   the shared RIDER_PASSWORD "expiry.rider.signature" and the till's POS_PASSWORD "expiry.pos.signature". */
const TOKEN_ROLES = ["admin", "pharmacist", "staff", "rider", "pos"];
export function issueToken(hours = 12, role, uid) { const body = [String(Date.now() + hours * 3600e3), role, uid].filter(Boolean).join("."); return body + "." + hmac(body); }
function tokenInfo(req) {
  const t = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const parts = t.split("."), sig = parts.pop(), body = parts.join(".");
  if (!SECRET || !parts.length || parts.length > 3 || !sig || Number(parts[0]) < Date.now() || (parts[1] && !TOKEN_ROLES.includes(parts[1])) || (parts[2] && !/^[A-Za-z0-9-]+$/.test(parts[2]))) throw fail(401, "Please sign in again.");
  const good = hmac(body);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) throw fail(401, "Please sign in again.");
  return { role: parts[1] || "admin", uid: parts[2] || "" };
}
/* Who is signed in: { id, name, username, role }. An account that has been switched off or removed stops working at once. */
async function signedIn(req) {
  const t = tokenInfo(req);
  if (!t.uid) return { id: "", name: "", username: "", role: t.role };
  const acc = await (await import("./staff.js")).accountById(t.uid);
  if (!acc || acc.active === false || acc.removed) throw fail(401, "Your account has been switched off. Please speak to the pharmacy's admin.");
  return { id: acc.id, name: acc.name, username: acc.username, role: ["rider", "pos"].includes(t.role) ? t.role : acc.role, mustChange: !!acc.mustChange };
}
/* The desk: admins, pharmacists and shop staff (not riders) */
export async function requireStaff(req) { const me = await signedIn(req); if (["rider", "pos", "till"].includes(me.role)) throw fail(401, "Please sign in again."); return me; }
export async function requireAdmin(req) { const me = await requireStaff(req); if (me.role !== "admin") throw fail(403, "Only an admin can do that."); return me; }
/* Prescription decisions need a pharmacist (or an admin) */
export const canDispense = me => me.role === "admin" || me.role === "pharmacist";
/* Riders and staff may both use the delivery list */
export async function requireRider(req) { const me = await signedIn(req); if (me.role === "pos") throw fail(401, "Please sign in again."); return me; }
/* The till: desk staff and till staff (not riders). Managers (admins and pharmacists) may void sales. */
export async function requirePos(req) { const me = await signedIn(req); if (me.role === "rider") throw fail(401, "Please sign in again."); return me; }
/* Anyone signed in (desk, rider page or till) */
export async function requireSignedIn(req) { return signedIn(req); }
export const tillManager = me => ["admin", "pharmacist"].includes(me.role);

/* ---------- Orders ---------- */
export function newId(prefix = "SYN") {
  const abc = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let s = ""; for (let i = 0; i < 6; i++) s += abc[crypto.randomInt(abc.length)];
  return `${prefix}-${s}`;
}
export const digits = s => String(s || "").replace(/\D/g, "");
/* The customer gives this 4-digit code to the rider at the door; the rider enters it to finish the delivery */
export const newDeliveryCode = () => String(crypto.randomInt(10000)).padStart(4, "0");
export const ON_THE_WAY = ["paid", "packed", "out_for_delivery"];
/* Orders paid before codes existed have none, and need none */
export function checkDeliveryCode(o, code) {
  if (!o.deliveryCode) return true;
  const a = Buffer.from(digits(code).padEnd(4, "x").slice(0, 8)), b = Buffer.from(o.deliveryCode);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const STATUS = {
  awaiting_payment: "Awaiting payment",
  pending_review: "Pharmacist review",
  info_needed: "More information needed",
  approved_awaiting_payment: "Approved, awaiting payment",
  rejected: "Not approved",
  paid: "Paid",
  packed: "Packed",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled"
};
/* What the customer may see: their name, order and payment, but no phone, email, address, date of birth, prescriber or health notes */
export function publicOrder(o) {
  return {
    id: o.id, createdAt: o.createdAt, status: o.status, statusLabel: STATUS[o.status], rx: o.rx, rxRequest: o.rxRequest,
    items: o.items, subtotal: o.subtotal, deliveryFee: o.deliveryFee, discount: o.discount || 0, promo: o.promo || null, total: o.total, priced: o.priced !== false,
    delivery: { speed: o.delivery.speed, label: o.delivery.label, city: o.delivery.city, state: o.delivery.state },
    note: ["info_needed", "rejected"].includes(o.status) ? o.note || "" : "",
    canPay: ["awaiting_payment", "approved_awaiting_payment"].includes(o.status) && o.priced !== false,
    history: o.history.filter(h => !h.internal).map(h => ({ t: h.t, m: h.m })),
    customer: { name: o.customer.name },
    needsRx: !!o.rx && !o.hasFile && o.status === "info_needed", // keyed in from WhatsApp or phone: the customer uploads the prescription on the order page
    deliveryCode: ON_THE_WAY.includes(o.status) ? o.deliveryCode || "" : "",
    rider: o.status === "out_for_delivery" && o.rider ? String(o.rider).split(" ")[0] : "",
    payment: o.payment && o.payment.status === "paid"
      ? { status: "paid", channel: o.payment.channel || "", reference: o.payment.reference || "", paidAt: o.payment.paidAt || "" }
      : { status: "unpaid" }
  };
}
export function log(o, m, extra) { o.history.push(Object.assign({ t: new Date().toISOString(), m }, extra || {})); }

/* Change one order safely. Every change to a stored order goes through here: the payment page, Paystack's webhook,
   the desk, riders and the reminder job can all touch the same order at once, and a plain read-then-write lets the
   slower one put back what it read (a paid order back to "awaiting payment", or cancelled after it was paid).
   mutate(o) gets the latest copy and changes it in place; it may throw to refuse, or return false to leave it alone.
   If someone else wrote in between, it runs again on their version, so mutate must check the status itself.
   Returns { order, changed }. */
export async function updateOrder(id, mutate, tries = 8) {
  const key = "order:" + id;
  for (let i = 0; i < tries; i++) {
    const raw = await db.raw(key);
    if (!raw) throw fail(404, "Order not found.");
    const o = JSON.parse(raw);
    if ((await mutate(o)) === false) return { order: o, changed: false };
    if (await db.cas(key, raw, o)) return { order: o, changed: true };
    await new Promise(r => setTimeout(r, 15 + Math.random() * 40 * (i + 1)));
  }
  throw fail(409, "This order was being updated by someone else at the same moment. Please refresh and try again.");
}

/* ---------- Email (optional, via Resend: RESEND_API_KEY, MAIL_FROM, STAFF_EMAIL) ---------- */
const RESEND_KEY = () => setting("RESEND_API_KEY");
/* Sender: MAIL_FROM, or orders@ the domain the Resend connection verified */
const MAIL_FROM = () => process.env.MAIL_FROM || (setting("RESEND_EMAIL_DOMAIN") ? `${site().config.business.name} <orders@${setting("RESEND_EMAIL_DOMAIN")}>` : "");
export const emailReady = () => !!(RESEND_KEY() && MAIL_FROM());
export const mailFrom = () => MAIL_FROM();
const htmlEsc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* PDF receipt, made with the same js/receipt.js the website uses */
let receiptLib;
export async function receiptPdf(o) {
  if (!receiptLib) {
    vm.runInThisContext(fs.readFileSync(path.join(process.cwd(), "js/receipt.js"), "utf8"), { filename: "js/receipt.js" });
    receiptLib = globalThis.SYNAKO_RECEIPT;
  }
  const config = structuredClone(site().config);
  config.site.url = baseUrl();
  let logo = null;
  try { logo = receiptLib.logoFromJpeg(new Uint8Array(fs.readFileSync(path.join(process.cwd(), "assets/receipt-logo.jpg")))); } catch (e) { /* text heading instead */ }
  const blob = await receiptLib.build(o, { cfg: config, logo });
  return { filename: receiptLib.filename(o), content: Buffer.from(await blob.arrayBuffer()).toString("base64") };
}

/* Sends one email; never throws, so a mail problem can't break an order or payment.
   Returns { ok, why } so the reason for a failure can be shown to staff. */
export async function sendEmail(to, subject, lines, attachments) {
  if (!emailReady()) return { ok: false, why: "Email isn't set up (RESEND_API_KEY / MAIL_FROM)" };
  if (!to) return { ok: false, why: "No address" };
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1d2433">${lines.map(l => `<p>${l.html || htmlEsc(l)}</p>`).join("")}</div>`;
  const text = lines.map(l => l.text || l).join("\n\n");
  try {
    if (DEV && RESEND_KEY() === "test") { console.log(`[email] to ${to}: ${subject}${attachments ? ` + ${attachments.map(a => a.filename).join(", ")}` : ""}`); return { ok: true }; }
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${RESEND_KEY()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: MAIL_FROM(), to: [to], subject, html, text, reply_to: site().config.business.email || undefined, attachments })
    });
    if (r.ok) return { ok: true };
    const detail = await r.text(); console.error("Email failed", r.status, detail);
    let why = `Resend said ${r.status}`; try { why += ": " + (JSON.parse(detail).message || detail).slice(0, 200); } catch (e) { why += ": " + detail.slice(0, 200); }
    return { ok: false, why };
  } catch (e) { console.error("Email failed", e); return { ok: false, why: e.name === "TimeoutError" ? "Resend didn't answer in time" : String(e.message || e).slice(0, 200) }; }
}
/* Writes an email or SMS result onto the order's staff-only record, so the desk shows whether customers were reached */
async function recordEmail(o, who, subject, res, kind = "Email") {
  try {
    const { order: fresh } = await updateOrder(o.id, x => { log(x, `${kind} to ${who} "${subject}": ${res.ok ? "sent" : "NOT sent · " + res.why}`, { internal: true }); });
    o.history = fresh.history;
  } catch (e) { console.error("Couldn't record email result", e); }
}
const link = (href, label) => ({ html: `<a href="${htmlEsc(href)}">${htmlEsc(label)}</a>`, text: `${label}: ${href}` });
/* The shop's public address: SITE_URL in the hosting settings wins, then site.url in js/config.js */
export const baseUrl = () => String(process.env.SITE_URL || site().config.site.url).replace(/\/$/, "");
/* For pages served to a visitor (sitemap, robots): a custom domain they reached us on beats a *.vercel.app default */
export function publicUrl(req) {
  const host = String((req.headers || {})["x-forwarded-host"] || (req.headers || {}).host || "").split(",")[0].trim().toLowerCase();
  if (process.env.SITE_URL || !host || /localhost|127\.0\.0\.1|\.vercel\.app$/.test(host) || !/^[a-z0-9.-]+(:\d+)?$/.test(host)) return baseUrl();
  return "https://" + host;
}
const naira = n => site().pricing.fmtMoney(n, site().config);
/* Plain-text amount for SMS: the ₦ sign would force a short, costlier Unicode message */
const ngn = n => "NGN " + Math.round(Number(n) || 0).toLocaleString("en-NG");

/* ---------- SMS (optional, via Termii: TERMII_API_KEY, TERMII_SENDER_ID; Termii can also deliver over WhatsApp) ---------- */
export const smsReady = () => !!setting("TERMII_API_KEY");
/* Nigerian numbers to international form: 0803… → 234803… */
export function intlPhone(p) {
  let d = digits(p);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  return d.length >= 10 ? d : "";
}
export async function sendSms(to, text) {
  if (!smsReady()) return { ok: false, why: "SMS isn't set up (TERMII_API_KEY)" };
  const num = intlPhone(to);
  if (!num) return { ok: false, why: "No valid phone number" };
  try {
    if (DEV && setting("TERMII_API_KEY") === "test") { console.log(`[sms] to ${num}: ${text}`); return { ok: true }; }
    const base = String(setting("TERMII_BASE_URL") || "https://api.ng.termii.com").replace(/\/$/, "");
    const r = await fetch(base + "/api/sms/send", {
      method: "POST", signal: AbortSignal.timeout(6000), headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: setting("TERMII_API_KEY"), to: num, from: setting("TERMII_SENDER_ID") || "Synako", sms: text, type: "plain", channel: setting("TERMII_CHANNEL") || "generic" })
    });
    const detail = await r.text();
    if (r.ok) return { ok: true };
    console.error("SMS failed", r.status, detail);
    let why = `Termii said ${r.status}`; try { why += ": " + String(JSON.parse(detail).message || detail).slice(0, 200); } catch (e) { why += ": " + detail.slice(0, 200); }
    return { ok: false, why };
  } catch (e) { console.error("SMS failed", e); return { ok: false, why: e.name === "TimeoutError" ? "Termii didn't answer in time" : String(e.message || e).slice(0, 200) }; }
}
const shop = () => site().config.business.name;
const CUSTOMER_SMS = { // short and plain, to fit one message
  paid: o => `${shop()}: ${ngn(o.total)} paid for ${o.id}. Delivery code ${o.deliveryCode}: give it to the rider. ${baseUrl()}/track/${o.id}`,
  approve: o => `${shop()}: your prescription for ${o.id} is approved. Pay ${ngn(o.total)} here: ${baseUrl()}/track/${o.id}`,
  info: o => `${shop()}: our pharmacist needs more information about ${o.id}. Please call us or check ${baseUrl()}/track/${o.id}`,
  reject: o => `${shop()}: we couldn't approve the prescription for ${o.id}. You have not been charged. Details: ${baseUrl()}/track/${o.id}`,
  packed: o => `${shop()}: ${o.id} is packed and sealed. We'll text you when the rider sets off.`,
  dispatched: o => `${shop()}: ${o.id} is on its way${o.rider ? ` with ${String(o.rider).split(" ")[0]}` : ""}.${o.deliveryCode ? ` Give the rider your code ${o.deliveryCode}.` : ""}`,
  delivered: o => `${shop()}: ${o.id} has been delivered. Thank you!`,
  reminder: o => `${shop()}: your order ${o.id} (${ngn(o.total)}) is waiting for payment. Pay here: ${baseUrl()}/track/${o.id}`,
  assisted: o => `${shop()}: we've saved your order ${o.id}. ${o.rx && !o.hasFile ? "Please upload your prescription here" : o.rx ? "Our pharmacist will check it, then you can pay here" : `Pay ${ngn(o.total)} here`}: ${baseUrl()}/track/${o.id}`
};
const CUSTOMER_MAIL = {
  placed: o => o.rx ? [`Thank you. We've received your order ${o.id} and your prescription. A pharmacist will review it during opening hours, and we'll email you when it's approved and ready to pay.`]
    : [`Thank you. We've received your order ${o.id} (${naira(o.total)}).`, "If you didn't finish paying, you can pay from the tracking page below."],
  paid: o => [`We've received your payment of ${naira(o.total)} for order ${o.id}. We're preparing it now.`, ...(o.deliveryCode ? [`Your delivery code is ${o.deliveryCode}. Please give it to the rider when your order arrives.`] : []), "Your receipt is attached as a PDF. You can download it again at any time from your order page."],
  approve: o => [`Good news: our pharmacist has approved your prescription for order ${o.id}. The total is ${naira(o.total)}.`, "Open the tracking page below and press Pay now to complete your order."],
  info: o => [`Our pharmacist needs a little more information about order ${o.id}:`, `“${o.note}”`, "Please call or message us, quoting your order number."],
  reject: o => [`Our pharmacist couldn't approve the prescription for order ${o.id}:`, `“${o.note}”`, "You haven't been charged. Please contact us if you have any questions."],
  packed: o => [`Your order ${o.id} has been packed, checked by our pharmacist and sealed.`, "We'll let you know as soon as the rider sets off.", ...(o.deliveryCode ? [`Keep your delivery code ready: ${o.deliveryCode}`] : [])],
  receipt: o => [`Here is your receipt for order ${o.id} (${naira(o.total)}), attached as a PDF.`, "You can also download it at any time from your order page."],
  dispatched: o => [`Your order ${o.id} is on its way${o.rider ? ` with our rider ${String(o.rider).split(" ")[0]}` : ""}.`, ...(o.deliveryCode ? [`Please give the rider your delivery code: ${o.deliveryCode}`] : [])],
  reminder: o => [`Your order ${o.id} (${naira(o.total)}) is still waiting for payment.`, "Open your order page below and press Pay now. If you've changed your mind, you can ignore this email."],
  expired: o => [`Your order ${o.id} was cancelled because it wasn't paid in time. You haven't been charged.`, "You're welcome to order again at any time."],
  delivered: o => [`Your order ${o.id} has been delivered. Thank you for choosing ${site().config.business.name}.`],
  assisted: o => [`Thank you for ordering with us. We've saved your order ${o.id} on our website.`,
    o.rx && !o.hasFile ? "Please open your order page below and upload your prescription. Our pharmacist checks it before you pay."
      : o.rx ? "A pharmacist will review your prescription during opening hours, and we'll let you know when it's ready to pay."
      : `The total is ${naira(o.total)}. Open your order page below and press Pay now.`]
};
const SUBJECT = { assisted: "Your order is saved", reminder: "Your order is waiting for payment", expired: "Order cancelled: not paid", placed: "Order received", paid: "Payment received", approve: "Prescription approved, ready to pay", packed: "Your order is packed", receipt: "Your receipt", info: "We need more information", reject: "Prescription not approved", dispatched: "Your order is on its way", delivered: "Your order has been delivered" };
/* The update that fits an order's current step, for "send the update again" on the desk */
export const UPDATE_FOR = { pending_review: "placed", info_needed: "info", rejected: "reject", awaiting_payment: "reminder", approved_awaiting_payment: "approve",
  paid: "paid", packed: "packed", out_for_delivery: "dispatched", delivered: "delivered" };
/* Email and text the customer about an order. Texts follow sms.events in js/config.js, unless staff send one by hand (manual).
   Returns what happened to each, e.g. { email: { ok: true }, sms: { ok: false, why: "…" } } */
export async function notifyCustomer(o, event, opts = {}) {
  const make = CUSTOMER_MAIL[event], out = { email: null, sms: null };
  if (!make) return out;
  if (opts.email !== false) {
    const name = String(o.customer.name || "").split(" ")[0];
    let attachments;
    if (["paid", "receipt"].includes(event) || (opts.manual && o.payment && o.payment.status === "paid")) { try { attachments = [await receiptPdf(o)]; } catch (e) { console.error("Receipt failed", e); } } // the email still goes without it
    const subject = `${SUBJECT[event]} · ${o.id}`;
    out.email = await sendEmail(o.customer.email, subject, [`Hello ${name},`, ...make(o), ...(attachments && !["paid", "receipt"].includes(event) ? ["Your receipt is attached as a PDF."] : []),
      link(`${baseUrl()}/track/${o.id}`, attachments ? "View your order and download your receipt" : "Track your order"), `${site().config.business.name}. Your pathway to health and wellness.`], attachments);
    if (emailReady()) await recordEmail(o, "customer", subject, out.email);
  }
  const sms = CUSTOMER_SMS[event];
  if (opts.sms !== false && sms) {
    if (smsReady() && (opts.manual || (site().config.sms || {}).events?.includes(event))) await recordEmail(o, "customer", event, out.sms = await sendSms(o.customer.phone, sms(o)), "SMS");
    else if (opts.manual) out.sms = { ok: false, why: "SMS isn't set up (TERMII_API_KEY)" };
  } else if (opts.manual && opts.sms !== false) out.sms = { ok: false, why: "There's no text message for this step" };
  return out;
}
/* Staff alerts carry no health details: just the order number and a link to the desk */
export async function notifyStaff(o, event) {
  const to = process.env.STAFF_EMAIL;
  const what = event === "paid" ? `Payment received for ${o.id} (${naira(o.total)}). Ready to pack.`
    : o.rx ? `New prescription order ${o.id} is waiting for pharmacist review.` : `New order ${o.id} placed (${naira(o.total)}), awaiting payment.`;
  const subject = `${event === "paid" ? "Paid" : o.rx ? "To review" : "New order"} · ${o.id}`;
  if (to) await recordEmail(o, "staff", subject, await sendEmail(to, subject, [what, link(`${baseUrl()}/pharmacist`, "Open the Pharmacist Desk")]));
  // A text to the shop's phone too (STAFF_SMS): paid orders, prescriptions to review and, unless config.sms.staffEveryOrder
  // is false, every other new order as well. Order number and amount only: never the customer's name or medicines.
  const staffPhone = setting("STAFF_SMS"), every = (site().config.sms || {}).staffEveryOrder !== false;
  if (staffPhone && smsReady() && (event === "paid" || o.rx || (event === "placed" && every))) await recordEmail(o, "staff", subject, await sendSms(staffPhone, `${shop()}: ${event === "paid" ? `PAID ${o.id} ${ngn(o.total)}, ready to pack.` : o.rx ? `prescription order ${o.id} to review.` : `NEW order ${o.id} ${ngn(o.total)}, waiting for payment.`} Desk: ${baseUrl()}/desk`), "SMS");
}

/* ---------- Paystack ---------- */
export const paystackReady = () => !!(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_PUBLIC_KEY);
export async function paystackVerify(reference) {
  if (process.env.PAYSTACK_MOCK === "1" && DEV) return { status: "success", reference, amount: null, currency: "NGN", channel: "test", paid_at: new Date().toISOString(), mock: true };
  const r = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } });
  const j = await r.json();
  if (!j.status) throw fail(502, "We couldn't confirm the payment with Paystack. If you were charged, contact us with your order number.");
  return j.data;
}
/* Mark an order paid after checking amount and currency; safe to call twice */
const PAID_STATES = ["paid", "packed", "out_for_delivery", "delivered"];
export async function settle(orderId, tx) {
  let o = await db.get("order:" + orderId);
  if (!o) throw fail(404, "Order not found.");
  if (PAID_STATES.includes(o.status)) return o;
  const kobo = Math.round(o.total * 100);
  if (tx.status !== "success") throw fail(402, "The payment didn't go through. You haven't been charged.");
  if (!tx.mock && (Number(tx.amount) !== kobo || tx.currency !== "NGN")) {
    await updateOrder(o.id, x => { log(x, `Payment amount mismatch: received ${tx.amount} ${tx.currency}, expected ${kobo} NGN`, { internal: true }); });
    throw fail(409, "The payment amount didn't match your order. Our team will contact you.");
  }
  // The payment page and Paystack's webhook often confirm the same payment at once. Only one may settle it, or each
  // would make its own delivery code and the customer could be sent one the order doesn't hold (and get two emails)
  if (!(await db.once("lock:settle:" + o.id, 60))) {
    for (let i = 0; i < 24; i++) {
      await new Promise(r => setTimeout(r, 250));
      const now = await db.get("order:" + o.id);
      if (now && PAID_STATES.includes(now.status)) return now;
    }
    throw fail(409, "We're still confirming this payment. Please refresh the page in a moment.");
  }
  const code = newDeliveryCode();
  const r = await updateOrder(o.id, x => {
    if (PAID_STATES.includes(x.status)) return false;
    const was = x.status;
    x.status = "paid";
    x.deliveryCode = x.deliveryCode || code;
    x.payment = Object.assign(x.payment || {}, { status: "paid", reference: tx.reference, channel: tx.channel, paidAt: tx.paid_at || new Date().toISOString() });
    log(x, `Payment received · ${tx.channel || "Paystack"}`);
    // The money has been taken, so the payment is always recorded; a cancelled order needs a person to decide what happens next
    if (was === "cancelled") log(x, x.cancelledUnpaid ? "Paid after it was cancelled for non-payment · order reinstated, please check stock"
      : "Paid after staff cancelled it · check with a pharmacist whether to supply it or refund the customer", { internal: true });
    log(x, "Order recorded for the National Electronic Pharmacy Platform (integration pending)", { internal: true });
  });
  o = r.order;
  if (!r.changed) return o;
  await notifyCustomer(o, "paid"); await notifyStaff(o, "paid");
  return o;
}

/* ---------- Unpaid orders: one friendly reminder, then cancel after a while (hours in js/config.js) ---------- */
export async function remindUnpaid(now = Date.now()) {
  const c = site().config.orders || {}, remindH = Number(c.remindUnpaidAfterHours) || 0, cancelH = Number(c.cancelUnpaidAfterHours) || 0;
  const done = { reminded: 0, cancelled: 0 };
  if (!remindH && !cancelH) return done;
  const ids = await db.latest("orders", 300);
  for (const id of ids) {
    let act = "";
    try {
      // The checks run on the latest copy at the moment of writing, so an order paid meanwhile is never cancelled
      const { order: o, changed } = await updateOrder(id, o => {
        act = "";
        if (!["awaiting_payment", "approved_awaiting_payment"].includes(o.status) || o.priced === false) return false;
        const hours = (now - Date.parse(o.approvedAt || o.createdAt)) / 3600e3;
        if (cancelH && hours >= cancelH) {
          o.status = "cancelled"; o.cancelledUnpaid = true; act = "expired";
          log(o, `Cancelled automatically: not paid within ${cancelH} hours`);
        } else if (remindH && hours >= remindH && !o.reminded) {
          o.reminded = new Date(now).toISOString(); act = "reminder";
          log(o, "Payment reminder sent", { internal: true });
        } else return false;
      });
      if (!changed) continue;
      if (act === "expired") done.cancelled++; else done.reminded++;
      await notifyCustomer(o, act);
    } catch (e) { if (e.status !== 404) console.error("Reminder failed for", id, e); } // one bad order mustn't stop the rest
  }
  return done;
}
