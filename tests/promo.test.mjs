/* Seasonal sale (cfg.offers.sale in js/config.js), as js/pricing.js charges it on the server */
import { test } from "node:test";
import assert from "node:assert/strict";
import { site } from "../api/_lib/core.js";

const { config, P, pricing } = site();
const get = id => P.find(p => p.id === id);
const lipton = get("lipton"), pears = get("pears"), wine = get("sweet-red"), para = get("para"), omron = get("omron");
const amox = get("amox");
const sale = config.offers.sale;
const during = new Date("2026-12-20T12:00:00+01:00");
const lastSecond = new Date("2027-01-06T23:59:59+01:00");
const after = new Date("2027-01-07T00:00:00+01:00");
const cut = n => pricing.salePrice(n, sale.percent);

test("the sale is set up as agreed: 15% off three general-retail departments, ending 6 Jan 23:59:59 WAT", () => {
  assert.equal(sale.percent, 15);
  assert.deepEqual(Array.from(sale.depts).sort(), ["personal-care", "provisions", "wines"]);
  assert.equal(Date.parse(sale.ends), Date.parse("2027-01-06T22:59:59Z"));
});

test("sale prices are 15% off to the nearest ₦10 and never above the usual price", () => {
  assert.equal(pricing.salePrice(3800, 15), 3230);
  assert.equal(pricing.salePrice(1300, 15), 1110);
  assert.equal(pricing.salePrice(200, 15), 170);
  for (const p of P) for (const u of p.units) assert.ok(cut(u.price) <= u.price && cut(u.price) >= Math.min(10, u.price));
  assert.equal(pricing.salePrice(4, 15), 4); // tiny prices never drop to ₦0
  assert.equal(pricing.salePrice(100, 90), 10);
});

test("sale products are charged the sale price, single and bulk, and the line keeps the usual price", () => {
  const q = pricing.quote({ items: [{ id: "lipton", q: 2 }, { id: "pears", q: 1, u: "12" }, { id: "sweet-red", q: 1, u: "6" }] }, config, P, during);
  const dozen = pears.units.find(u => u.id === "12"), six = wine.units.find(u => u.id === "6");
  assert.deepEqual(Array.from(q.lines).map(l => [l.id, l.price, l.was, l.salePct]), [
    ["lipton", cut(lipton.price), lipton.price, 15],
    ["pears", cut(dozen.price), dozen.price, 15],
    ["sweet-red", cut(six.price), six.price, 15]
  ]);
  assert.equal(q.subtotal, cut(lipton.price) * 2 + cut(dozen.price) + cut(six.price));
});

test("medicines and other departments are never discounted", () => {
  const q = pricing.quote({ items: [{ id: "para", q: 1 }, { id: "omron", q: 1 }, { id: "amox", q: 1 }] }, config, P, during);
  assert.deepEqual(Array.from(q.lines).map(l => [l.id, l.price, l.was]), [["para", para.price, undefined], ["omron", omron.price, undefined], ["amox", amox.price, undefined]]);
});

test("a medicine department listed by mistake is still not discounted", () => {
  const cfg = Object.assign({}, config, { offers: { sale: Object.assign({}, sale, { depts: ["otc", "pom", "provisions"] }) } });
  assert.equal(pricing.saleFor(cfg, para, during), null);
  assert.equal(pricing.saleFor(cfg, amox, during), null);
  assert.ok(pricing.saleFor(cfg, lipton, during));
});

test("the sale stops exactly at the end time", () => {
  assert.equal(pricing.quote({ items: [{ id: "lipton", q: 1 }] }, config, P, lastSecond).lines[0].price, cut(lipton.price));
  const q = pricing.quote({ items: [{ id: "lipton", q: 1 }] }, config, P, after);
  assert.equal(q.lines[0].price, lipton.price);
  assert.equal(q.lines[0].was, undefined);
});

