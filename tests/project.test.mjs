/* Checks on the project layout that the hosting depends on */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const functions = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name.startsWith("_") ? [] : functions(path.join(dir, e.name))) : e.name.endsWith(".js") && !e.name.startsWith("_") ? [path.join(dir, e.name)] : []);

test("the API fits Vercel Hobby's limit of 12 serverless functions", () => {
  const list = functions("api");
  assert.ok(list.length <= 12, `api/ has ${list.length} functions (${list.join(", ")}); Vercel Hobby deploys at most 12. Merge an endpoint into an existing file instead of adding one.`);
});

test("hosting settings are found with or without a Marketplace prefix", async () => {
  const { setting } = await import("../api/_lib/core.js");
  const keys = ["KV_REST_API_TOKEN", "storage_KV_REST_API_TOKEN", "storage_KV_REST_API_READ_ONLY_TOKEN", "messaging_RESEND_API_KEY"];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    keys.forEach(k => delete process.env[k]);
    process.env.storage_KV_REST_API_READ_ONLY_TOKEN = "read-only";
    assert.equal(setting("KV_REST_API_TOKEN"), "", "the read-only token must never be used for writes");
    process.env.storage_KV_REST_API_TOKEN = "prefixed";
    assert.equal(setting("KV_REST_API_TOKEN"), "prefixed");
    process.env.KV_REST_API_TOKEN = "plain";
    assert.equal(setting("KV_REST_API_TOKEN"), "plain", "an unprefixed setting wins");
    process.env.messaging_RESEND_API_KEY = "re_x";
    assert.equal(setting("RESEND_API_KEY"), "re_x");
  } finally {
    keys.forEach(k => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  }
});

test("every page address is served by the app (deep links, refreshes, email links)", () => {
  const v = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  const spa = v.rewrites.find(r => r.source.includes("(?!api/"));
  assert.ok(spa, "vercel.json needs a rewrite that sends page addresses to the app");
  // With cleanUrls on, /index.html is not a valid destination and Vercel answers 404 for /track/…, /product/… etc.
  if (v.cleanUrls) assert.notEqual(spa.destination, "/index.html", "with cleanUrls, rewrite page addresses to \"/\", not \"/index.html\"");
  const re = new RegExp("^" + spa.source + "$");
  for (const p of ["/track/SYN-ABC123", "/product/para", "/products/otc", "/pharmacist", "/desk", "/staff", "/rider", "/pos", "/till", "/wholesale", "/journal", "/journal/welcome-to-the-synako-journal"]) assert.ok(re.test(p), `${p} must reach the app`);
  for (const p of ["/api/health", "/assets/logo.png", "/js/app.js", "/css/styles.css"]) assert.ok(!re.test(p), `${p} must not be rewritten`);
});

test("the server builds a PDF receipt for the payment email", async () => {
  const { receiptPdf } = await import("../api/_lib/core.js");
  const order = { id: "SYN-TEST01", createdAt: "2026-10-24T09:00:00Z", status: "paid", rx: false, priced: true,
    items: [{ id: "para", name: "Paracetamol 500mg tablets · Carton of 50", qty: 2, price: 52800, total: 105600, cls: "otc", n: 50, unitLabel: "Carton (50 × 96 tablets)" }],
    subtotal: 105600, deliveryFee: 1500, total: 107100,
    customer: { name: "Ada Test", email: "ada@example.com" }, delivery: { label: "Next-day delivery", addr: "1 Test Street", city: "Ikeja", state: "Lagos" },
    payment: { status: "paid", channel: "card", reference: "SYN-TEST01-1", paidAt: "2026-10-24T09:05:00Z" } };
  const r = await receiptPdf(order);
  assert.equal(r.filename, "Synako-receipt-SYN-TEST01.pdf");
  const pdf = Buffer.from(r.content, "base64").toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4"), "a PDF file");
  assert.ok(pdf.includes("/Subtype /Image"), "the logo is embedded");
  const hex = t => Buffer.from(t, "latin1").toString("hex");
  for (const t of ["Receipt", "SYN-TEST01", "SYN-TEST01-1", "Ada Test", "PAID"]) assert.ok(pdf.includes(hex(t)), `shows ${t}`);
});