test("a start time is respected, and a sale without a valid end or percent never runs", () => {
  const off = s => Object.assign({}, config, { offers: { sale: Object.assign({}, sale, s) } });
  assert.equal(pricing.saleFor(off({ starts: "2026-12-24T00:00:00+01:00" }), lipton, during), null);
  assert.equal(pricing.saleFor(off({ starts: "2026-12-24T00:00:00+01:00" }), lipton, new Date("2026-12-23T23:59:59+01:00")), null);
  assert.ok(pricing.saleFor(off({ starts: "2026-12-24T00:00:00+01:00" }), lipton, new Date("2026-12-24T00:00:00+01:00")));
  assert.equal(pricing.saleFor(off({ ends: "" }), lipton, during), null);
  assert.equal(pricing.saleFor(off({ ends: "not a date" }), lipton, during), null);
  for (const percent of [0, -10, 90.01, 99.99, 100, 150, "abc", null, NaN, Infinity]) assert.equal(pricing.saleFor(off({ percent }), lipton, during), null, String(percent));
  assert.equal(pricing.saleFor(Object.assign({}, config, { offers: { sale: null } }), lipton, during), null);
  assert.equal(pricing.saleFor(off({ depts: "provisions,otc,pom" }), lipton, during), null); // departments must be a list
  assert.equal(pricing.saleFor(Object.assign({}, config, { offers: undefined }), lipton, during), null);
});

test("the price the shop shows is the price the server charges", () => {
  for (const p of P.filter(x => !x.out)) for (const u of p.units) {
    const shown = pricing.unitOf(p, u.id, config, during);
    const charged = pricing.quote({ items: [{ id: p.id, q: 1, u: u.id }] }, config, P, during).lines[0];
    assert.equal(charged.price, shown.price, `${p.id} ${u.id}`);
  }
});

test("without the shop config (the till), catalogue prices are unchanged", () => {
  assert.equal(pricing.unitOf(lipton, "1").price, lipton.price);
  assert.equal(pricing.unitOf(lipton, "1").was, undefined);
});

test("the catalogue itself is never changed by the sale", () => {
  const before = lipton.units.map(u => u.price).join();
  pricing.quote({ items: [{ id: "lipton", q: 1 }] }, config, P, during);
  pricing.unitOf(lipton, "6", config, during);
  assert.equal(lipton.units.map(u => u.price).join(), before);
});

test("BP-check Day is Sunday 10 January 2027 (a special opening) with a ₦5,000 gift pack", () => {
  const bp = config.offers.bpDay;
  assert.equal(bp.date, "2027-01-10");
  assert.equal(new Date(bp.date + "T12:00:00+01:00").getUTCDay(), 0); // Sunday
  assert.match(bp.from, /^\d\d:\d\d$/);
  assert.match(bp.to, /^\d\d:\d\d$/);
  assert.equal(bp.gift, 5000);
});

test("checkout sends the pack size of every line, so bulk packs aren't charged as singles (regression)", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../js/app.js", import.meta.url), "utf8");
  const sent = app.match(/items: S\.cart\.map\(l => \(\{([^}]*)\}\)\)/);
  assert.ok(sent, "order payload not found in js/app.js");
  assert.match(sent[1], /\bu: l\.u\b/);
  // the rest of the order payload is still sent (a stray comment once swallowed consent)
  const line = app.split("\n").find(l => l.includes("items: S.cart.map(l => ({"));
  assert.match(line, /rxRequest: S\.rxRequest, consent: !!F\.consent,/);
  assert.ok(!/\/\//.test(line), "no comment on the order payload line");
  // and the server prices that payload as the dozen, not one bar
  const q = pricing.quote({ items: [{ id: "pears", q: 1, u: "12" }, { id: "pears", q: 1 }] }, config, P, after);
  assert.deepEqual(Array.from(q.lines).map(l => [l.unit, l.price]), [["12", pears.units.find(u => u.id === "12").price], ["1", pears.price]]);
});