test("scheduled jobs point at an existing function and run at most daily (Vercel Hobby)", () => {
  const v = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  for (const c of v.crons || []) {
    const file = c.path.replace(/^\//, "").replace(/\?.*$/, "") + ".js";
    assert.ok(fs.existsSync(file), `${c.path} needs ${file}`);
    const [min, hour] = c.schedule.split(" ");
    assert.ok(/^\d+$/.test(min) && /^\d+$/.test(hour), `${c.schedule}: Hobby allows one run a day at a fixed time`);
  }
});

test("app.js has no top-level constant that reads itself while it's being set (a ReferenceError blanks the whole site)", () => {
  const src = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const bad = src.split("\n").map((l, i) => [l, i + 1]).filter(([l]) => {
    const m = /^const (\w+) = (.*)$/.exec(l); if (!m) return false;
    const init = m[2].split(/;|,\s*\w+\s*=(?!=|>)/)[0]; // just this constant's own value
    return !init.includes("=>") && new RegExp(`(^|[^\\w.$])${m[1]}([^\\w$]|$)`).test(init); // functions may name themselves
  });
  assert.deepEqual(bad.map(([, n]) => n), []);
});

test("every journal post is dated, unique, and links only to pages that exist", async () => {
  const sandbox = {}; sandbox.window = sandbox;
  const vm = await import("node:vm"); vm.createContext(sandbox);
  for (const f of ["js/config.js", "js/data.js", "js/journal.js"]) vm.runInContext(fs.readFileSync(new URL("../" + f, import.meta.url), "utf8"), sandbox);
  const J = sandbox.SYNAKO_JOURNAL, { P, DEPTS, CATS } = sandbox.SYNAKO, posts = J.STARTER;
  assert.equal(new Set(posts.map(p => p.id)).size, posts.length, "post ids are unique");
  const app = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const pages = JSON.parse(/const PAGES = (\[[^\]]*\])/.exec(app)[1]);
  const filters = JSON.parse((/const FILTERS = (\[[^\]]*\])/.exec(app) || [, "[]"])[1]);
  const ok = path => {
    const [a, b] = path.replace(/^\/|\/$/g, "").split("/");
    if (a === "product") return P.some(p => p.id === b);
    if (a === "products") return !b || b === "prescription" || filters.includes(b) || DEPTS.some(d => d.id === b) || CATS.some(c => c.id === b); // as the router in js/app.js
    if (a === "journal") return !b || posts.some(p => p.id === b);
    return ["contact", "track", "prescriptions", "controlled-medicines", ...pages].includes(a) && !b;
  };
  for (const p of posts) {
    assert.match(p.date, /^\d{4}-\d{2}-\d{2}$/, p.id);
    assert.ok(J.KINDS[p.kind], `${p.id}: kind`);
    for (const [, href] of p.body.matchAll(/\]\(([^)]+)\)/g)) assert.ok(ok(href), `${p.id} links to ${href}, which doesn't exist`);
    if (p.image) assert.ok(fs.existsSync(new URL("../" + p.image, import.meta.url)), `${p.id}: image ${p.image}`);
  }
});

test("the desk opens prescription files from a blob: address, never a data: link (browsers block opening those)", () => {
  const src = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  assert.deepEqual(src.match(/href="\$\{[^}]*\.data\}"/g) || [], [], "a link to the raw data: address of a file does nothing when clicked");
  const view = src.slice(src.indexOf("const fileView"), src.indexOf("const fileView") + 1500);
  assert.match(view, /rxFileUrl\(f\)|rxUrl/, "the desk's prescription view uses rxFileUrl");
  assert.match(src, /URL\.createObjectURL\(new Blob/, "the file is turned into a blob: address");
  assert.match(src, /function openRxViewer/, "and can be opened full size");
});

test("WhatsApp details in js/config.js give a working wa.me number and a real Community invite", async () => {
  await import("../js/config.js");
  const B = globalThis.SYNAKO_CONFIG.business;
  if (B.whatsapp) {
    const n = String(B.whatsapp).replace(/\D/g, "");
    // as waTo() in js/app.js: only an 11-digit number starting 0 is read as Nigerian
    const intl = n.startsWith("0") && n.length === 11 ? "234" + n.slice(1) : n;
    assert.ok(intl.length >= 10 && !intl.startsWith("0"), `whatsapp "${B.whatsapp}" must become an international number for wa.me`);
    if (String(B.whatsapp).trim().startsWith("+")) assert.ok(!n.startsWith("0"), "a + number must not have a 0 after the country code");
  }
  if (B.whatsappCommunity) assert.match(B.whatsappCommunity, /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/, "the community link must be a chat.whatsapp.com invite");
  const app = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  assert.ok(/function waLink\(text\) \{\s*return has\(B\.whatsapp\) \? waTo\(/.test(app), "waLink must use waTo so a +44 number isn't turned into +234");
});
