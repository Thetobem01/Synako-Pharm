/* Synako Pharmacy — website.
   Orders, prescriptions and payments go to the API in /api (Vercel). Business details come
   from js/config.js, products from js/data.js, delivery rules from js/pricing.js.
   When the page runs without a server (the design preview), a built-in demo stands in for
   the API so every flow can still be tried; nothing is saved or charged there. */
(function () {
"use strict";

const CFG = window.SYNAKO_CONFIG, PR = window.SYNAKO_PRICING, art = window.SYNAKO_ART;
const { DEPTS, CATS, P, STATES, FAQ, SYNONYMS } = window.SYNAKO;
const B = CFG.business, L = CFG.licences, H = CFG.hours, D = CFG.delivery, C = CFG.consultation;

const has = v => v != null && String(v).trim() !== "";
const NGN = n => PR.fmtMoney(n, CFG);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = s => document.querySelector(s);
const prod = id => P.find(p => p.id === id);
const cat = id => CATS.find(c => c.id === id);
const OTC_CATS = CATS.filter(c => c.cls === "otc"), POM_CATS = CATS.filter(c => c.cls === "pom");
const dept = id => DEPTS.find(d => d.id === id);
const deptCats = id => CATS.filter(c => c.dept === id);
const W = CFG.wholesale || {};
/* Medicines by form: worked out from the pack and name so new products sort themselves */
const DOSES = [["tablets", "Tablets & capsules"], ["liquids", "Syrups & liquids"], ["ointments", "Creams & ointments"]];
function doseOf(p) {
  if (p.dept !== "otc") return "";
  const t = (p.name + " " + p.pack).toLowerCase();
  if (/tablet|capsule|caplet/.test(t)) return "tablets";
  if (["tube", "jar"].includes(p.form) || /cream|ointment|gel|balm|rub\b/.test(t)) return "ointments";
  if (["syrup", "spray", "drops"].includes(p.form) || /\bml\b|lotion|solution|suspension|syrup/.test(t)) return "liquids";
  return "";
}
const isBulk = p => p.units && p.units.length > 1;
/* Seasonal sale (CFG.offers.sale). Prices come from js/pricing.js, the same code the server charges by. */
const U = (p, u) => PR.unitOf(p, u, CFG);
const onSale = p => !!PR.saleFor(CFG, p);
const nowPrice = p => U(p, "1").price;
const wasPrice = p => onSale(p) ? p.price : p.was; // the usual price, struck through
const SALE = () => CFG.offers && CFG.offers.sale;
const saleLive = () => P.some(onSale);
const saleEnds = () => new Date(SALE().ends).toLocaleDateString(CFG.site.locale, { weekday: "long", day: "numeric", month: "long", timeZone: CFG.site.timezone });
function saleDaysLeft() { const d = Math.ceil((Date.parse(SALE().ends) - Date.now()) / 864e5); return d <= 1 ? "Last day" : `${d} days left`; }
const saleTag = p => onSale(p) ? `<span class="sale-tag">−${PR.saleFor(CFG, p).percent}%</span>` : "";
/* Out of stock: out: true in js/data.js, plus whatever the pharmacy marks on the desk (sent with /api/health) */
P.forEach(p => { p.outInData = !!p.out; });
function applyStock(ids) { const set = new Set(ids || []); P.forEach(p => { p.out = p.outInData || set.has(p.id); }); }

/* ---------- Search: ranks by name, then generic, brand and category; understands common brand names ---------- */
const norm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9%./+ ]+/g, " ").replace(/\s+/g, " ").trim();
function terms(q) {
  const n = norm(q); if (!n) return [];
  return [n].concat(Object.keys(SYNONYMS || {}).filter(k => (" " + n + " ").includes(" " + k + " ") || (k.length > 3 && n.startsWith(k))).map(k => norm(SYNONYMS[k])));
}
function score(p, ts) {
  if (!p._hay) { p._name = norm(p.name); p._hay = norm([p.name, p.generic, p.brand, p.pack].join(" ")); p._more = norm([cat(p.cat).name, dept(p.dept).name, p.use].join(" ")); }
  let best = 0;
  ts.forEach(t => {
    const words = t.split(" ");
    if (p._name.startsWith(t)) best = Math.max(best, 100);
    else if ((" " + p._name).includes(" " + t)) best = Math.max(best, 70);
    else if (p._name.includes(t)) best = Math.max(best, 50);
    else if (words.every(w => (" " + p._hay).includes(" " + w))) best = Math.max(best, 40);
    else if (words.every(w => (" " + p._hay + " " + p._more).includes(" " + w))) best = Math.max(best, 20); // category or description
    else if (words.every(w => (p._hay + " " + p._more).includes(w))) best = Math.max(best, 10);
  });
  return best ? best + (p.pop ? 5 : 0) - (p.out ? 20 : 0) : 0;
}
function searchAll(q, strict) {
  const ts = terms(q); if (!ts.length) return [];
  const hits = P.map(p => [p, score(p, ts)]).filter(([p, sc]) => sc > 0 && (ageOK() || !p.age)).sort((a, b) => b[1] - a[1]);
  const top = hits.length ? hits[0][1] : 0; // suggestions drop loose matches when there are strong ones
  return hits.filter(([, sc]) => !strict || top < 40 || sc >= 40).map(x => x[0]);
}
const hiddenAlcohol = q => !ageOK() && P.some(p => p.age && score(p, terms(q)) >= 20);
const eachFrom = p => Math.min(...p.units.map(u => U(p, u.id).price / u.n));
const stamp = d => new Date(d).toLocaleString(CFG.site.locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: CFG.site.timezone });
const addressLine = [B.address, B.city, B.state].filter(has).join(", ");
const cutoff = PR.fmt12(D.sameDayCutoff);
const threshold = NGN(D.nextDayThreshold);
const bigLimit = D.nextDayThreshold > 0; // large orders go next day only when a limit is set
const bigNote = bigLimit ? ` Orders above ${threshold} are delivered the next day.` : ""; // follows a full stop in the delivery wording
/* Where fast delivery applies, for the wording around the site: " in Okitipupa", " within Ondo State" */
const expressWhere = has(D.expressArea) ? ` in ${D.expressArea}` : "";
const sameDayWhere = (D.localStates || []).length ? ` within ${D.localStates.join(", ")} State` : "";

const IMG = {
  hero: "assets/hero-pharmacist-navy.webp",
  pharmacistMale: "assets/pharmacist-male.webp",
  pharmacistFemale: "assets/pharmacist-female.webp",
  delivery: "assets/delivery.webp",
  mobileMockup: "assets/mobile-mockup.webp"
};

/* Icons: Lucide v1.63.0 (lucide.dev), keyed by the names used across the site.
   ISC Licence. Copyright (c) Lucide Contributors 2022; portions Copyright (c) Cole Bemis 2013-2022 (Feather, MIT).
   Permission to use, copy, modify and/or distribute this software for any purpose with or without fee is hereby granted,
   provided that the above copyright notice and this permission notice appear in all copies. */
/* Icons: Lucide v1.63.0 (lucide.dev), keyed by the names used across the site.
   ISC Licence. Copyright (c) Lucide Contributors 2022; portions Copyright (c) Cole Bemis 2013-2022 (Feather, MIT).
   Permission to use, copy, modify and/or distribute this software for any purpose with or without fee is hereby granted,
   provided that the above copyright notice and this permission notice appear in all copies. */
/* Icons: Lucide v1.63.0 (lucide.dev), keyed by the names used across the site.
   ISC Licence. Copyright (c) Lucide Contributors 2022; portions Copyright (c) Cole Bemis 2013-2022 (Feather, MIT).
   Permission to use, copy, modify and/or distribute this software for any purpose with or without fee is hereby granted,
   provided that the above copyright notice and this permission notice appear in all copies. */
/* Icons: Lucide v1.63.0 (lucide.dev), keyed by the names used across the site.
   ISC Licence. Copyright (c) Lucide Contributors 2022; portions Copyright (c) Cole Bemis 2013-2022 (Feather, MIT).
   Permission to use, copy, modify and/or distribute this software for any purpose with or without fee is hereby granted,
   provided that the above copyright notice and this permission notice appear in all copies. */
const ICONS = {
  thermo: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
  drop: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
  cup: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  pulse: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  heart: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  hand: '<path d="M11 14h2a2 2 0 0 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 16"/><path d="m14.45 13.39 5.05-4.694C20.196 8 21 6.85 21 5.75a2.75 2.75 0 0 0-4.797-1.837.276.276 0 0 1-.406 0A2.75 2.75 0 0 0 11 5.75c0 1.2.802 2.248 1.5 2.946L16 11.95"/><path d="m2 15 6 6"/><path d="m7 20 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a1 1 0 0 0-2.75-2.91"/>',
  rx: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 14h6"/><path d="M12 17v-6"/>',
  wind: '<path d="M12.8 19.6A2 2 0 1 0 14 16H2"/><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2"/><path d="M9.8 4.4A2 2 0 1 1 11 8H2"/>',
  plus: '<path d="M12 11v4"/><path d="M14 13h-4"/><path d="M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M18 6v14"/><path d="M6 6v14"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  steth: '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  syringe: '<path d="m18 2 4 4"/><path d="m17 7 3-3"/><path d="M19 9 8.7 19.3c-1 1-2.5 1-3.4 0l-.6-.6c-1-1-1-2.5 0-3.4L15 5"/><path d="m9 11 4 4"/><path d="m5 19-3 3"/><path d="m14 4 6 6"/>',
  bandage: '<path d="M10 10.01h.01"/><path d="M10 14.01h.01"/><path d="M14 10.01h.01"/><path d="M14 14.01h.01"/><path d="M18 6v12"/><path d="M6 6v12"/><rect x="2" y="6" width="20" height="12" rx="2"/>',
  baby: '<path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M15 12h.01"/><path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/><path d="M9 12h.01"/>',
  germ: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M9 12h6"/><path d="M12 9v6"/>',
  smile: '<path d="M15 10V9"/><path d="M16.472 15a6 6 0 01-8.943 0"/><path d="M9 10V9"/><circle cx="12" cy="12" r="10"/>',
  milk: '<path d="M8 2h8"/><path d="M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2"/><path d="M7 15a6.472 6.472 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/>',
  beer: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>',
  spirit: '<path d="M12 12 4.207 4.207A.707.707 0 0 1 4.707 3h14.586a.707.707 0 0 1 .5 1.207z"/><path d="M12 12v10"/><path d="M7 22h10"/>',
  water: '<path d="M5.116 4.104A1 1 0 0 1 6.11 3h11.78a1 1 0 0 1 .994 1.105L17.19 20.21A2 2 0 0 1 15.2 22H8.8a2 2 0 0 1-2-1.79z"/><path d="M6 12a5 5 0 0 1 6 0 5 5 0 0 0 6 0"/>',
  grain: '<path d="M2 22 16 8"/><path d="M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4Z"/><path d="M11.47 17.47 13 19l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L5 19l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/><path d="M15.47 13.47 17 15l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L9 15l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/><path d="M19.47 9.47 21 11l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L13 11l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/>',
  bug: '<path d="M12 20v-9"/><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/><path d="M14.12 3.88 16 2"/><path d="M21 21a4 4 0 0 0-3.81-4"/><path d="M21 5a4 4 0 0 1-3.55 3.97"/><path d="M22 13h-4"/><path d="M3 21a4 4 0 0 1 3.81-4"/><path d="M3 5a4 4 0 0 0 3.55 3.97"/><path d="M6 13H2"/><path d="m8 2 1.88 1.88"/><path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>',
  mobility: '<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/>',
  badge: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m16 9-5.5 5.5L8 12"/>',
  citrus: '<path d="M21.66 17.67a1.08 1.08 0 0 1-.04 1.6A12 12 0 0 1 4.73 2.38a1.1 1.1 0 0 1 1.61-.04z"/><path d="M19.65 15.66A8 8 0 0 1 8.35 4.34"/><path d="m14 10-5.5 5.5"/><path d="M14 17.85V10H6.15"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  belloff: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/>',
  keys: '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  file: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="m9 15 2 2 4-4"/>',
  chat: '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
  box: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>',
  store: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  cal: '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/><path d="M6 14h2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  pen: '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
  wine: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>',
  scale: '<circle cx="12" cy="5" r="3"/><path d="M6.5 8a2 2 0 0 0-1.905 1.46L2.1 18.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.925-2.54L19.4 9.5A2 2 0 0 0 17.48 8Z"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
  print: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  phone: '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  minus: '<path d="M5 12h14"/>',
  add: '<path d="M5 12h14"/><path d="M12 5v14"/>'
};
const icon = (k, cls) => `<svg class="${cls || "ic"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ICONS.box}</svg>`;

/* ---------- State ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  sget(k) { try { return sessionStorage.getItem(k) || ""; } catch (e) { return ""; } },
  sset(k, v) { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch (e) { /* storage unavailable */ } }
};
const S = {
  mode: "shop", view: "home", filter: "all", tab: "vitamins", q: "", sort: "popular", product: null, qty: 1, unit: "1", page: "about", age18: store.get("synako.age18", false),
  cart: store.get("synako.cart", []).filter(l => l && prod(l.id)).map(l => ({ id: l.id, q: l.q, u: l.u || "1" })), rxRequest: false, step: 1, form: {}, busy: false, error: "",
  journal: { posts: null, err: "", kind: "all", order: "" }, post: null,
  mine: store.get("synako.orders", []), seen: store.get("synako.seen", []).filter(id => prod(id)), trackId: null, track: null, trackErr: "",
  rider: { token: store.sget("synako.rider"), name: store.get("synako.riderName", ""), list: null, err: "" },
  pos: { token: store.sget("synako.pos"), role: store.sget("synako.posRole"), name: store.get("synako.posName", ""), data: null, err: "", tab: "sell", cart: null },
  staff: { token: store.sget("synako.staff"), name: store.sget("synako.staffName"), list: null, sel: null, detail: null, file: null, tab: "overview", err: "", updated: null }
};
const saveCart = () => store.set("synako.cart", S.cart);
const saveMine = () => store.set("synako.orders", S.mine.slice(0, 20));

/* ---------- API (live) with a built-in demo for previews ---------- */
const MEMORY = !!window.SYNAKO_MEMORY_ROUTER || location.protocol === "file:";
const LIVE = { checked: MEMORY, orders: false, payments: false, staff: false, paystackPublicKey: "" };
const DEMO = MEMORY;
async function checkLive() {
  if (MEMORY) return;
  try { const r = await fetch("/api/health", { cache: "no-store" }); if (r.ok) Object.assign(LIVE, await r.json()); } catch (e) { /* offline or no API */ }
  LIVE.checked = true;
}
async function call(path, opts) {
  opts = opts || {};
  const headers = { "Content-Type": "application/json" };
  if (opts.token) headers.Authorization = "Bearer " + opts.token;
  let r;
  try { r = await fetch("/api/" + path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: "no-store" }); }
  catch (e) { throw new Error("We couldn't reach Synako. Check your internet connection and try again."); }
  let j = {}; try { j = await r.json(); } catch (e) { /* empty */ }
  if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong. Please try again."), { status: r.status });
  return j;
}
const demo = (() => {
  const orders = new Map(), reqs = [];
  const NEXT = { pending_review: ["approve", "info", "reject"], info_needed: ["approve", "reject", "resume"], awaiting_payment: ["cancel"], approved_awaiting_payment: ["cancel"], paid: ["packed"], packed: ["dispatched"], out_for_delivery: ["delivered"] };
  const LBL = { awaiting_payment: "Awaiting payment", pending_review: "Pharmacist review", info_needed: "More information needed", approved_awaiting_payment: "Approved, awaiting payment", rejected: "Not approved", paid: "Paid", packed: "Packed", out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled" };
  const id = p => (p || "SYN") + "-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const log = (o, m, internal) => o.history.push({ t: new Date().toISOString(), m, internal: !!internal });
  const pub = o => ({ id: o.id, createdAt: o.createdAt, status: o.status, statusLabel: LBL[o.status], rx: o.rx, rxRequest: o.rxRequest, items: o.items, subtotal: o.subtotal, deliveryFee: o.deliveryFee, total: o.total, priced: o.priced,
    delivery: o.delivery, note: ["info_needed", "rejected"].includes(o.status) ? o.note : "", canPay: ["awaiting_payment", "approved_awaiting_payment"].includes(o.status) && o.priced, history: o.history.filter(h => !h.internal), needsRx: !!o.rx && !o.file && o.status === "info_needed", customer: { name: o.customer.name } });
  const full = o => Object.assign({}, o, { statusLabel: LBL[o.status], actions: NEXT[o.status] || [] });
  const wait = v => new Promise(r => setTimeout(() => r(v), 250));
  function make(b) {
    const q = PR.quote({ items: b.items, state: b.delivery.state, city: b.delivery.city, speed: b.delivery.speed, rxRequest: b.rxRequest }, CFG, P);
    const rx = b.rxRequest || q.lines.some(l => l.cls === "pom");
    const o = { id: id(), createdAt: new Date().toISOString(), rx, rxRequest: !!b.rxRequest, status: rx ? "pending_review" : "awaiting_payment", items: q.lines, subtotal: q.subtotal, deliveryFee: q.deliveryFee, total: q.total, priced: !b.rxRequest,
      delivery: Object.assign({}, b.delivery, { speed: q.speed, label: q.speedLabel }), customer: b.customer, prescriber: rx ? b.prescription : null, file: rx ? b.prescription.file : null, history: [] };
    log(o, "Order placed"); if (rx) log(o, "Prescription received · waiting for pharmacist review"); if (q.big) log(o, "Order above the express limit · next-day delivery");
    orders.set(o.id, o); return o;
  }
  // Two sample prescriptions so the Pharmacist Desk isn't empty in the preview
  [["metf", "Dr K. Eze (sample)", "MDCN 00000", "Sample Clinic, Ikeja, Lagos", "2026-08-02"], ["amox", "Dr F. Bello (sample)", "", "Sample Hospital, Wuse, Abuja", "2026-03-11"]].forEach(([pid, n, reg, clinic, issued], i) => {
    const o = make({ items: [{ id: pid, q: 1 }], delivery: { state: "Lagos", city: "Ikeja", addr: "Sample address", speed: "nextday" }, customer: { name: ["Ada B. (sample)", "Chidi D. (sample)"][i], phone: "08000000000", email: "sample@example.com" }, prescription: { pname: n, preg: reg, pphone: "0800 000 0001", pclinic: clinic, pdate: issued } });
    o.createdAt = new Date(Date.now() - (18 + i * 25) * 60000).toISOString();
  });
  const find = (oid, phone) => { const o = orders.get(String(oid).toUpperCase()); if (!o || String(o.customer.phone).replace(/\D/g, "").slice(-4) !== String(phone).replace(/\D/g, "").slice(-4)) throw new Error("We can't find an order with that number and phone."); return o; };
  return {
    createOrder: b => wait({ order: pub(make(b)) }),
    staffCreate: b => { // a WhatsApp or phone order keyed in on the desk: a prescription order waits for the customer's upload
      const o = make(Object.assign({}, b, { prescription: { file: null } })); o.channel = b.channel || "whatsapp"; o.history = [];
      log(o, `Order placed for the customer on ${{ whatsapp: "WhatsApp", phone: "phone", walkin: "in the shop" }[o.channel] || "WhatsApp"}`); log(o, "Keyed in on the desk · demo", true);
      if (o.rx) { o.status = "info_needed"; o.prescriber = null; o.file = null; o.hasFile = false; o.note = "Please upload your prescription on this page."; log(o, "Waiting for the customer to upload their prescription"); }
      return wait({ order: full(o) });
    },
    rxUpload: (oid, phone, p) => { const o = find(oid, phone); o.prescriber = p; o.file = p.file; o.hasFile = true; o.status = "pending_review"; o.note = ""; log(o, "Prescription uploaded by the customer · waiting for pharmacist review"); return wait({ order: pub(o) }); },
    getOrder: (oid, phone) => wait({ order: pub(find(oid, phone)) }),
    payStart: (oid, phone) => { const o = find(oid, phone); return wait({ reference: o.id + "-1", amount: Math.round(o.total * 100), email: o.customer.email, mock: true }); },
    payVerify: ref => { const o = orders.get(ref.replace(/-\d+$/, "")); o.status = "paid"; log(o, "Payment received · demo (no money taken)"); return wait({ order: pub(o) }); },
    request: () => wait({ id: id("MSG") }),
    staffLogin: (pw, role) => wait({ token: "demo", role: role === "rider" ? "rider" : "staff" }), // a manager on the till, so voids can be tried
    riderList: () => wait({ deliveries: [...orders.values()].filter(o => ["packed", "out_for_delivery"].includes(o.status)).map(o => ({ id: o.id, status: o.status, statusLabel: LBL[o.status], createdAt: o.createdAt, speedId: o.delivery.speed, speed: o.delivery.label, name: o.customer.name, phone: o.customer.phone, addr: o.delivery.addr, landmark: o.delivery.landmark || "", city: o.delivery.city, state: o.delivery.state, note: o.delivery.note || "", items: o.items.length, total: o.total, idCheck: false, rider: o.rider || "", hasCode: false })) }),
    riderAct: () => Promise.reject(new Error("Riders can't update orders in the design preview.")),
    staffList: () => wait({ orders: [...orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(o => ({ id: o.id, createdAt: o.createdAt, status: o.status, statusLabel: LBL[o.status], rx: o.rx, rxRequest: o.rxRequest, customer: o.customer.name, total: o.total, priced: o.priced, items: o.items.map(i => `${i.qty} × ${i.name}`), speed: o.delivery.label })), requests: reqs, missing: missingDetails(), posts: J.merge(jDemo), me: { name: S.staff.name, role: "admin", roleLabel: "Admin (design preview)", master: true }, team: demoTeamList.map(x => Object.assign({}, x)) }),
    weekDraft: () => wait({ draft: J.weekReview([...orders.values()].map(o => ({ createdAt: o.createdAt, status: o.status, rx: o.rx, speed: o.delivery.speed, city: o.delivery.city, state: o.delivery.state, items: o.items.map(i => ({ id: i.id, qty: i.qty })) })), [], P, DEPTS, Date.now(), CFG.site.timezone) }),
    staffOrder: (t, oid) => { const o = orders.get(oid); return wait({ order: full(o), file: o.file || null }); },
    staffAct: (t, b) => {
      const o = orders.get(b.id);
      if (b.action === "notify") { log(o, `Update sent again by ${b.by || "Staff"} (preview: nothing sent)`, true); return wait({ order: full(o), sent: { email: b.via === "sms" ? null : { ok: true }, sms: b.via === "email" ? null : { ok: false, why: "SMS isn't set up in the design preview" } } }); }
      if (!(NEXT[o.status] || []).includes(b.action)) return Promise.reject(new Error("You can't do that now."));
      if (["info", "reject"].includes(b.action) && !b.note) return Promise.reject(new Error("Add a note so the customer knows what to do next."));
      const map = { approve: "approved_awaiting_payment", info: "info_needed", reject: "rejected", resume: "pending_review", cancel: "cancelled", packed: "packed", dispatched: "out_for_delivery", delivered: "delivered" };
      if (b.action === "approve" && o.rxRequest) { const x = Number(b.price); if (!(x > 0)) return Promise.reject(new Error("Enter the price for the prescription items.")); o.items.push({ id: "rx-request", name: b.itemsText || "Prescription items", qty: 1, price: x, total: x, cls: "pom" }); o.subtotal += x; o.total = o.subtotal + o.deliveryFee; o.priced = true; }
      o.status = map[b.action]; o.note = b.note || "";
      const msg = { approve: "Prescription approved by pharmacist · payment link ready", info: "Pharmacist needs more information", reject: "Prescription not approved", resume: "Back in pharmacist review", cancel: "Order cancelled", packed: "Packed and sealed · batch and expiry recorded", dispatched: "Out for delivery", delivered: "Delivered" }[b.action];
      log(o, msg); log(o, `${msg} by ${b.by || "Pharmacist"}${b.note ? ` · “${b.note}”` : ""}`, true);
      return wait({ order: full(o) });
    }
  };
})();
const api = {
  createOrder: b => DEMO ? demo.createOrder(b) : call("orders", { method: "POST", body: b }),
  getOrder: (id, phone) => DEMO ? demo.getOrder(id, phone) : call(`order?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`),
  payStart: (id, phone) => DEMO ? demo.payStart(id, phone) : call("pay-start", { method: "POST", body: { id, phone } }),
  payVerify: reference => DEMO ? demo.payVerify(reference) : call("pay-verify", { method: "POST", body: { reference } }),
  request: b => DEMO ? demo.request(b) : call("requests", { method: "POST", body: b }),
  staffLogin: (password, role, username) => DEMO ? demo.staffLogin(password, role) : call("staff/login", { method: "POST", body: { password, role, username } }),
  changePassword: (t, current, password) => DEMO ? Promise.resolve({ ok: true }) : call("staff/login", { method: "POST", body: { action: "change-password", current, password }, token: t }),
  teamAct: (t, b) => DEMO ? demoTeam(b) : call("staff/orders", { method: "POST", body: b, token: t }),
  riderList: t => DEMO ? demo.riderList() : call("staff/orders?view=rider", { token: t }),
  riderAct: (t, b) => DEMO ? demo.riderAct() : call("staff/orders", { method: "POST", body: b, token: t }),
  staffPost: (t, b) => DEMO ? Promise.resolve({ reminded: 0, cancelled: 0 }) : call("staff/orders", { method: "POST", body: b, token: t }),
  staffList: t => DEMO ? demo.staffList(t) : call("staff/orders", { token: t }),
  staffOrder: (t, id) => DEMO ? demo.staffOrder(t, id) : call("staff/order?id=" + encodeURIComponent(id), { token: t }),
  staffAct: (t, b) => DEMO ? demo.staffAct(t, b) : call("staff/order", { method: "POST", body: b, token: t }),
  staffCreate: (t, b) => DEMO ? demo.staffCreate(b) : call("staff/order", { method: "POST", body: Object.assign({ action: "create" }, b), token: t }),
  rxUpload: (id, phone, prescription) => DEMO ? demo.rxUpload(id, phone, prescription) : call("orders", { method: "POST", body: { action: "rx-upload", id, phone, prescription } }),
  emailReceipt: (id, phone) => DEMO ? new Promise(ok => setTimeout(() => ok({ ok: true, to: "you@…" }), 250)) : call("order", { method: "POST", body: { id, phone, action: "email-receipt" } }),
  journal: () => DEMO ? Promise.resolve({ posts: J.merge(jDemo).filter(p => J.isLive(p, jToday())) }) : call("requests"),
  journalAct: (t, b) => DEMO ? demoJournal(b) : call("staff/orders", { method: "POST", body: b, token: t }),
  posView: t => DEMO ? demoPos().then(x => x.view()) : call("staff/orders?view=pos", { token: t }),
  posAct: (t, b) => DEMO ? demoPosAct(b) : call("staff/orders", { method: "POST", body: b, token: t })
};
const ordersOn = () => DEMO || LIVE.orders;
const paymentsOn = () => DEMO || LIVE.payments;

function loadPaystack() {
  return new Promise((ok, no) => {
    if (window.PaystackPop) return ok();
    const s = document.createElement("script");
    s.src = "https://js.paystack.co/v2/inline.js";
    s.onload = () => ok(); s.onerror = () => no(new Error("We couldn't open the payment window. Check your connection and try again."));
    document.head.appendChild(s);
  });
}
async function payOrder(id, phone) {
  const p = await api.payStart(id, phone);
  if (p.mock) return api.payVerify(p.reference);
  await loadPaystack();
  return new Promise((ok, no) => {
    const pop = new window.PaystackPop();
    pop.newTransaction({
      key: p.publicKey || LIVE.paystackPublicKey, email: p.email, amount: p.amount, currency: "NGN", reference: p.reference,
      onSuccess: t => api.payVerify(t.reference || p.reference).then(ok, no),
      onCancel: () => no(Object.assign(new Error("Payment cancelled. You haven't been charged, and you can pay later from Track order."), { cancel: true })),
      onError: e => no(new Error((e && e.message) || "The payment didn't go through. You haven't been charged."))
    });
  });
}

/* ---------- Router ---------- */
const PAGES = ["about", "contact", "faq", "delivery", "returns", "privacy", "terms", "licences", "cookies", "careers", "wholesale"];
function parse(path) {
  // Case-insensitive, so "/Rider" typed on a phone still opens the rider page
  const seg = path.replace(/^\/+|\/+$/g, "").toLowerCase().split("/").filter(Boolean);
  const r = { view: "home" };
  if (!seg.length || seg[0] === "index.html") return r;
  const [a, b] = seg;
  if (a === "products") { r.view = "shop"; r.filter = b === "prescription" ? "pom" : (b && (FILTERS.includes(b) || dept(b) || cat(b))) ? b : b ? "unknown" : "all"; if (r.filter === "unknown") r.view = "notfound"; }
  else if (a === "product" && b && prod(b)) { r.view = "product"; r.product = b; }
  else if (a === "prescriptions") r.view = "rx";
  else if (a === "controlled-medicines") r.view = "controlled";
  else if (a === "track") { r.view = "track"; if (b) r.trackId = b.toUpperCase(); }
  else if (a === "basket" || a === "checkout") r.view = a;
  else if (["pharmacist", "desk", "staff", "admin"].includes(a)) { r.view = "home"; r.mode = "staff"; }
  else if (["rider", "riders"].includes(a)) { r.view = "home"; r.mode = "rider"; }
  else if (["pos", "till", "counter"].includes(a)) { r.view = "home"; r.mode = "pos"; }
  else if (a === "journal" || a === "blog") { r.view = "journal"; r.post = b || ""; }
  else if (PAGES.includes(a)) { r.view = "page"; r.page = a; }
  else r.view = "notfound";
  return r;
}
const FILTERS = ["otc", "bulk", "sale"].concat(DOSES.map(d => d[0]));
const fpath = f => "/products" + (f === "all" ? "" : f === "pom" ? "/prescription" : "/" + f);
function pathFor() {
  if (S.mode === "staff") return "/pharmacist";
  if (S.mode === "rider") return "/rider";
  if (S.mode === "pos") return "/pos";
  switch (S.view) {
    case "home": return "/";
    case "shop": return fpath(S.filter);
    case "product": return "/product/" + S.product;
    case "rx": return "/prescriptions";
    case "controlled": return "/controlled-medicines";
    case "track": return "/track" + (S.trackId ? "/" + S.trackId : "");
    case "page": return "/" + S.page;
    case "journal": return "/journal" + (S.post ? "/" + S.post : "");
    case "notfound": return location.pathname;
    default: return "/" + S.view;
  }
}
function go(path, opts) {
  opts = opts || {};
  const r = parse(path);
  S.mode = r.mode || "shop";
  S.view = r.view;
  S.error = "";
  if (r.filter) S.filter = r.filter;
  if (r.product) { S.product = r.product; S.qty = 1; S.unit = "1"; S.seen = [r.product].concat(S.seen.filter(x => x !== r.product)).slice(0, 12); store.set("synako.seen", S.seen); }
  closeSuggest();
  if (r.page) S.page = r.page;
  if (r.view === "track") { S.trackId = r.trackId || S.trackId; }
  if (r.view === "journal") S.post = r.post || null;
  if (!MEMORY && !opts.noHistory) { try { history[opts.replace ? "replaceState" : "pushState"]({}, "", pathFor()); } catch (e) { /* stay in memory */ } }
  closeDrawer(true);
  render(true);
  if (S.view === "track" && S.trackId) loadTrack();
  if (S.mode === "shop" && ["journal", "home"].includes(S.view) && !S.journal.posts) loadJournal();
  if (S.mode === "staff" && S.staff.token) loadDesk();
  if (S.mode === "rider" && S.rider.token) loadRider();
  if (S.mode === "pos" && S.pos.token) loadPos();
  const focusTarget = S.mode !== "shop" ? $("#staff-view") : $("#view");
  if (!opts.replace && focusTarget) focusTarget.focus({ preventScroll: true });
}
window.addEventListener("popstate", () => go(location.pathname, { noHistory: true }));
const link = (path, label, cls, extra) => `<a href="${path}" data-link${cls ? ` class="${cls}"` : ""}${extra ? " " + extra : ""}>${label}</a>`;

/* ---------- Small pieces ---------- */
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 3200); }
const photo = (src, style, alt) => `<img src="${src}" alt="${esc(alt || "")}" loading="lazy" decoding="async" data-swap${style ? ` style="${style}"` : ""}>`;
const media = p => p.photo ? `<span class="drawn">${art(p)}</span>${photo(p.photo, "", p.name)}` : `<span class="drawn">${art(p)}</span>`;
const tag = p => (p.cls === "pom" ? `<span class="tag rx">Prescription only</span>` : p.cls === "otc" ? `<span class="tag otc">Over the counter</span>` : `<span class="tag gen">${esc(dept(p.dept).name)}</span>`)
  + (p.age ? ` <span class="tag age">${p.age}+ only</span>` : "");
const badge = p => p.cls === "pom" ? ["rx", "Prescription"] : p.cls === "otc" ? ["otc", "Over the counter"] : p.age ? ["age", `${p.age}+`] : ["gen", dept(p.dept).short];
const alertBox = msg => msg ? `<div class="notice bad" role="alert" tabindex="-1" id="form-error"><b>Something needs attention</b><span>${esc(msg)}</span></div>` : "";
const telLink = n => `<a class="tel" href="tel:${esc(String(n).replace(/\s/g, ""))}">${esc(n)}</a>`;
const phoneText = () => has(B.phone) ? telLink(B.phone) : "";
const phonesText = () => [B.phone, B.phone2].filter(has).map(telLink).join(" · ");
const contactLine = () => has(B.phone) ? `call ${phoneText()}` : `use the ${link("/contact", "contact page", "linkbtn")}`;
function hoursRows() {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const t = s => PR.fmt12(s);
  return [1, 2, 3, 4, 5, 6, 0].map(d => `<dt>${days[d]}</dt><dd>${H.open[d] ? `${t(H.open[d][0])} – ${t(H.open[d][1])}` : "Closed"}</dd>`).join("");
}
function missingDetails() {
  return [["Pharmacy address", B.address], ["City", B.city], ["State", B.state], ["Phone number", B.phone], ["Email", B.email], ["Company name", B.companyName], ["RC number", B.rcNumber],
    ["PCN premises number", L.pcnPremises], ["PCN e-pharmacy licence", L.pcnEPharmacy], ["Superintendent pharmacist", L.superintendentName], ["Superintendent PCN reg. no.", L.superintendentPcnReg], ["PCN ROPSE emblem", L.ropseImage]].filter(([, v]) => !has(v)).map(([k]) => k);
}
function personSVG(kind) {
  const hair = kind === "female" ? `<path d="M112 128c0-44 26-74 58-74s58 30 58 74c0 30-6 56-14 72l-8-70c-8-18-22-26-36-26s-28 8-36 26l-8 70c-8-16-14-42-14-72z" fill="#9FB3D1"/>` : "";
  return `<svg viewBox="0 0 340 420" width="100%" height="100%" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${hair}
    <ellipse cx="170" cy="138" rx="52" ry="62" fill="#B8C8E0"/><path d="M148 186h44v46h-44z" fill="#B8C8E0"/>
    <path d="M24 420c4-96 54-160 146-160s142 64 146 160z" fill="#FFFFFF" stroke="#CACDD8" stroke-width="2"/>
    <path d="M136 262l34 74 34-74c-10-4-22-6-34-6s-24 2-34 6z" fill="#3362AB"/></svg>`;
}
function card(p) {
  const rx = p.cls === "pom", [bc, bl] = badge(p);
  return `<article class="pcard">
    <a class="pcard-media" href="/product/${p.id}" data-link tabindex="-1" aria-hidden="true"><span class="pcard-badge ${bc}">${esc(bl)}</span>${media(p)}</a>
    <div class="pcard-body">
      <p class="pcard-brand">${esc(p.brand === "Generic" ? cat(p.cat).name : p.brand)}</p>
      <h3 class="pcard-name"><a href="/product/${p.id}" data-link>${esc(p.name)}</a></h3>
      <p class="pcard-pack">${esc(p.pack)}</p>
      <p class="pcard-price"><span class="price">${wasPrice(p) ? `<span class="sr">Now </span>` : ""}${NGN(nowPrice(p))}</span>${wasPrice(p) ? ` <s class="was"><span class="sr">Was </span>${NGN(wasPrice(p))}</s>` : ""}${saleTag(p)}</p>
      ${isBulk(p) ? `<p class="pcard-bulk">${icon("layers", "ic sm")}<span>Bulk from <b>${NGN(Math.round(eachFrom(p)))}</b> each</span></p>` : ""}
      ${p.out ? `<button class="btn btn-ghost btn-sm btn-block" type="button" disabled>Out of stock</button>` : `<button class="btn ${rx ? "btn-accent-soft" : "btn-secondary"} btn-sm btn-block" type="button" data-add="${p.id}" aria-label="Add ${esc(p.name)} to basket${rx ? ", prescription needed" : ""}">${rx ? "Add · prescription" : "Add to basket"}</button>`}
    </div>
  </article>`;
}
/* Section heading: eyebrow, title, optional intro and "view all" link */
/* A fine botanical sprig, purely decorative (hidden from assistive technology) */
function sprig(cls) {
  return `<svg class="sprig ${cls || ""}" viewBox="0 0 120 160" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" vector-effect="non-scaling-stroke">
    <path d="M60 158C58 118 62 76 78 30"/><path d="M61 128c-14-4-24-14-28-28 14 2 24 12 28 28z"/><path d="M62 104c14-6 22-18 24-32-12 4-22 16-24 32z"/>
    <path d="M66 74c-12-6-18-18-18-30 12 4 18 16 18 30z"/><path d="M72 52c10-6 16-16 16-28-10 4-16 14-16 28z"/><path d="M78 30c-2-10 0-18 6-26 2 10 0 18-6 26z"/></g></svg>`;
}
function sectionHead(id, eyebrow, title, intro, more, center) {
  return `<header class="shead${center ? " center" : ""}"><div>${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ""}<h2 id="${id}">${title}</h2>${intro ? `<p class="shead-intro">${intro}</p>` : ""}</div>${more || ""}</header>`;
}

/* WhatsApp link to the pharmacy with a ready-written message (only when a number is set in config) */
function waLink(text) {
  return has(B.whatsapp) ? waTo(B.whatsapp, text) : "";
}
/* The WhatsApp Community invite (announcements), only if it really is a WhatsApp invite link */
const communityLink = () => /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(String(B.whatsappCommunity || "").trim()) ? String(B.whatsappCommunity).trim() : "";
/* Floating chat button: names the product on a product page; hidden where it would get in the way */
function waFab() {
  const el = $("#wa-fab"); if (!el) return;
  const p = S.view === "product" && S.product ? prod(S.product) : null;
  const href = waLink(p ? `Hello Synako, I'd like to order ${p.name} (${p.pack}): ${SITE_URL}/product/${p.id}` : "Hello Synako, I'd like to order.");
  const hide = !href || ["checkout", "basket"].includes(S.view);
  el.hidden = hide; if (!hide) el.href = href;
}
/* "Open now · until 6pm" / "Closed · opens Mon 7:30am" from the opening hours */
function openStatus() {
  const c = PR.clock(CFG), today = H.open[c.day], hm = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  if (PR.isOpen(CFG)) return `<span class="lbl open">Open now</span> until ${PR.fmt12(today[1])}`;
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  if (today && c.minutes < hm(today[0])) return `<span class="lbl">Closed.</span> Opens ${PR.fmt12(today[0])} today`;
  for (let i = 1; i <= 7; i++) { const d = (c.day + i) % 7; if (H.open[d]) return `<span class="lbl">Closed.</span> Opens ${i === 1 ? "tomorrow" : days[d]} ${PR.fmt12(H.open[d][0])}`; }
  return `<span class="lbl">Closed</span>`;
}
function seenRow(except) {
  const list = S.seen.filter(id => id !== except).map(prod).filter(p => p && (ageOK() || !p.age)).slice(0, 4);
  return list.length ? `<section class="wrap related" aria-labelledby="seen-title">${sectionHead("seen-title", "", "Recently viewed", "", `<button class="linkbtn" type="button" data-clear-seen>Clear</button>`)}<div class="cards cards-4">${list.map(card).join("")}</div></section>` : "";
}

/* ---------- Age check for wines & spirits ---------- */
const ageOK = () => !!S.age18;
function ageGate() {
  return `<div class="wrap" style="padding-block:2rem 3rem"><section class="panel agegate" aria-labelledby="age-title">${icon("wine", "ic big")}
    <h1 id="age-title" class="h2">Are you 18 or over?</h1>
    <p class="muted">Wines, spirits and beer are sold only to adults aged 18 and over. We check your date of birth at checkout, and our rider will ask for photo ID on delivery.</p>
    <div class="ctas"><button class="btn btn-primary btn-lg" type="button" data-age="yes">Yes, I'm 18 or over</button>${link("/", "No, take me back", "btn btn-ghost btn-lg")}</div>
    <p class="small muted">Please drink responsibly. Don't drink alcohol if you're pregnant, driving, or taking medicines that warn against it. ${link("/contact", "Ask our pharmacist", "linkbtn")} if you're not sure.</p>
  </section></div>`;
}

/* ---------- Home (follows the Figma "Main Web" frame, refined) ---------- */
/* ---------- Seasonal offers on the home page (CFG.offers); each hides itself once it ends ---------- */
function saleSection() {
  if (!SALE() || !saleLive()) return "";
  const s = SALE(), pct = PR.saleFor(CFG, P.find(onSale)).percent;
  const picks = P.filter(p => onSale(p) && !p.out && (!p.age || ageOK())).sort((a, b) => (b.pop || 0) - (a.pop || 0)).slice(0, 6);
  const names = s.depts.map(d => dept(d) ? dept(d).name.toLowerCase() : d).join(", ").replace(/, ([^,]*)$/, " and $1");
  return `
  <section class="section tight" aria-labelledby="sale-title"><div class="wrap"><div class="salefield">
    <div class="sale-head">
      <div><p class="eyebrow">${esc(s.name)} · ${saleDaysLeft()}</p>
        <h2 id="sale-title"><span class="sale-pct">${pct}% off</span> for the festive season</h2>
        <p class="shead-intro">Every pack of ${esc(names)}, single or bulk, until ${esc(saleEnds())}. The sale price is what you pay at checkout. Medicines aren't included.</p></div>
      ${link(fpath("sale"), "Shop the sale <span aria-hidden=\"true\">→</span>", "btn btn-primary btn-lg")}
    </div>
    <div class="cards">${picks.map(card).join("")}</div>
  </div></div></section>`;
}
function bpDayEnd(bp) { return Date.parse(`${bp.date}T${bp.to}:00+01:00`); }
function bpDaySection() {
  const bp = CFG.offers && CFG.offers.bpDay;
  if (!bp || !bp.date || !(Date.now() <= bpDayEnd(bp))) return "";
  const day = new Date(`${bp.date}T12:00:00+01:00`), f = o => day.toLocaleDateString(CFG.site.locale, Object.assign({ timeZone: CFG.site.timezone }, o));
  const sunday = day.getUTCDay() === 0 || !CFG.hours.open[day.getUTCDay()];
  return `
  <section class="section tight" aria-labelledby="bp-title"><div class="wrap"><div class="bpfield">
    <p class="bp-date" aria-hidden="true"><span>${esc(f({ weekday: "long" }))}</span><b>${esc(f({ day: "numeric" }))}</b><span>${esc(f({ month: "long" }))}</span></p>
    <div class="bp-copy">
      <p class="eyebrow">In store · Free</p>
      <h2 id="bp-title">${esc(bp.name || "Free BP-check Day")}</h2>
      <p class="shead-intro">Pop into our pharmacy for a free blood pressure check with our pharmacist. No appointment needed.</p>
      <ul class="bp-facts">
        <li>${icon("clock", "ic sm")}<span><b>${esc(f({ weekday: "long", day: "numeric", month: "long" }))}</b>, ${PR.fmt12(bp.from)}–${PR.fmt12(bp.to)}${sunday ? " · special Sunday opening" : ""}</span></li>
        ${addressLine ? `<li>${icon("pin", "ic sm")}<span>${esc(addressLine)}</span></li>` : ""}
        ${bp.gift ? `<li class="bp-gift">${icon("gift", "ic sm")}<span>Everyone who has a check takes home a <b>free gift pack worth ${NGN(bp.gift)}</b></span></li>` : ""}
      </ul>
      <div class="ctas">${link("/contact", "Find us and opening hours", "btn btn-primary")}</div>
    </div>
    <span class="bp-ic" aria-hidden="true">${icon("heart", "ic")}</span>
  </div></div></section>`;
}
function vHome() {
  const popular = P.filter(p => p.pop && !p.age).slice(0, 6);
  const TABS = [["vitamins", "Vitamins"], ["scales", "Weighing scales"], ["gloves", "Gloves"], ["hot-drinks", "Tea & Milo"], ["breakfast", "Breakfast"], ["body", "Body care"]];
  const tabItems = P.filter(p => p.cat === S.tab).slice(0, 4);
  return `
  <section class="hero" aria-labelledby="hero-title"><div class="wrap hero-stage">
    <div class="hero-copy">
      <p class="eyebrow">Retail &amp; wholesale pharmacy · Delivery across Nigeria</p>
      <h1 id="hero-title">Your Pathway to <br class="br-lg">Health and <em>Wellness</em></h1>
      <p class="lede">Genuine NAFDAC-registered medicines checked by our pharmacists, plus medical equipment, surgical supplies and provisions. Buy one pack or a whole carton, and we'll deliver it to your door.</p>
      <div class="ctas">${link("/products", "Shop all products", "btn btn-primary btn-lg")}${link("/prescriptions", "Send a prescription", "btn btn-accent btn-lg")}</div>
      <ul class="hero-points">
        <li>${icon("check", "ic sm")} Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)}</li>
        <li>${icon("check", "ic sm")} Same day for orders before ${cutoff}</li>
        <li>${icon("check", "ic sm")} Free advice from a pharmacist</li>
      </ul>
    </div>
    <figure class="hero-scene">
      <img src="${IMG.hero}" alt="A smiling Synako pharmacist working on a laptop in front of shelves of medicines" width="1024" height="576" fetchpriority="high" decoding="async">
      <figcaption class="hero-card">${icon("shield", "ic")}<span><b>Pharmacist-checked</b><span>Every order is reviewed by a registered Synako pharmacist.</span></span></figcaption>
    </figure>
  </div></section>

  <section class="trust" aria-label="Why shop with Synako"><div class="wrap trust-grid">
    <div>${icon("shield", "ic")}<p><b>Registered pharmacy</b><span>${has(L.pcnEPharmacy) ? `PCN e-pharmacy licence ${esc(L.pcnEPharmacy)}` : "Pharmacy Council of Nigeria"}</span></p></div>
    <div>${icon("file", "ic")}<p><b>Prescriptions checked</b><span>Before anything is charged</span></p></div>
    <div>${icon("badge", "ic")}<p><b>NAFDAC-registered</b><span>From approved suppliers</span></p></div>
    <div>${icon("card", "ic")}<p><b>Secure payment</b><span>Card, transfer or USSD by Paystack</span></p></div>
  </div></section>
${saleSection()}${bpDaySection()}
  <section class="section" aria-labelledby="routes-title"><div class="wrap"><div class="bpanel">
    ${sectionHead("routes-title", "Shop by department", "Everything in our store, <em>online</em>", "", "", true)}
    <div class="routes depts">
      ${DEPTS.map(d => `<a class="route${d.id === "pom" ? " rx" : d.age ? " age" : ""}" href="${fpath(d.id)}" data-link><span class="route-ic">${icon(d.icon, "ic")}</span><span><b>${esc(d.name)}</b><span>${P.filter(p => p.dept === d.id).length} products${d.age ? ` · ${d.age}+ only` : d.id === "pom" ? " · prescription needed" : ""}</span></span><span class="arrow" aria-hidden="true">→</span></a>`).join("")}
      <a class="route lock" href="/controlled-medicines" data-link><span class="route-ic">${icon("lock", "ic")}</span><span><b>Controlled medicines</b><span>In store only · not sold online</span></span><span class="arrow" aria-hidden="true">→</span></a>
    </div>
  </div></div></section>

  <section class="section tight" aria-labelledby="popular-title"><div class="wrap">
    ${sectionHead("popular-title", "Bestsellers", "Most popular products", "", link("/products", "View all products <span aria-hidden=\"true\">→</span>", "more"))}
    <div class="cards">${popular.map(card).join("")}</div>
    <div class="strip">${icon("rx", "ic")}<p><b>Have a prescription?</b> Upload it at checkout. You pay only after our pharmacist approves it.</p>${link("/prescriptions", "How it works <span aria-hidden=\"true\">→</span>", "more")}</div>
  </div></section>

  ${S.seen.length ? seenRow() : ""}

  ${wholesaleBand()}

  <section class="section tight" aria-label="Services"><div class="wrap pair">
    <article class="feature">
      <div class="feature-copy"><p class="eyebrow">Free advice</p><h2>Talk to a Pharmacist</h2>
        <p>Don't self medicate. Talk to an expert. Reach a Synako pharmacist in <strong>under ${C.freeMinutes} minutes</strong> during opening hours. Need longer? Book a consultation.</p>${link("/contact", "Get started", "btn btn-primary")}</div>
      <div class="feature-photo"><div class="fallback">${personSVG("female")}</div>${photo(IMG.pharmacistFemale, "object-position:42% 30%", "A Synako pharmacist on the phone")}</div>
    </article>
    <article class="feature feature-warm">
      <div class="feature-copy"><p class="eyebrow">Fast delivery</p><h2>Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)}</h2>
        <p>Tired of waiting in a queue? Too weak to go to the store? We bring your medicines to you.${bigNote}</p>${link("/products", "Order now", "btn btn-primary")}</div>
      <div class="feature-photo"><div class="fallback">${icon("truck", "ic huge")}</div>${photo(IMG.delivery, "", "A Synako delivery rider holding parcels")}</div>
    </article>
  </div></section>

  <section class="section tight" aria-labelledby="browse-title"><div class="wrap">
    ${sectionHead("browse-title", "Browse", "Medicines &amp; health products", "", "", true)}
    <div class="tabs" role="tablist" aria-label="Product categories">
      ${TABS.map(([id, label]) => `<button type="button" role="tab" id="tab-${id}" aria-controls="tabpanel" data-tab="${id}" aria-selected="${S.tab === id}" tabindex="${S.tab === id ? 0 : -1}">${label}</button>`).join("")}
    </div>
    <div class="cards cards-4" role="tabpanel" id="tabpanel" aria-labelledby="tab-${S.tab}">${tabItems.map(card).join("")}</div>
    <div class="center">${link("/products/" + S.tab, "View all " + esc(cat(S.tab).name.toLowerCase()), "btn btn-secondary")}</div>
  </div></section>

  <section class="section tight" aria-labelledby="steps-title"><div class="wrap"><div class="bfield">
    ${sectionHead("steps-title", "Prescriptions", "How prescription orders <em>work</em>", "Required by Nigeria's Electronic Pharmacy Regulations 2026, and it keeps you safe.", "", true)}
    <ol class="steps">${stepsHTML()}</ol>
    <div class="center">${link("/prescriptions", "Start a prescription order", "btn btn-accent btn-lg")}</div>
  </div></div></section>

  ${journalTeaser()}

  ${mobileBanner()}`;
}
/* Retail or wholesale: the same shop, choose how much you buy */
function wholesaleBand() {
  return `<section class="section tight" aria-labelledby="ws-title"><div class="wrap"><div class="wsband">
    <div><p class="eyebrow">Retail &amp; wholesale</p><h2 id="ws-title">One pack or a whole carton, your choice</h2>
      <p>Every product shows its wholesale options: dozens, cartons, cases and packs, each with its own bulk price. Choose the quantity you want, pay online by card, transfer or USSD, and we'll deliver anywhere in Nigeria.</p>
      <div class="ctas">${link("/products/bulk", "Shop wholesale prices", "btn btn-primary")}${link("/wholesale", "How wholesale works", "btn btn-secondary")}</div></div>
    <ul class="wspoints">
      <li>${icon("layers", "ic")}<span><b>Bulk prices on ${P.filter(isBulk).length} products</b><span>Save up to ${Math.max(...P.flatMap(p => p.units.map(u => u.save)))}% per pack</span></span></li>
      <li>${icon("truck", "ic")}<span><b>Delivered nationwide</b><span>All 36 states and the FCT</span></span></li>
      <li>${icon("store", "ic")}<span><b>For shops, clinics and homes</b><span>Large order? Request a trade quote</span></span></li>
    </ul></div></div></section>`;
}
/* The "Try it now on mobile" banner, as designed */
function mobileBanner() {
  return `<section class="mbanner" aria-labelledby="mb-title"><div class="wrap mb-grid">
    <div class="mb-copy">
      <h2 id="mb-title"><span class="mb-try">Try it </span><span class="mb-now">now on</span><br><span class="mb-mobile">mobile</span></h2>
      <p>Your hand held device is also available for you to place your orders, calls or events. Remember, we are available to our customers 24/7.</p>
      <div class="mb-stores">
        <button class="mb-store apple" type="button" data-app aria-label="Download on the App Store (coming soon)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-3.2 14.9H6.9l.7-1.2h1.9zm4.8 0h-3.3l3.2-5.6-1-1.7.9-1.6 1.9 3.3zm3.6 0h-2.1l-.7-1.2h2.1zm-5.4-6.3L9.1 6.4l.9-1.6 1.8 3.2z"/></svg>
          <span><small>Download on</small><b>App Store</b></span></button>
        <button class="mb-store google" type="button" data-app aria-label="Get it on Google Play (coming soon)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#00C3FF" d="M4 2.6v18.8c0 .3.2.5.4.6L14.8 12 4.4 2c-.2.1-.4.3-.4.6z"/><path fill="#FFCE00" d="M18.4 8.4L14.8 12l3.6 3.6 3.4-1.9c1-.6 1-2 0-2.6z"/><path fill="#FF3A44" d="M14.8 12L4.4 22c.3.2.6.2.9 0l13.1-6.4z"/><path fill="#00F076" d="M14.8 12l3.6-3.6L5.3 2c-.3-.2-.6-.2-.9 0z"/></svg>
          <span><small>Get it on</small><b>Google Play</b></span></button>
      </div>
    </div>
    <div class="mb-art"><img src="${IMG.mobileMockup}" alt="The Synako website open on two phones" width="286" height="332" loading="lazy"></div>
  </div></section>`;
}
function stepsHTML() {
  return `<li class="step"><span class="n" aria-hidden="true">1</span><h3>Upload your prescription</h3><p>A photo or scan from a licensed prescriber, with their Nigerian clinic address, registration number and signature.</p></li>
    <li class="step"><span class="n" aria-hidden="true">2</span><h3>Our pharmacist checks it</h3><p>We confirm the prescriber, the date (valid for 6 months) and that the medicine is right for you.</p></li>
    <li class="step"><span class="n" aria-hidden="true">3</span><h3>You pay once approved</h3><p>Nothing is charged until your prescription is approved. Pay by card, bank transfer or USSD through Paystack.</p></li>
    <li class="step"><span class="n" aria-hidden="true">4</span><h3>We pack and deliver</h3><p>Sealed packaging and tracked delivery, with a pharmacist on call for questions.</p></li>`;
}

/* ---------- Shop ---------- */
const filterAge = f => (dept(f) && dept(f).age) || (cat(f) && cat(f).age) || 0;
function matches(p, f) {
  if (f === "all") return true;
  if (f === "bulk") return isBulk(p);
  if (f === "sale") return onSale(p);
  if (DOSES.some(d => d[0] === f)) return doseOf(p) === f;
  if (dept(f)) return p.dept === f;
  return p.cat === f;
}
function filtered() {
  let list = P.filter(p => matches(p, S.filter));
  if (!ageOK() && !filterAge(S.filter)) list = list.filter(p => !p.age); // alcohol stays out of general lists until the visitor confirms their age
  if (S.q) { const ranked = searchAll(S.q); list = ranked.filter(p => list.includes(p)); if (S.sort === "popular") return list; }
  const by = { popular: (a, b) => (b.pop || 0) - (a.pop || 0), low: (a, b) => nowPrice(a) - nowPrice(b), high: (a, b) => nowPrice(b) - nowPrice(a), az: (a, b) => a.name.localeCompare(b.name) }[S.sort];
  return list.sort(by);
}
function filterTitle() {
  if (S.q) return `Results for “${esc(S.q)}”`;
  if (S.filter === "all") return "All products";
  if (S.filter === "bulk") return "Wholesale &amp; bulk prices";
  if (S.filter === "sale") return SALE() ? esc(SALE().name) : "Sale";
  const d = DOSES.find(x => x[0] === S.filter); if (d) return esc(d[1]);
  return esc((dept(S.filter) || cat(S.filter)).name);
}
function vShop() {
  if (filterAge(S.filter) && !ageOK()) return ageGate();
  const list = filtered();
  const count = f => P.filter(p => matches(p, f) && (ageOK() || !p.age || filterAge(f))).length;
  const fb = (f, label) => `<a href="${fpath(f)}" data-link aria-current="${S.filter === f ? "page" : "false"}"><span>${label}</span><span class="ct">${count(f)}</span></a>`;
  const here = dept(S.filter) ? S.filter : cat(S.filter) ? cat(S.filter).dept : DOSES.some(d => d[0] === S.filter) ? "otc" : "";
  const chips = [["all", "All"]].concat(saleLive() || S.filter === "sale" ? [["sale", "Sale"]] : [], [["bulk", "Wholesale"]]).concat(DEPTS.map(d => [d.id, d.short]), here ? [[here, "All " + dept(here).short.toLowerCase()]].concat(here === "otc" ? DOSES : [], deptCats(here).map(c => [c.id, c.name])) : []);
  const isPom = S.filter === "pom" || (cat(S.filter) && cat(S.filter).cls === "pom");
  const ws = W.minTradeOrder ? ` for orders over ${NGN(W.minTradeOrder)}` : "";
  return `<div class="wrap page-head"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}<span aria-hidden="true">/</span>${link("/products", "Products")}${cat(S.filter) ? `<span aria-hidden="true">/</span>${link(fpath(cat(S.filter).dept), esc(dept(cat(S.filter).dept).name))}` : ""}</nav><h1>${filterTitle()}</h1>${dept(S.filter) && !S.q ? `<p class="muted lead">${esc(dept(S.filter).intro)}</p>` : ""}</div>
  <div class="wrap shop">
    <nav class="filters" aria-label="Product departments">
      ${fb("all", "All products")}${saleLive() ? fb("sale", esc(SALE().name)) : ""}${fb("bulk", "Wholesale &amp; bulk prices")}
      ${DEPTS.map(d => `<h2 class="fh">${esc(d.name)}${d.age ? ` <span class="tag age">${d.age}+</span>` : ""}</h2>${fb(d.id, "All " + esc(d.short.toLowerCase()))}${d.id === "otc" ? DOSES.map(([f, l]) => fb(f, l)).join("") : ""}${deptCats(d.id).map(c => fb(c.id, esc(c.name))).join("")}`).join("")}
      <h2 class="fh">Controlled medicines</h2><a href="/controlled-medicines" data-link><span>In store only</span><span class="ct">${icon("lock", "ic sm")}</span></a>
    </nav>
    <div style="min-width:0">
      <nav class="chips" aria-label="Product departments">${chips.map(([f, l]) => `<a href="${fpath(f)}" data-link aria-current="${S.filter === f ? "page" : "false"}">${esc(l)}</a>`).join("")}</nav>
      ${isPom ? `<div class="notice rx small" style="margin-bottom:1rem"><b>Prescription needed at checkout</b><span>You can add these to your basket, then upload a valid prescription. Our pharmacist checks it before anything is charged. Prescription medicines are sold in single packs; licensed pharmacies and hospitals can ${link("/wholesale", "request a trade quote", "linkbtn")}.</span></div>` : ""}
      ${S.filter === "sale" ? (saleLive() ? `<div class="notice sale small" style="margin-bottom:1rem"><b>${PR.saleFor(CFG, P.find(onSale)).percent}% off until ${esc(saleEnds())}</b><span>Every pack in ${esc(SALE().depts.map(d => dept(d) ? dept(d).name : d).join(", ").replace(/, ([^,]*)$/, " and $1"))}, single or bulk. The sale price is what you pay at checkout. Medicines aren't included.</span></div>` : `<div class="notice info small" style="margin-bottom:1rem"><b>Our sale has ended</b><span>Thanks for shopping with us. Everything is back to its usual price.</span></div>`) : ""}
      ${S.filter === "bulk" ? `<div class="notice info small" style="margin-bottom:1rem"><b>Buy by the dozen, carton or case</b><span>Open any product and choose a wholesale option to see its bulk price. You pay online at checkout as usual. Need more than we sell online, or prescription medicines for a licensed premises? ${link("/wholesale", "Request a trade quote", "linkbtn")}${ws}.</span></div>` : ""}
      ${filterAge(S.filter) ? `<div class="notice rx small" style="margin-bottom:1rem"><b>18+ only · ID checked on delivery</b><span>Please drink responsibly. Alcohol doesn't mix with many medicines; ${link("/contact", "ask our pharmacist", "linkbtn")} if you're unsure.</span></div>` : ""}
      <div class="toolbar"><p class="muted small" role="status">${list.length} product${list.length === 1 ? "" : "s"}${S.q ? ` · <button class="linkbtn" type="button" data-clear>Clear search</button>` : ""}</p>
        <label class="sort" for="sort">Sort by <select id="sort">${[["popular", "Most popular"], ["low", "Price: low to high"], ["high", "Price: high to low"], ["az", "Name: A to Z"]].map(([v, l]) => `<option value="${v}" ${S.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <h2 class="sr">${filterTitle()}: products</h2>
      ${list.length ? `<div class="grid-shop">${list.map(card).join("")}</div>`
        : S.q && hiddenAlcohol(S.q) ? `<div class="empty"><p><b>Looking for wines, spirits or beer?</b></p><p style="margin:.4rem 0 1rem">They're in our 18+ section.</p>${link("/products/wines", "Go to Wines &amp; spirits", "btn btn-primary")}</div>`
        : `<div class="empty"><p><b>No products match${S.q ? ` “${esc(S.q)}”` : " here yet"}.</b></p><p style="margin-top:.4rem">Try a generic name, such as paracetamol, or ${link("/contact", "ask our pharmacist", "linkbtn")} if we stock it. Controlled medicines aren't listed online.</p></div>`}
    </div>
  </div>`;
}

const STORAGE = { wines: "Store upright in a cool, dark place.", provisions: "Store in a cool, dry place. Check the best-before date on the pack.", equipment: "Store in a clean, dry place.", surgical: "Store in a clean, dry place away from direct sunlight.", "personal-care": "Store below 30°C, away from direct sunlight." };
function unitPicker(p) {
  if (!isBulk(p)) return "";
  return `<fieldset class="units"><legend>Choose how you buy</legend>${p.units.map(x => U(p, x.id)).map(u => `<label class="unit${S.unit === u.id ? " on" : ""}"><input type="radio" name="unit" value="${u.id}" ${S.unit === u.id ? "checked" : ""}>
    <span class="unit-l"><b>${u.n > 1 ? esc(u.label) : "Single"}</b><span>${u.n > 1 ? `${u.n} × ${esc(p.pack)}` : esc(p.pack)}</span></span>
    <span class="unit-p"><b class="num">${NGN(u.price)}</b>${u.was ? ` <s class="was small"><span class="sr">Was </span>${NGN(u.was)}</s>` : ""}<span>${u.n > 1 ? `${NGN(Math.round(u.price / u.n))} each${u.save ? ` · <span class="save">save ${u.save}%</span>` : ""}` : "Retail price"}</span></span></label>`).join("")}</fieldset>`;
}
function vProduct() {
  const p = prod(S.product); if (!p) return vNotFound();
  if (p.age && !ageOK()) return ageGate();
  const rx = p.cls === "pom", c = cat(p.cat), d = dept(p.dept), med = p.cls !== "gen";
  const unit = U(p, S.unit) || p.units[0], max = PR.maxQty(p, unit);
  if (S.qty > max) S.qty = max;
  const related = P.filter(x => x.cat === p.cat && x.id !== p.id).slice(0, 4);
  return `<div class="wrap page-head" style="padding-bottom:.5rem"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}<span aria-hidden="true">/</span>${link(fpath(p.dept), esc(d.name))}<span aria-hidden="true">/</span>${link("/products/" + p.cat, esc(c.name))}</nav></div>
  <div class="wrap pdp">
    <div class="visual">${media(p)}</div>
    <div class="info">
      <div>${tag(p)}</div>
      <h1>${esc(p.name)}</h1>
      <div class="brand">${esc(p.brand)} · <span class="muted" style="font-weight:400">${esc(p.pack)}</span></div>
      <div>${wasPrice(p) ? `<span class="was num" style="text-decoration:line-through;margin-right:.5rem"><span class="sr">Was </span>${NGN(wasPrice(p))}</span>` : ""}<span class="price num">${NGN(nowPrice(p))}</span>${saleTag(p)}${isBulk(p) ? ` <span class="bulk-txt small">· wholesale from ${NGN(Math.round(eachFrom(p)))} each</span>` : ""}</div>
      ${onSale(p) ? `<p class="sale-note small">${esc(SALE().name)}: ${PR.saleFor(CFG, p).percent}% off every pack until ${esc(saleEnds())}.</p>` : ""}
      ${rx ? `<div class="notice rx"><b>Prescription required</b><span>Add it to your basket, then upload your prescription at checkout. Our pharmacist checks it before you pay, and we only supply it if the prescription is valid.</span></div>`
        : p.age ? `<div class="notice rx"><b>${p.age}+ only</b><span>We confirm your date of birth at checkout, and our rider checks photo ID on delivery. Please drink responsibly.</span></div>`
        : med ? `<div class="notice info"><b>Over-the-counter</b><span>Our pharmacist may contact you before sending it if they need to check it's right for you.</span></div>` : ""}
      ${p.out ? `<div class="notice bad"><b>Out of stock</b><span>We're restocking this item. Leave your phone number or email and we'll tell you as soon as it's back, or ${link("/contact", "ask our pharmacist", "linkbtn")} for an alternative.</span></div>
        <form class="restock" id="restockform" novalidate><input type="hidden" name="product" value="${esc(p.id)}"><div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
          <label for="rsc" class="sr">Phone number or email</label><input id="rsc" name="contact" required placeholder="Phone number or email" autocomplete="email">
          <button class="btn btn-primary" type="submit">Tell me when it's back</button></form>` : ""}
      ${p.out ? "" : unitPicker(p)}
      ${p.out ? "" : `<div class="buy">
        <div class="qty" role="group" aria-label="Quantity"><button type="button" data-qty="-1" aria-label="Decrease quantity">−</button><span class="num" id="qty-val" aria-live="polite">${S.qty}</span><button type="button" data-qty="1" aria-label="Increase quantity">+</button></div>
        <button class="btn ${rx ? "btn-accent" : "btn-primary"} btn-lg" type="button" data-add="${p.id}" data-withqty="1">${rx ? "Add to basket · prescription needed" : "Add to basket"}</button>
      </div>
      <p class="small muted" id="buy-total" aria-live="polite">${buyTotal(p)}</p>`}
      <div class="pdp-links"><button class="linkbtn" type="button" data-share>${icon("share", "ic sm")} Share</button>${waLink(`Hello Synako, I'd like to ask about ${p.name} (${p.pack}): ${SITE_URL}/product/${p.id}`) ? `<a class="linkbtn" href="${esc(waLink(`Hello Synako, I'd like to ask about ${p.name} (${p.pack}): ${SITE_URL}/product/${p.id}`))}" target="_blank" rel="noopener">${icon("chat", "ic sm")} Ask on WhatsApp</a>` : ""}</div>
      <dl class="specs">
        <dt>${rx || p.strength || doseOf(p) ? "Active ingredient" : "Product type"}</dt><dd>${esc(p.generic)}</dd>
        ${p.strength ? `<dt>Strength</dt><dd>${esc(p.strength)}</dd>` : ""}
        <dt>Pack size</dt><dd>${esc(p.pack)}</dd>
        <dt>${med ? "Classification" : "Department"}</dt><dd>${rx ? "Prescription-only medicine (POM)" : med ? "Over-the-counter (OTC)" : esc(d.name)}</dd>
        ${isBulk(p) ? `<dt>Wholesale</dt><dd>${p.units.slice(1).map(u => `${esc(u.label)} of ${u.n}`).join(", ")}</dd>` : ""}
        ${has(p.nafdac) ? `<dt>NAFDAC reg. no.</dt><dd>${esc(p.nafdac)}</dd>` : ""}
        <dt>Storage</dt><dd>${STORAGE[p.dept] || "Store below 30°C in a dry place, away from sunlight and out of reach of children."}</dd>
      </dl>
      <div class="facts">
        <details open><summary>${med ? "What it's for" : "About this product"}</summary><p>${esc(p.use)}</p></details>
        ${p.how ? `<details><summary>How to use</summary><p>${esc(p.how)}${med ? " Always read the label and patient leaflet." : ""}</p></details>` : ""}
        ${p.warn ? `<details><summary>Warnings</summary><p>${esc(p.warn)}</p></details>` : ""}
        <details><summary>Delivery</summary><p>Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)} during opening hours, or same-day delivery${esc(sameDayWhere)} for orders placed before ${cutoff}.${bigNote} Other states take 2–4 working days. We deliver within Nigeria only.</p></details>
      </div>
      <p class="small muted">Questions about this product, or need a larger quantity? ${link("/contact", "Talk to us", "linkbtn")} or ${link("/wholesale", "request a trade quote", "linkbtn")}.</p>
    </div>
  </div>
  ${related.length ? `<section class="wrap related" aria-labelledby="rel-title">${sectionHead("rel-title", "", "More in " + esc(c.name), "", link("/products/" + p.cat, "View all <span aria-hidden=\"true\">→</span>", "more"))}<div class="cards cards-4">${related.map(card).join("")}</div></section>` : ""}
  ${seenRow(p.id)}`;
}
function buyTotal(p) {
  const u = U(p, S.unit) || p.units[0];
  return u.n > 1 || S.qty > 1 ? `${S.qty} × ${u.n > 1 ? `${esc(u.label)} of ${u.n}` : "single"} = <b class="num">${NGN(u.price * S.qty)}</b>${u.n > 1 ? ` · ${S.qty * u.n} packs` : ""}` : "";
}

/* ---------- Controlled medicines (information only, nothing for sale) ---------- */
function vControlled() {
  return `<div class="wrap page-head"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}<span aria-hidden="true">/</span>${link("/products", "Products")}</nav>
    <h1>Controlled medicines</h1><p class="muted lead">Available in store only, with a valid prescription.</p></div>
  <div class="wrap two">
    <div style="display:grid;gap:1.25rem">
      <div class="notice rx"><b>Why you can't order these online</b><span>Nigeria's Electronic Pharmacy Regulations 2026 prohibit the online sale of controlled medicines and dangerous drugs. This protects patients from misuse and counterfeit supply. Synako follows these rules, so controlled medicines are not listed or sold on this website.</span></div>
      <div class="panel prose">
        <h2>What counts as a controlled medicine?</h2>
        <p>Controlled medicines are those the law restricts more tightly because they can cause dependence or be misused. They can include some strong painkillers, some medicines for sleep or anxiety, some medicines for seizures or nerve pain, and some medicines for ADHD. Our pharmacist can tell you whether a medicine on your prescription is controlled.</p>
        <h2>How to get a controlled medicine from Synako</h2>
        <ol class="olist">
          <li><b>Contact us first</b> so we can check stock and have it ready: ${contactLine()}.</li>
          <li><b>Bring your original prescription</b> to our pharmacy${addressLine ? ` at ${esc(addressLine)}` : ""}. Photos and copies aren't accepted for controlled medicines.</li>
          <li><b>Bring photo ID.</b> The medicine must be collected by the patient, or a named representative with their own ID.</li>
          <li><b>Our pharmacist checks and supplies it,</b> records it in our controlled drugs register, and explains how to take it safely.</li>
        </ol>
        <h2>Something on your prescription is controlled?</h2>
        <p>If you upload a prescription online that includes a controlled medicine, we'll prepare the other items as normal and our pharmacist will contact you to arrange collection of the controlled item in store.</p>
      </div>
    </div>
    <aside class="panel" style="display:grid;gap:.75rem;align-content:start">
      <h2 class="h3">Our pharmacy</h2>
      <dl class="kv">${addressLine ? `<dt>Address</dt><dd>${esc(addressLine)}</dd>` : ""}${has(B.phone) ? `<dt>Phone</dt><dd>${phoneText()}</dd>` : ""}<dt>Hours</dt><dd>${esc(H.label)}</dd></dl>
      ${link("/contact", "Contact the pharmacy", "btn btn-primary")}
      <p class="small muted">Looking for other medicines? ${link("/products/prescription", "Prescription medicines", "linkbtn")} and ${link("/products/otc", "over-the-counter products", "linkbtn")} can be ordered online.</p>
    </aside>
  </div>`;
}

/* ---------- Basket & checkout ---------- */
const lineKey = l => l.id + "|" + (l.u || "1");
const items = () => S.cart.filter(l => prod(l.id) && U(prod(l.id), l.u)).map(l => Object.assign({}, l, { p: prod(l.id), unit: U(prod(l.id), l.u), key: lineKey(l) }));
const hasRx = () => S.rxRequest || S.cart.some(l => prod(l.id) && prod(l.id).cls === "pom");
const quoteNow = () => PR.quote({ items: S.cart, state: S.form.state, city: S.form.city, speed: S.form.speed, rxRequest: S.rxRequest, promo: S.form.promo }, CFG, P);
const promosOn = () => Object.keys(CFG.promos || {}).length > 0;
function promoBox(q) {
  if (!promosOn()) return "";
  if (q.promo) return `<div class="promo-on small"><span>${icon("check", "ic sm")}<span><b>${esc(q.promo.code)}</b> · ${esc(q.promo.label)}</span></span><button class="linkbtn" type="button" data-promo-remove>Remove</button></div>`;
  return `<form class="promo" id="promoform" novalidate><label for="promo" class="sr">Promo code</label><input id="promo" name="promo" placeholder="Promo code" value="${esc(S.form.promo || "")}" autocapitalize="characters" autocomplete="off"><button class="btn btn-ghost btn-sm" type="submit">Apply</button></form>
    ${S.form.promo && q.promoError ? `<p class="small" style="color:var(--bad)" role="alert">${esc(q.promoError)}</p>` : ""}`;
}
const saleSaving = q => q.lines.reduce((t, l) => t + (l.was ? (l.was - l.price) * l.qty : 0), 0);
function summary(cta) {
  const q = quoteNow();
  return `<aside class="panel summary" aria-labelledby="sum-title"><h2 class="h3" id="sum-title">Order summary</h2>
    ${q.lines.map(l => `<div class="r small"><span>${l.qty} × ${esc(l.name)}</span><span class="num">${NGN(l.total)}</span></div>`).join("")}
    ${S.rxRequest ? `<div class="r small"><span>Prescription items</span><span class="muted">Priced by pharmacist</span></div>` : ""}
    <div class="r"><span>Subtotal</span><span class="num">${NGN(q.subtotal)}</span></div>
    ${saleSaving(q) ? `<div class="r small disc"><span>Sale savings <span class="muted small">(included)</span></span><span class="num">−${NGN(saleSaving(q))}</span></div>` : ""}
    ${q.discount ? `<div class="r ok disc"><span>Discount <span class="muted small">(${esc(q.promo.code)})</span></span><span class="num">−${NGN(q.discount)}</span></div>` : ""}
    <div class="r"><span>Delivery <span class="muted small">(${esc(q.speedLabel)})</span></span><span class="num">${q.deliveryFee === 0 && (q.lines.length || S.rxRequest) ? "Free" : NGN(q.deliveryFee)}</span></div>
    ${q.freeOver && !q.freeDelivery && q.subtotal < q.freeOver && q.speed !== "states" ? `<p class="small muted">Add ${NGN(q.freeOver - q.subtotal)} more for free delivery${esc(sameDayWhere)}.</p>` : ""}
    <div class="r total"><span>Total</span><span class="num">${NGN(q.total)}${S.rxRequest ? "+" : ""}</span></div>
    ${q.big ? `<div class="notice info small"><b>Next-day delivery</b><span>Orders above ${threshold} are delivered the next day.</span></div>` : ""}
    ${CFG.orders && has(CFG.orders.paused) ? `<div class="notice info small"><b>Online ordering is paused</b><span>${esc(CFG.orders.paused)}</span></div>` : ""}
    ${promoBox(q)}
    ${q.unavailable.length ? `<div class="notice bad small"><b>Out of stock</b><span>${esc(q.unavailable.join(", "))} can't be ordered right now. Please remove ${q.unavailable.length === 1 ? "it" : "them"} to continue.</span></div>` : ""}
    ${q.overLimit ? `<div class="notice bad small"><b>Too large to pay online</b><span>Orders above ${NGN(q.maxTotal)} are handled as trade orders. ${link("/wholesale", "Request a trade quote", "linkbtn")} and we'll confirm stock and delivery.</span></div>` : ""}
    ${q.age >= 18 ? `<div class="notice rx small"><b>Contains alcohol</b><span>Our rider will check photo ID on delivery. We can't hand alcohol to anyone under 18.</span></div>` : ""}
    ${hasRx() ? `<div class="notice rx small"><b>Pay after approval</b><span>Your order has prescription items, so nothing is charged until our pharmacist approves the prescription.</span></div>` : ""}
    ${cta || ""}</aside>`;
}
function vBasket() {
  const list = items();
  if (!list.length && !S.rxRequest) return `<div class="wrap page-head"><h1>Your basket</h1></div>
    <div class="wrap" style="padding-bottom:3rem"><div class="empty"><p><b>Your basket is empty.</b></p><p style="margin:.4rem 0 1rem">Browse products, or send a prescription and we'll prepare it for you.</p>
    <div style="display:flex;gap:.75rem;justify-content:center;flex-wrap:wrap">${link("/products", "Shop products", "btn btn-primary")}${link("/prescriptions", "Send a prescription", "btn btn-accent")}</div></div></div>`;
  return `<div class="wrap page-head"><h1>Your basket</h1></div>
  <div class="wrap two"><section class="panel" aria-label="Items in your basket">
    ${list.map(l => `<div class="line"><a class="thumb" href="/product/${l.p.id}" data-link tabindex="-1" aria-hidden="true">${media(l.p)}</a>
      <div style="min-width:0">${link("/product/" + l.p.id, esc(l.p.name), "linkbtn dark")}<div class="muted small">${l.unit.n > 1 ? `<b>${esc(l.unit.label)}</b> · ${l.unit.n} × ${esc(l.p.pack)} · ${NGN(l.unit.price)} each ${esc(l.unit.label.toLowerCase())}` : `${esc(l.p.pack)} · ${NGN(l.unit.price)} each`}</div><div style="margin-top:.35rem">${tag(l.p)}</div></div>
      ${l.p.out ? `<div class="right"><span class="tag bad">Out of stock</span>` : `<div class="right"><b class="num">${NGN(l.unit.price * l.q)}</b>${l.unit.was ? `<s class="was small num"><span class="sr">Was </span>${NGN(l.unit.was * l.q)}</s>` : ""}`}
        <div class="qty" role="group" aria-label="Quantity of ${esc(l.p.name)}"><button type="button" data-lineqty="${l.key}" data-d="-1" aria-label="Decrease">−</button><span class="num" aria-live="polite">${l.q}</span><button type="button" data-lineqty="${l.key}" data-d="1" aria-label="Increase">+</button></div>
        <button class="rm" type="button" data-remove="${l.key}" aria-label="Remove ${esc(l.p.name)}">Remove</button></div></div>`).join("")}
    ${S.rxRequest ? `<div class="line"><div class="thumb rxthumb" aria-hidden="true">℞</div><div><b>Prescription request</b><div class="muted small">Our pharmacist will add the medicines on your prescription and confirm the price.</div></div><div class="right"><button class="rm" type="button" data-rxreq-remove>Remove</button></div></div>` : ""}
  </section>${summary(`${quoteNow().overLimit ? link("/wholesale", "Request a trade quote", "btn btn-primary btn-lg full") : quoteNow().unavailable.length ? `<button class="btn btn-primary btn-lg full" type="button" disabled>Go to checkout</button>` : link("/checkout", "Go to checkout", "btn btn-primary btn-lg full")}${link("/products", "Continue shopping", "linkbtn center-self")}${basketWa()}`)}</div>`;
}
function basketWa() {
  const q = quoteNow();
  const href = waLink(`Hello Synako, I'd like to order:\n${q.lines.map(l => `• ${l.qty} × ${l.name}`).join("\n")}\nSubtotal: ${NGN(q.subtotal)}`);
  return href && q.lines.length ? `<a class="linkbtn center-self" href="${esc(href)}" target="_blank" rel="noopener">${icon("chat", "ic sm")} Prefer WhatsApp? Send us this basket</a>` : "";
}
function stepList() { const s = [{ n: 1, l: "Your details" }, { n: 2, l: "Delivery" }]; if (hasRx()) s.push({ n: 3, l: "Prescription" }); s.push({ n: 4, l: hasRx() ? "Review & submit" : "Review & pay" }); return s; }
function vCheckout() {
  if (!S.cart.length && !S.rxRequest) return vBasket();
  if (quoteNow().overLimit || quoteNow().unavailable.length) return vBasket();
  if (CFG.orders && has(CFG.orders.paused)) return `<div class="wrap page-head"><h1>Checkout</h1></div><div class="wrap" style="padding-bottom:3rem"><div class="notice info"><b>Online ordering is paused</b><span>${esc(CFG.orders.paused)} Your basket is saved. To order now, ${contactLine()}.</span></div></div>`;
  if (LIVE.checked && !ordersOn()) return `<div class="wrap page-head"><h1>Checkout</h1></div><div class="wrap" style="padding-bottom:3rem"><div class="notice info"><b>Online ordering opens soon</b><span>We're finishing our online checkout. To order now, ${contactLine()} during opening hours (${esc(H.label)}).</span></div></div>`;
  const steps = stepList();
  if (!steps.some(s => s.n === S.step)) S.step = 1;
  const F = S.form, v = k => esc(F[k] || ""), rx = hasRx();
  const q = quoteNow();
  let body = "";
  if (S.step === 1) body = `<form class="f" id="f1" novalidate><h2>Your details</h2>
    <div class="row2"><label for="fn">Full name<input id="fn" name="name" required value="${v("name")}" autocomplete="name"></label>
    <label for="phn">Phone number<span class="hint">We'll use it to confirm delivery and to find your order.</span><input id="phn" name="phone" type="tel" inputmode="tel" required minlength="10" placeholder="0803 000 0000" value="${v("phone")}" autocomplete="tel"></label></div>
    <div class="row2"><label for="em">Email<span class="hint">We send your receipt and order updates here.</span><input id="em" name="email" type="email" required value="${v("email")}" autocomplete="email" aria-describedby="em-fix"><span id="em-fix" class="em-fix" aria-live="polite"></span></label>
    <label for="dob">Date of birth<span class="hint">We supply medicines to adults 18 and over only.</span><input id="dob" name="dob" type="date" required value="${v("dob")}" autocomplete="bday"></label></div>
    <label class="check"><input type="checkbox" id="adult" name="adult" required ${F.adult ? "checked" : ""}><span>I confirm I am 18 or over and the medicines are for me or someone I care for.</span></label>
    <label class="check"><input type="checkbox" id="consent" name="consent" required ${F.consent ? "checked" : ""}><span>I agree to Synako processing my health information to supply my order, as set out in the ${link("/privacy", "privacy notice", "linkbtn")}.</span></label>
    <div class="actions">${link("/basket", "Back to basket", "btn btn-ghost")}<button class="btn btn-primary" type="submit">Continue to delivery</button></div></form>`;
  if (S.step === 2) body = `<form class="f" id="f2" novalidate><h2>Delivery</h2><p class="muted small">We deliver within Nigeria only.</p>
    <div class="row2"><label for="st">State<select id="st" name="state" required><option value="">Choose a state</option>${STATES.map(s => `<option ${F.state === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
    <label for="city">City / LGA<input id="city" name="city" required value="${v("city")}" autocomplete="address-level2"></label></div>
    <label for="addr">Street address<input id="addr" name="addr" required value="${v("addr")}" autocomplete="street-address"></label>
    <label for="lm">Nearest landmark<span class="hint">Helps our rider find you.</span><input id="lm" name="landmark" value="${v("landmark")}"></label>
    <label for="dnote">Note for our team (optional)<span class="hint">Sizes (for example, gloves size L), delivery instructions, or a preferred brand.</span><textarea id="dnote" name="note" rows="2" maxlength="300">${v("note")}</textarea></label>
    <fieldset class="pay" id="speeds"><legend>Delivery option</legend>
      ${q.options.map(o => `<label for="sp-${o.speed}" class="${o.available ? "" : "off"}"><input type="radio" id="sp-${o.speed}" name="speed" value="${o.speed}" ${q.speed === o.speed ? "checked" : ""} ${o.available ? "" : "disabled"}>
        <span><b>${esc(o.label)}</b> · ${o.range ? `${NGN(o.range[0])}–${NGN(o.range[1])}, by town` : NGN(o.fee)}${o.available ? "" : `<span class="why">${esc(o.reason)}</span>`}</span></label>`).join("")}
      ${q.big ? `<p class="small muted">Orders above ${threshold} are delivered the next day.</p>` : ""}
      ${!q.openNow ? `<p class="small muted">We're closed right now (open ${esc(H.label)}). You can still order; we'll start on it when we open.</p>` : ""}
    </fieldset>
    <div class="actions"><button class="btn btn-ghost" type="button" data-step="1">Back</button><button class="btn btn-primary" type="submit">${rx ? "Continue to prescription" : "Continue to payment"}</button></div></form>`;
  if (S.step === 3) body = `<form class="f" id="f3" novalidate><h2>Your prescription</h2>
    <div class="notice rx small"><b>What makes a prescription valid</b><span>Issued within the last 6 months by a licensed prescriber, showing their name, signature, registration number, phone number, and a clinic or hospital address in Nigeria.</span></div>
    <div class="drop"><label for="rxfile"><b>Upload a photo or scan</b></label><span class="muted small" id="rxhint">JPG, PNG or PDF. Make sure all four corners are visible. Photos are resized automatically.</span>
      <input id="rxfile" name="rxfile" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-describedby="rxhint" ${F.rxfile ? "" : "required"}>
      <span id="rxstatus" role="status">${F.rxfile ? `<span class="tag ok">Attached: ${esc(F.rxfile.name)}</span>` : ""}</span></div>
    <fieldset><legend>Prescriber details, as shown on the prescription</legend>
      <div class="row2"><label for="pn">Prescriber name<input id="pn" name="pname" required value="${v("pname")}"></label>
      <label for="preg">Registration number<span class="hint">For example, their MDCN number.</span><input id="preg" name="preg" required value="${v("preg")}"></label></div>
      <div class="row2"><label for="pph">Prescriber phone<input id="pph" name="pphone" type="tel" required value="${v("pphone")}"></label>
      <label for="pdate">Date issued<input id="pdate" name="pdate" type="date" required value="${v("pdate")}"></label></div>
      <label for="pclinic">Clinic or hospital address in Nigeria<input id="pclinic" name="pclinic" required value="${v("pclinic")}"></label></fieldset>
    <label for="allg">Allergies or other medicines you take<span class="hint">Optional, but it helps our pharmacist.</span><textarea id="allg" name="allergies" rows="2">${v("allergies")}</textarea></label>
    <p class="small muted">If your prescription includes a controlled medicine, we'll contact you to arrange collection of that item in store.</p>
    <div class="actions"><button class="btn btn-ghost" type="button" data-step="2">Back</button><button class="btn btn-primary" type="submit">Continue to review</button></div></form>`;
  if (S.step === 4) body = `<form class="f" id="f4" novalidate aria-busy="${S.busy}"><h2>Review and ${rx ? "submit" : "pay"}</h2>
    ${alertBox(S.error)}
    <div class="panel" style="padding:1rem"><dl class="kv"><dt>Name</dt><dd>${v("name")}</dd><dt>Phone</dt><dd>${v("phone")}</dd><dt>Deliver to</dt><dd>${v("addr")}, ${v("city")}, ${v("state")}</dd><dt>Delivery</dt><dd>${esc(q.speedLabel)}</dd>${has(F.note) ? `<dt>Note</dt><dd>${v("note")}</dd>` : ""}${rx ? `<dt>Prescription</dt><dd>${F.rxfile ? esc(F.rxfile.name) : "Attached"} · ${v("pname")}</dd>` : ""}</dl></div>
    <div class="paybox">${icon("card", "ic big")}<div><b>${rx ? "You'll pay after approval" : `Pay ${NGN(q.total)} securely with Paystack`}</b>
      <p class="small muted">Card (Verve, Mastercard, Visa), bank transfer or USSD. Synako never sees your card number.${rx ? ` Once our pharmacist approves your prescription, a <b>Pay now</b> button appears on your order page.` : ""}</p></div></div>
    <label class="check"><input type="checkbox" id="terms" name="terms" required ${F.terms ? "checked" : ""}><span>I agree to the ${link("/terms", "terms of sale", "linkbtn")}.</span></label>
    <div class="actions"><button class="btn btn-ghost" type="button" data-step="${rx ? 3 : 2}" ${S.busy ? "disabled" : ""}>Back</button>
      <button class="btn ${rx ? "btn-accent" : "btn-primary"}" type="submit" ${S.busy ? "disabled" : ""}>${S.busy ? (rx ? "Sending…" : "Opening payment…") : rx ? "Submit for pharmacist review" : `Place order and pay ${NGN(q.total)}`}</button></div>
    ${DEMO ? `<p class="small muted">Design preview: orders and payments here are simulated. Nothing is charged.</p>` : ""}</form>`;
  return `<div class="wrap page-head"><h1>Checkout</h1></div>
  <div class="wrap two"><div class="panel">
    <ol class="stepper" aria-label="Checkout steps">${steps.map(s => `<li><button type="button" data-step="${s.n}" ${s.n === S.step ? 'aria-current="step"' : ""} class="${s.n < S.step ? "done" : ""}" ${s.n > S.step ? "disabled" : ""}>${s.l}</button></li>`).join("")}</ol>
    ${body}</div>${summary()}</div>`;
}

function vRx() {
  return `<div class="wrap page-head"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}</nav>
    <h1>Send us your prescription</h1><p class="muted lead">Upload a valid prescription and our pharmacist will prepare it. You only pay once it's approved.</p></div>
  <div class="wrap two">
    <div style="display:grid;gap:1rem">
      <div class="panel" style="display:grid;gap:.75rem"><h2 class="h3">Option 1 · You know the medicine</h2><p class="muted small">Find it in the shop, add it to your basket, and upload the prescription at checkout.</p><div>${link("/products/prescription", "Browse prescription medicines", "btn btn-primary")}</div></div>
      <div class="panel" style="display:grid;gap:.75rem"><h2 class="h3">Option 2 · Just upload it</h2><p class="muted small">Send the prescription as it is. Our pharmacist reads it, adds the medicines, and confirms the price before you pay.</p><div><button class="btn btn-accent" type="button" data-rxreq>Upload a prescription</button></div></div>
      <div class="panel" style="display:grid;gap:.6rem"><h2 class="h3">Controlled medicines</h2><p class="muted small">These can't be sold online. If your prescription includes one, our pharmacist will arrange in-store collection. ${link("/controlled-medicines", "How it works", "linkbtn")}</p></div>
      <ol class="steps steps-compact">${stepsHTML()}</ol>
    </div>
    <aside class="panel" style="display:grid;gap:.7rem;align-content:start"><h2 class="h3">A valid prescription shows</h2>
      <ul class="small" style="margin:0;padding-left:1.1rem;display:grid;gap:.3rem"><li>The prescriber's full name and signature</li><li>Their registration number</li><li>Their phone number</li><li>A clinic or hospital address in Nigeria</li><li>A date within the last 6 months</li><li>The medicine, strength and directions</li></ul>
      <div class="notice info small"><span>We keep a record of every prescription and its review, as the regulations require.</span></div></aside>
  </div>`;
}

/* ---------- Tracking (refreshes itself while you watch) ---------- */
const STEPS_RX = ["Order placed", "Pharmacist review", "Payment", "Packed", "Out for delivery", "Delivered"];
const STEPS_OTC = ["Order placed", "Payment", "Packed", "Out for delivery", "Delivered"];
function stageOf(o) {
  const m = o.rx ? { pending_review: 1, info_needed: 1, rejected: 1, approved_awaiting_payment: 2, paid: 3, packed: 4, out_for_delivery: 5, delivered: 6, cancelled: 1 }
                 : { awaiting_payment: 1, paid: 2, packed: 3, out_for_delivery: 4, delivered: 5, cancelled: 1 };
  return m[o.status] != null ? m[o.status] : 1;
}
const statusTag = o => {
  const cls = { delivered: "done", paid: "ok", rejected: "bad", cancelled: "bad", info_needed: "warn", pending_review: "warn", awaiting_payment: "warn", approved_awaiting_payment: "warn" }[o.status] || "otc";
  return `<span class="tag ${cls}">${esc(o.statusLabel || o.status)}</span>`;
};
const phoneFor = id => (S.mine.find(m => m.id === id) || {}).phone || "";
async function loadTrack(phone) {
  const id = S.trackId; if (!id) return;
  phone = phone || phoneFor(id);
  if (!phone) { S.track = null; S.trackErr = ""; render(); return; }
  try {
    const { order } = await api.getOrder(id, phone);
    if (S.trackId !== id) return;
    S.track = order; S.trackErr = "";
    if (!S.mine.some(m => m.id === id)) { S.mine.unshift({ id, phone, at: order.createdAt }); saveMine(); }
  } catch (e) { S.track = null; S.trackErr = e.message; }
  if (S.view === "track") render();
}
/* Prescription upload for an order keyed in from WhatsApp or phone: the photo comes here, never into a chat */
function rxUploadForm(o) {
  const u = S.rxUp || {}, v = k => esc(u[k] || "");
  return `<form class="f notice rx rxup" id="rxupform" novalidate aria-busy="${!!u.busy}"><b>Please upload your prescription</b>
    <span>Our pharmacist checks it before you pay. Please don't send it in WhatsApp: it's safer here.</span>
    <div class="drop"><label for="rxu-file"><b>Photo or scan of the prescription</b></label><span class="muted small" id="rxu-hint">JPG, PNG or PDF, with all four corners visible.</span>
      <input id="rxu-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-describedby="rxu-hint" ${u.file ? "" : "required"}>
      <span role="status">${u.file ? `<span class="tag ok">Attached: ${esc(u.file.name)}</span>` : ""}</span></div>
    <div class="row2"><label for="rxu-pn">Prescriber name<input id="rxu-pn" name="pname" required value="${v("pname")}"></label><label for="rxu-reg">Registration number<input id="rxu-reg" name="preg" required value="${v("preg")}"></label></div>
    <div class="row2"><label for="rxu-ph">Prescriber phone<input id="rxu-ph" name="pphone" type="tel" required value="${v("pphone")}"></label><label for="rxu-date">Date issued<input id="rxu-date" name="pdate" type="date" required value="${v("pdate")}"></label></div>
    <label for="rxu-clinic">Clinic or hospital address in Nigeria<input id="rxu-clinic" name="pclinic" required value="${v("pclinic")}"></label>
    <label for="rxu-allg">Allergies or other medicines you take<span class="hint">Optional.</span><textarea id="rxu-allg" name="allergies" rows="2">${v("allergies")}</textarea></label>
    ${u.err ? alertBox(u.err) : ""}
    <div><button class="btn btn-primary" type="submit" ${u.busy ? "disabled" : ""}>${u.busy ? "Uploading…" : "Send to the pharmacist"}</button></div></form>`;
}
async function rxUploadSubmit(f) {
  const u = S.rxUp || (S.rxUp = {});
  ["pname", "preg", "pphone", "pdate", "pclinic", "allergies"].forEach(k => { if (f[k]) u[k] = f[k].value; });
  if (u.file) f.querySelector("#rxu-file").required = false;
  if (!f.reportValidity()) return;
  const m = (Date.now() - new Date(u.pdate)) / (30.44 * 864e5);
  if (m > 6 || m < 0) { u.err = "Prescriptions are valid for 6 months from the date issued. Please upload a current one."; return render(); }
  if (!u.file) { u.err = "Please attach a photo or scan of the prescription."; return render(); }
  u.busy = true; u.err = ""; render();
  try {
    const r = await api.rxUpload(S.trackId, phoneFor(S.trackId), { pname: u.pname, preg: u.preg, pphone: u.pphone, pclinic: u.pclinic, pdate: u.pdate, allergies: u.allergies, file: u.file });
    S.track = r.order; S.rxUp = null; toast("Thank you. Your prescription is with our pharmacist.");
  } catch (e) { u.err = e.message; u.busy = false; }
  render();
}
document.addEventListener("input", e => { const t = e.target; if (t.name && t.closest && t.closest("#rxupform")) (S.rxUp || (S.rxUp = {}))[t.name] = t.value; });
document.addEventListener("change", async e => {
  if (e.target.id !== "rxu-file") return;
  const file = e.target.files && e.target.files[0], u = S.rxUp || (S.rxUp = {}); if (!file) return;
  const f = $("#rxupform"); if (f) ["pname", "preg", "pphone", "pdate", "pclinic", "allergies"].forEach(k => { if (f[k]) u[k] = f[k].value; });
  try { u.file = await prepFile(file); u.err = ""; } catch (er) { u.file = null; u.err = er.message; }
  render();
});
function vTrack() {
  const o = S.track && S.track.id === S.trackId ? S.track : null;
  const needPhone = S.trackId && !phoneFor(S.trackId) && !o;
  const final = o && ["delivered", "rejected", "cancelled"].includes(o.status);
  const st = o ? (o.rx ? STEPS_RX : STEPS_OTC) : [];
  const stage = o ? stageOf(o) : 0;
  const bad = o && ["rejected", "cancelled"].includes(o.status);
  return `<div class="wrap page-head"><h1>Track your order</h1><p class="muted lead">Your order page updates by itself, so you can leave it open.</p></div>
  <div class="wrap two track">
    <div style="display:grid;gap:1rem;align-content:start">
      <form class="f panel" id="trackform" novalidate><h2 class="h3">Find an order</h2>
        <label for="tid">Order number<input id="tid" name="tid" placeholder="SYN-XXXXXX" class="mono" required value="${esc(S.trackId || "")}" autocapitalize="characters"></label>
        <label for="tph">Last 4 digits of your phone number<input id="tph" name="tph" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off" value="${needPhone ? "" : esc(phoneFor(S.trackId).slice(-4))}"></label>
        <button class="btn btn-primary" type="submit">Find order</button></form>
      ${S.mine.length ? `<nav class="order-list" aria-label="Your recent orders"><h2 class="h3">Your recent orders</h2>${S.mine.map(m => `<a class="order-pick" href="/track/${m.id}" data-link aria-current="${m.id === S.trackId ? "page" : "false"}"><b class="mono">${m.id}</b><span class="small muted">${m.at ? stamp(m.at) : ""}</span></a>`).join("")}</nav>` : ""}
    </div>
    <section class="panel" style="display:grid;gap:1.25rem;align-content:start" aria-live="polite" aria-busy="${S.trackId && !o && !S.trackErr && !needPhone}">
      ${!S.trackId ? `<div class="empty-state">${icon("truck", "ic big")}<p><b>Enter your order number</b></p><p class="muted small">You'll find it on the page you saw after ordering, and in your Paystack receipt.</p></div>`
      : S.trackErr ? alertBox(S.trackErr)
      : needPhone ? `<div class="empty-state"><p><b>Order ${esc(S.trackId)}</b></p><p class="muted small">Enter the last 4 digits of the phone number you used to see this order.</p></div>`
      : !o ? `<p class="muted">Loading your order…</p>`
      : `<div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center"><div><div class="muted small">Order</div><h2 class="mono" style="font-size:1.4rem">${esc(o.id)}</h2><div class="muted small">Placed ${stamp(o.createdAt)}</div></div>${statusTag(o)}</div>
        ${isPaid(o) ? receiptBox(o) : ""}
        ${o.status === "rejected" ? `<div class="notice rx"><b>We couldn't approve this prescription</b><span>${esc(o.note || "Our pharmacist will contact you to explain.")} You have not been charged.</span></div>` : ""}
        ${o.needsRx ? rxUploadForm(o) : o.status === "info_needed" ? `<div class="notice rx"><b>Our pharmacist needs more information</b><span>${esc(o.note || "We'll call you shortly.")}</span></div>` : ""}
        ${o.status === "pending_review" ? `<div class="notice info"><b>Your prescription is with our pharmacist</b><span>Usually within an hour during opening hours (${esc(H.label)}). This page updates when it's approved.</span></div>` : ""}
        ${o.canPay ? `<div class="paybox go">${icon("card", "ic big")}<div><b>${o.status === "approved_awaiting_payment" ? "Approved! " : ""}Pay ${NGN(o.total)} to confirm your order</b><p class="small muted">Card, bank transfer or USSD through Paystack.</p></div><button class="btn btn-primary btn-lg" type="button" data-pay="${esc(o.id)}" ${S.busy ? "disabled" : ""}>${S.busy ? "Opening payment…" : "Pay now"}</button></div>` : ""}
        ${o.deliveryCode ? `<div class="notice info code-box"><b>Your delivery code: <span class="mono code">${esc(o.deliveryCode)}</span></b><span>Give this code to the rider when your order arrives${o.rider ? `. ${esc(o.rider)} is bringing it now` : ""}. Please don't share it before then.</span></div>` : ""}
        ${o.rxRequest && !o.priced ? `<p class="small muted">Our pharmacist will add your prescription items and their price when they approve it.</p>` : ""}
        <ol class="timeline">${st.map((s, i) => { const c = i < stage ? "done" : (i === stage && !bad && !final ? "now" : "next"); return `<li class="${c}"><span class="dot ${c}" aria-hidden="true">${i < stage ? icon("check", "ic sm") : i + 1}</span><div><b>${s}</b>${c === "now" ? `<div class="small muted">In progress</div>` : ""}<span class="sr">${c === "done" ? " (done)" : c === "now" ? " (current step)" : ""}</span></div></li>`; }).join("")}</ol>
        <details class="facts"><summary>Order details</summary>
          <div class="small" style="display:grid;gap:.35rem;margin-top:.6rem">${o.items.map(i => `<div class="r"><span>${i.qty} × ${esc(i.name)}</span><span class="num">${NGN(i.total)}</span></div>`).join("")}
          ${o.discount ? `<div class="r disc"><span>Discount${o.promo ? ` (${esc(o.promo.code)})` : ""}</span><span class="num">−${NGN(o.discount)}</span></div>` : ""}
          <div class="r"><span>Delivery · ${esc(o.delivery.label)}</span><span class="num">${o.deliveryFee ? NGN(o.deliveryFee) : "Free"}</span></div><div class="r"><b>Total</b><b class="num">${NGN(o.total)}${o.priced ? "" : "+"}</b></div></div></details>
        <div class="order-actions">${isPaid(o) ? "" : `<button class="btn ${o.canPay ? "btn-secondary" : "btn-primary"}" type="button" data-receipt>${icon("download", "ic sm")} Download order summary (PDF)</button>`}${o.items.some(i => prod(i.id)) ? `<button class="btn btn-secondary" type="button" data-reorder>${icon("box", "ic sm")} Order these items again</button>` : ""}</div>
        <div><h3 style="margin-bottom:.5rem">Order record</h3><div class="audit">${o.history.slice().reverse().map(l => `<div><span>${stamp(l.t)}</span><b style="font-weight:500">${esc(l.m)}</b></div>`).join("")}</div></div>
        ${o.status === "delivered" ? `<div class="notice info jask-track"><b>How did we do?</b><span>Tell us about your order in a minute. With your permission we may share it on the Synako Journal.</span><button class="btn btn-secondary btn-sm" type="button" data-shareexp="${esc(o.id)}">${icon("chat", "ic sm")} Share your experience</button></div>` : ""}
        ${final ? "" : `<p class="small muted">Questions? ${contactLine()}.${waLink("x") ? ` Or <a href="${esc(waLink(`Hello Synako, I have a question about my order ${o.id}.`))}" target="_blank" rel="noopener">chat with us on WhatsApp</a> about order ${esc(o.id)}.` : ""}</p>`}`}
    </section>
  </div>`;
}

/* ---------- Journal (/journal): a note from the pharmacy every day, the week in review, orders, customer stories, health tips ---------- */
const J = window.SYNAKO_JOURNAL;
const jToday = () => J.lagosDay(Date.now(), CFG.site.timezone);
const jDate = (d, opts) => new Date(d + "T12:00:00Z").toLocaleDateString(CFG.site.locale, Object.assign({ day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }, opts || {}));
const jKind = p => (J.KINDS[p.kind] || J.KINDS.diary);
/* Published posts: from the server once loaded, the starter posts until then */
const jPosts = () => S.journal.posts || J.merge([]).filter(p => J.isLive(p, jToday()));
async function loadJournal() {
  if (S.journal.loading) return;
  S.journal.loading = true;
  try { S.journal.posts = (await api.journal()).posts; S.journal.err = ""; }
  catch (e) { S.journal.err = e.message; }
  S.journal.loading = false;
  const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest("#expform");
  if (S.mode === "shop" && ["journal", "home"].includes(S.view) && !typing) render();
}
/* Post text: blank line between paragraphs, "## " subheading, "- " list, **bold**, [words](/path or https://…) */
const jInline = t => esc(t).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
  .replace(/\[([^\]]+)\]\(((?:\/(?!\/)|https:\/\/)[^\s)]*)\)/g, (m, label, href) => href.startsWith("/") ? `<a href="${href}" data-link>${label}</a>` : `<a href="${href}" target="_blank" rel="noopener">${label}</a>`);
function jBody(text) {
  return String(text || "").split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(b => {
    const lines = b.split("\n");
    const head = lines[0].startsWith("## ") ? `<h2>${jInline(lines.shift().slice(3))}</h2>` : "";
    if (!lines.length) return head;
    return head + (lines.every(l => /^\s*-\s+/.test(l)) ? `<ul>${lines.map(l => `<li>${jInline(l.replace(/^\s*-\s+/, ""))}</li>`).join("")}</ul>` : `<p>${lines.map(jInline).join("<br>")}</p>`);
  }).join("");
}
function jExcerpt(p, n) {
  const t = String(p.body || "").split(/\n\s*\n/).map(b => b.trim()).find(b => b && !b.startsWith("## ") && !b.startsWith("- ")) || "";
  const s = t.replace(/\*\*|\[|\]\([^)]*\)/g, "").replace(/\s+/g, " ").trim(), max = n || 170;
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, "") + "…" : s;
}
const jMeta = p => `<p class="jmeta"><span class="tag jk jk-${esc(p.kind)}">${esc(jKind(p).short)}</span><time datetime="${esc(p.date)}">${jDate(p.date)}</time></p>`;
const jPic = (p, cls) => `<img class="${cls}" src="${esc(J.imageFor(p))}" alt="" width="1024" height="576" loading="lazy" decoding="async">`;
const jCard = (p, h) => `<article class="jcard">${jPic(p, "jimg")}${jMeta(p)}<${h || "h2"} class="h3">${link("/journal/" + p.id, esc(p.title))}</${h || "h2"}><p class="small muted">${esc(jExcerpt(p))}</p></article>`;
function journalTeaser() {
  const list = jPosts().slice(0, 3);
  if (!list.length) return "";
  return `<section class="section tight" aria-labelledby="journal-title"><div class="wrap">
    ${sectionHead("journal-title", "Synako Journal", "News from the pharmacy", "", link("/journal", "All posts <span aria-hidden=\"true\">→</span>", "more"))}
    <div class="jlist three">${list.map(p => jCard(p, "h3")).join("")}</div>
  </div></section>`;
}
const RATINGS = [[5, "Excellent"], [4, "Good"], [3, "Okay"], [2, "Poor"], [1, "Very poor"]];
function shareForm() {
  return `<form class="f panel jshare" id="expform" novalidate><div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <h2 class="h3" id="share" tabindex="-1">${icon("chat", "ic")} Share your experience</h2>
    <p class="small muted">Ordered from us, or visited the pharmacy? Tell us how it went. We read every one.</p>
    <fieldset class="jrate"><legend>How did we do?</legend>${RATINGS.map(([n, l]) => `<label><input type="radio" name="rating" value="${n}" required><span><b aria-hidden="true">${"★".repeat(n)}</b> ${l}</span></label>`).join("")}</fieldset>
    <div class="row2"><label for="exname">First name<input id="exname" name="name" required maxlength="60" autocomplete="given-name"></label><label for="extown"><span>Town <span class="hint opt">(optional)</span></span><input id="extown" name="town" maxlength="60" autocomplete="address-level2"></label></div>
    <label for="exmsg">Your experience<textarea id="exmsg" name="message" rows="4" required minlength="10" maxlength="2000" placeholder="How quickly did it arrive? Did our pharmacist help?"></textarea></label>
    <label for="exorder"><span>Order number <span class="hint opt">(optional)</span></span><input id="exorder" name="order" class="mono" maxlength="20" placeholder="SYN-XXXXXX" value="${esc(S.journal.order || "")}" autocapitalize="characters"><span class="hint">So we can look into anything that went wrong.</span></label>
    <label class="check"><input type="checkbox" name="publish"><span>You may share this on the journal with my first name and town. <span class="muted">We never publish phone numbers, addresses or what you ordered.</span></span></label>
    <button class="btn btn-primary" type="submit">Send</button></form>`;
}
function vJournal() {
  const all = jPosts();
  if (S.post) return vPost(all);
  const k = S.journal.kind || "all", list = all.filter(p => k === "all" || p.kind === k);
  const kinds = [["all", "All posts"]].concat(Object.keys(J.KINDS).filter(id => all.some(p => p.kind === id)).map(id => [id, J.KINDS[id].name]));
  return `<div class="wrap page-head"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}</nav><p class="eyebrow">Synako Journal</p><h1>News from the pharmacy</h1>
    <p class="muted lead">A note from the counter every day, the week's orders and deliveries in review, customer stories and health tips from our pharmacists.</p></div>
  <div class="wrap two journal">
    <section aria-labelledby="jlist-h"><h2 id="jlist-h" class="sr">Posts</h2>
      <div class="jfilter" role="group" aria-label="Show">${kinds.map(([id, l]) => `<button type="button" class="jchip" data-jkind="${id}" aria-pressed="${k === id}">${esc(l)}</button>`).join("")}</div>
      <div class="jlist">${list.length ? list.map(p => jCard(p)).join("") : `<p class="muted">No posts here yet.</p>`}</div>
    </section>
    <aside class="jside">${shareForm()}
      <div class="panel jask">${icon("chat", "ic")}<div><b>Questions about your health?</b><p class="small muted">Quick questions to a pharmacist are free.</p>${link("/contact", "Talk to a pharmacist <span aria-hidden=\"true\">→</span>", "more")}</div></div>
    </aside>
  </div>`;
}
function vPost(all) {
  const p = all.find(x => x.id === S.post);
  if (!p) return S.journal.posts || S.journal.err ? vNotFound() : `<div class="wrap page-head"><p class="muted">Loading…</p></div>`;
  const more = all.filter(x => x.id !== p.id).slice(0, 3);
  return `<div class="wrap page-head jhead"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}<span aria-hidden="true">/</span>${link("/journal", "Journal")}</nav>
    ${jMeta(p)}<h1>${esc(p.title)}</h1><p class="muted small">By ${esc(p.author || B.name)}</p></div>
  <div class="wrap jpost"><figure class="jhero">${jPic(p, "")}</figure>
    <article class="prose jbody">${jBody(p.body)}</article>
    <div class="jpost-foot"><button class="btn btn-ghost btn-sm" type="button" data-jshare>${icon("share", "ic sm")} Share this post</button>${link("/journal", "← All posts", "linkbtn")}</div>
    ${more.length ? `<section class="jmore" aria-labelledby="jmore-h"><h2 id="jmore-h" class="h3">More from the journal</h2><div class="jlist three">${more.map(x => jCard(x, "h3")).join("")}</div></section>` : ""}
  </div>`;
}
async function shareJournal() {
  const p = jPosts().find(x => x.id === S.post); if (!p) return;
  const url = `${SITE_URL}/journal/${p.id}`;
  try { if (navigator.share) { await navigator.share({ title: p.title, text: `${p.title} · ${B.name}`, url }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url); toast("Link copied. Paste it anywhere to share."); } catch (e) { toast(url); }
}

/* Paid orders: the payment on record, with the receipt to download or have emailed */
function receiptBox(o) {
  const p = o.payment || {}, how = { card: "Card", bank: "Bank", bank_transfer: "Bank transfer", ussd: "USSD", test: "Test payment", mobile_money: "Mobile money" }[p.channel] || (p.channel ? p.channel.replace(/_/g, " ") : "Paystack");
  return `<div class="receipt-box">${icon("check", "ic")}<div class="receipt-copy"><b>Payment received · ${NGN(o.total)}</b>
      <span class="small muted">${p.paidAt ? stamp(p.paidAt) + " · " : ""}${esc(how)}${p.reference ? ` · Ref <span class="mono">${esc(p.reference)}</span>` : ""}</span></div>
    <div class="receipt-btns"><button class="btn btn-primary" type="button" data-receipt>${icon("download", "ic sm")} Download receipt (PDF)</button><button class="btn btn-secondary" type="button" data-emailreceipt ${S.busy ? "disabled" : ""}>${icon("chat", "ic sm")} Email it to me</button></div></div>`;
}
async function emailReceipt(btn) {
  const o = S.track; if (!o) return;
  btn.disabled = true;
  try { const r = await api.emailReceipt(o.id, phoneFor(o.id) || ""); toast(`Receipt sent to ${r.to}. Check your inbox (and spam) in a minute.`); }
  catch (e) { toast(e.message); }
  btn.disabled = false;
}

/* ---------- Content pages ---------- */
const DRAFT = `<div class="notice info small"><b>Draft</b><span>This page should be reviewed by Synako's lawyer and data protection adviser.</span></div>`;
const CONTENT = {
  about: () => ({ title: "About Synako", lead: "A registered Nigerian pharmacy, online.", body: `
    <div class="about-hero">
      <div class="prose"><h2>Our story</h2>
        <p>Synako Pharmacy exists to make genuine medicines and good pharmaceutical advice easy to reach for every Nigerian family. You can order from us online and get the same care you'd get at our counter${addressLine ? ` in ${esc([B.city, B.state].filter(has).join(", "))}` : ""}.</p>
        <p>Every order, online or in store, is supervised by our superintendent pharmacist${has(L.superintendentName) ? `, ${esc(L.superintendentName)}` : ""}. We stock only NAFDAC-registered products from approved suppliers, and we record the batch and expiry date of every item we send.</p></div>
      <figure class="about-photo"><div class="fallback">${personSVG("female")}</div>${photo(IMG.pharmacistFemale, "object-position:42% 30%", "A Synako pharmacist")}</figure>
    </div>
    <div class="values">
      <div>${icon("shield", "ic big")}<h3>Safe</h3><p>Pharmacist checks on every prescription, and controlled medicines supplied in person only.</p></div>
      <div>${icon("badge", "ic big")}<h3>Genuine</h3><p>NAFDAC-registered stock from approved manufacturers and distributors.</p></div>
      <div>${icon("chat", "ic big")}<h3>Personal</h3><p>Real pharmacists you can reach in under ${C.freeMinutes} minutes for free advice.</p></div>
      <div>${icon("truck", "ic big")}<h3>Fast</h3><p>Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)}, or same day${esc(sameDayWhere)} for orders before ${cutoff}.</p></div>
    </div>` }),
  contact: () => ({ title: "Talk to a pharmacist", lead: `Quick questions are free, and you'll reach a pharmacist in under ${C.freeMinutes} minutes during opening hours.`, body: `
    <div class="two flat">
      <div style="display:grid;gap:1.25rem">
        <form class="f panel" id="contactform" novalidate><div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div><h2>${icon("chat", "ic")} Quick question (free)</h2>
          <p class="small muted">For advice that takes under ${C.freeMinutes} minutes: a medicine, a side effect, or your order.</p>
          <div class="row2"><label for="cn">Your name<input id="cn" name="name" required autocomplete="name"></label><label for="cp">Phone number<input id="cp" name="phone" type="tel" required minlength="10" autocomplete="tel"></label></div>
          <label for="ctopic">What's it about?<select id="ctopic" name="topic"><option>Advice about a medicine</option><option>My order</option><option>A prescription</option><option>Controlled medicine collection</option><option>Something else</option></select></label>
          <label for="cmsg">Message<textarea id="cmsg" name="message" rows="4" required></textarea></label>
          <div><button class="btn btn-primary" type="submit">Send message</button></div></form>
        <form class="f panel" id="apptform" novalidate><div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div><h2>${icon("cal", "ic")} Book a consultation</h2>
          <p class="small muted">Anything longer than ${C.freeMinutes} minutes, such as a medicines review or advice on a long-term condition, is by appointment. ${C.fee ? `A consultation costs ${NGN(C.fee)}.` : "A consultation fee applies; we'll confirm it when we call to confirm your appointment."}</p>
          <div class="row2"><label for="an">Your name<input id="an" name="name" required autocomplete="name"></label><label for="ap">Phone number<input id="ap" name="phone" type="tel" required minlength="10" autocomplete="tel"></label></div>
          <div class="row2"><label for="ad">Date<input id="ad" name="date" type="date" required min="${new Date().toISOString().slice(0, 10)}"></label>
            <label for="at">Time<select id="at" name="time" required><option value="">Choose a time</option>${slots().map(t => `<option value="${t}">${PR.fmt12(t)}</option>`).join("")}</select></label></div>
          <label for="areason">What would you like to discuss?<textarea id="areason" name="message" rows="3"></textarea></label>
          <div><button class="btn btn-primary" type="submit">Request appointment</button></div></form>
        <p class="small muted">In an emergency, go to your nearest hospital or call 112. Don't wait for a reply.</p>
      </div>
      <aside class="panel" style="display:grid;gap:.9rem;align-content:start">
        <h2 class="h3">Synako Pharmacy</h2>
        <dl class="kv">${addressLine ? `<dt>Address</dt><dd>${esc(addressLine)}</dd>` : ""}${has(B.phone) ? `<dt>Phone</dt><dd>${phonesText()}</dd>` : ""}${has(B.whatsapp) ? `<dt>WhatsApp</dt><dd><a href="${esc(waLink("Hello Synako, I'd like to order."))}" target="_blank" rel="noopener">${esc(B.whatsapp)}</a></dd>` : ""}${has(B.email) ? `<dt>Email</dt><dd>${esc(B.email)}</dd>` : ""}</dl>
        ${communityLink() ? `<p class="small"><a class="linkbtn wa-comm" href="${esc(communityLink())}" target="_blank" rel="noopener">${icon("chat", "ic sm")} Join our WhatsApp community</a><span class="muted"> for health days, new stock and opening times. To order or send a prescription, message us directly, not in the community.</span></p>` : ""}
        <h2 class="h3">Opening hours</h2>
        <dl class="kv">${hoursRows()}</dl>
        <p class="small muted">You can order online at any time. Orders placed while we're closed are handled when we open.</p>
      </aside>
    </div>` }),
  faq: () => ({ title: "Frequently asked questions", lead: "Quick answers about ordering, prescriptions and delivery.", body: `<div class="faq">${FAQ.map(([q, a], i) => `<details ${i === 0 ? "open" : ""}><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}
    <details><summary>How fast is delivery?</summary><p>Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)} during opening hours (${esc(H.label)}), or same-day delivery${esc(sameDayWhere)} for orders placed before ${cutoff}.${bigNote}</p></details>
    <details><summary>Is pharmacist advice free?</summary><p>Yes, for quick questions: you'll reach a pharmacist in under ${C.freeMinutes} minutes. Longer consultations are by appointment and a fee applies.</p></details>
    <details><summary>How do I pay?</summary><p>Securely through Paystack, by card (Verve, Mastercard, Visa), bank transfer or USSD. For prescription orders you pay after our pharmacist approves the prescription.</p></details></div>
    <p style="margin-top:1.5rem">Can't find your answer? ${link("/contact", "Talk to a pharmacist", "linkbtn")}.</p>` }),
  delivery: () => ({ title: "Delivery", lead: "We deliver within Nigeria only.", body: `
    <div class="table-wrap" tabindex="0" role="region" aria-label="Delivery options and fees"><table class="tbl"><caption class="sr">Delivery options and fees</caption><thead><tr><th scope="col">Option</th><th scope="col">When</th><th scope="col">Fee</th></tr></thead><tbody>
      <tr><td>Home delivery in ${D.expressMinutes} minutes</td><td>During opening hours (${esc(H.label)})${has(D.expressArea) ? `, ${esc(D.expressArea)}` : ""}</td><td class="num">${NGN(D.fees.express)}</td></tr>
      <tr><td>Same day</td><td>Orders placed before ${cutoff}, Monday to Saturday</td><td class="num">${NGN(D.fees.sameDay)}</td></tr>
      <tr><td>Next day</td><td>All other orders${bigLimit ? `, and every order above ${threshold}` : ""}${(D.nextDayZones || []).map(z => `<br><span class="small muted">${esc(z.name)} (${esc(z.towns.slice(0, 4).join(", "))}${z.towns.length > 4 ? "…" : ""}): ${NGN(z.fee)}</span>`).join("")}${(D.nextDayZones || []).length ? `<br><span class="small muted">Elsewhere in ${esc((D.localStates || []).join(", ") || "our area")}: ${NGN(D.fees.nextDay)}</span>` : ""}</td><td class="num">${(D.nextDayZones || []).length ? `${NGN(Math.min(...D.nextDayZones.map(z => z.fee)))}–${NGN(D.fees.nextDay)}` : NGN(D.fees.nextDay)}</td></tr>
      <tr><td>Other states</td><td>2–4 working days</td><td class="num">${NGN(D.fees.otherStates)}</td></tr>
    </tbody></table></div>
    <div class="panel prose"><h2>How we deliver medicines</h2><ul class="olist">
      <li>Every order is packed and sealed by our pharmacy team and checked by a pharmacist.</li>
      ${bigLimit ? `<li>Orders above ${threshold} are always delivered the next day, so we can prepare and insure them properly.</li>` : ""}
      <li>Medicines that need cool storage travel in insulated packaging and are sent only to areas we can reach in time.</li>
      <li>Our rider may ask for your order number and, for prescription items, to see ID.</li>
      <li>We can't deliver outside Nigeria: the regulations don't allow cross-border online sales of medicines.</li></ul></div>` }),
  returns: () => ({ title: "Returns and refunds", lead: "", body: `${DRAFT}<div class="panel prose">
    <h2>Medicines</h2><p>For your safety, we can't take back medicines once they've left the pharmacy, because we can't be sure they were stored correctly. If a medicine arrives damaged, faulty, past its expiry date, or isn't what you ordered, contact us within 48 hours and we'll replace it or refund you.</p>
    <h2>Devices and personal care</h2><p>Unopened devices and personal care items can be returned within 7 days for a refund. Faulty devices are covered by the manufacturer's warranty; we'll help you claim.</p>
    <h2>Prescriptions we can't approve</h2><p>If our pharmacist can't approve your prescription, you're never charged, because payment is only taken after approval.</p>
    <h2>How refunds are paid</h2><p>Refunds go back to the card or account you paid with through Paystack, usually within 5–10 working days.</p></div>` }),
  privacy: () => ({ title: "Privacy notice", lead: "How we handle your personal and health information.", body: `${DRAFT}<div class="panel prose">
    <h2>Who we are</h2><p>${esc(has(B.companyName) ? B.companyName : "Synako Pharmacy")}${has(B.rcNumber) ? ` (RC ${esc(B.rcNumber)})` : ""}${addressLine ? `, ${esc(addressLine)}` : ""}, is the data controller for information you give us.${has(B.email) ? ` Contact us about privacy at ${esc(B.email)}.` : ""}</p>
    <h2>What we collect</h2><p>Your name, contact details, date of birth, delivery address, order history, payment confirmations from Paystack (not your card number), prescriptions and the details on them, and anything you tell our pharmacists about your health.</p>
    <h2>Why we use it</h2><p>To supply your medicines safely and lawfully, check prescriptions, confirm your age, deliver your order, keep the records pharmacy law requires, and answer your questions. We rely on your consent and on our legal obligations under the Nigeria Data Protection Act 2023 and pharmacy regulations.</p>
    <h2>Who we share it with</h2><p>Only those who need it to complete your order: our delivery riders (name, address, phone), Paystack for payment, our email provider (Resend) to send order updates, and the Pharmacy Council of Nigeria's National Electronic Pharmacy Platform, as the regulations require. We never sell your data.</p>
    <h2>How long we keep it</h2><p>Prescription and dispensing records are kept for as long as pharmacy law requires. Other information is kept only as long as needed.</p>
    <h2>Your rights</h2><p>You can ask to see, correct or delete your information, withdraw consent, or complain to the Nigeria Data Protection Commission.</p>
    <h2>Security</h2><p>Information is encrypted in transit, and prescriptions can only be opened by our pharmacists after signing in.</p></div>` }),
  terms: () => ({ title: "Terms of sale", lead: "", body: `${DRAFT}<div class="panel prose">
    <h2>About these terms</h2><p>These terms apply when you order from Synako Pharmacy online. By placing an order you agree to them.</p>
    <h2>Who can order</h2><p>You must be 18 or over and have a delivery address in Nigeria.</p>
    <h2>Prescriptions and professional checks</h2><p>Prescription-only medicines are supplied only against a valid prescription checked by our pharmacist. Our pharmacists may decline to supply any medicine, or limit quantities, if they believe it isn't safe or appropriate. Controlled medicines are not sold online.</p>
    <h2>Prices and payment</h2><p>Prices are in Naira. Payment is taken through Paystack. For orders with prescription items, payment is taken only after approval.</p>
    <h2>Delivery</h2><p>Home delivery in ${D.expressMinutes} minutes${esc(expressWhere)} applies during opening hours.${bigNote} See the Delivery page for options and fees.</p>
    <h2>Consultations</h2><p>Quick pharmacist advice of up to ${C.freeMinutes} minutes is free. Longer consultations are by appointment and charged separately.</p>
    <h2>Cancellations and returns</h2><p>You can cancel before your order is packed. See Returns and refunds.</p></div>` }),
  licences: () => ({ title: "Our licences", lead: "Check that you're buying from a registered pharmacy.", body: `
    <div class="licence panel">${has(L.ropseImage) ? `<a href="${esc(L.ropseLink || "#")}" ${has(L.ropseLink) ? 'rel="noopener" target="_blank"' : ""}><img class="ropse-img" src="${esc(L.ropseImage)}" alt="PCN Registered Online Pharmacy Sites Emblem" width="120" height="120"></a>` : ""}
      <dl class="kv"><dt>Pharmacy</dt><dd>Synako Pharmacy</dd>${has(B.companyName) ? `<dt>Company</dt><dd>${esc(B.companyName)}${has(B.rcNumber) ? `, RC ${esc(B.rcNumber)}` : ""}</dd>` : ""}
      ${has(L.pcnPremises) ? `<dt>PCN premises certificate</dt><dd>${esc(L.pcnPremises)}</dd>` : ""}${has(L.pcnEPharmacy) ? `<dt>PCN e-pharmacy licence</dt><dd>${esc(L.pcnEPharmacy)} (renewed annually)</dd>` : ""}
      ${has(L.superintendentName) ? `<dt>Superintendent pharmacist</dt><dd>${esc(L.superintendentName)}${has(L.superintendentPcnReg) ? `, PCN reg. no. ${esc(L.superintendentPcnReg)}` : ""}</dd>` : ""}${addressLine ? `<dt>Registered address</dt><dd>${esc(addressLine)}</dd>` : ""}</dl></div>
    <p class="muted" style="margin-top:1rem">You can confirm a pharmacy's registration with the Pharmacy Council of Nigeria.</p>` }),
  wholesale: () => ({ title: "Wholesale & bulk buying", lead: "Buy one pack or a whole carton. Retail and wholesale customers shop the same store and pay the same secure way.", body: `
    <ol class="steps">
      <li class="step"><span class="n" aria-hidden="true">1</span><h3>Choose your quantity</h3><p>Every product shows its options, such as single, dozen, carton, case or pack, each with its own bulk price.</p></li>
      <li class="step"><span class="n" aria-hidden="true">2</span><h3>Mix and match</h3><p>Combine single packs and cartons from any department in one basket: medicines, equipment, surgical supplies, provisions and drinks.</p></li>
      <li class="step"><span class="n" aria-hidden="true">3</span><h3>Pay at the end</h3><p>Pay online by card, bank transfer or USSD through Paystack. Prices are checked on our server, so what you see is what you pay.</p></li>
      <li class="step"><span class="n" aria-hidden="true">4</span><h3>We deliver anywhere</h3><p>Same-day or next-day delivery near our pharmacy, and 2–4 working days to every other state.</p></li>
    </ol>
    <div class="two flat even" style="margin-top:1.5rem">
      <div class="panel prose"><h2>Who buys wholesale from us</h2>
        <p>${esc(W.note || "Shops, clinics and families buying in bulk.")}</p>
        <ul><li><b>Bulk prices online</b> on ${P.filter(isBulk).length} products, with savings of up to ${Math.max(...P.flatMap(p => p.units.map(u => u.save)))}% per pack. ${link("/products/bulk", "See wholesale prices", "linkbtn")}.</li>
          <li><b>Online orders up to ${NGN((CFG.orders || {}).maxOnlineTotal || 10000000)}.</b> Above that, or for mixed pallets and regular supply, request a trade quote.</li>
          <li><b>Prescription-only medicines</b> are sold to the public in single packs against a prescription. Licensed pharmacies, hospitals and clinics can buy them in bulk through a trade quote with their PCN or facility licence number.</li>
          <li><b>Wines and spirits</b> are sold to adults aged 18 and over only, with ID checked on delivery.</li>
          <li><b>Every item is genuine:</b> NAFDAC-registered stock from approved manufacturers and distributors, with batch and expiry recorded.</li></ul></div>
      <form class="f panel" id="tradeform" novalidate><h2>${icon("store", "ic")} Request a trade quote</h2>
        <p class="small muted">Tell us what you need and we'll reply within one working day with prices, stock and delivery${W.minTradeOrder ? `. Trade quotes start from ${NGN(W.minTradeOrder)}` : ""}.</p>
        <div class="row2"><label for="tb">Business or organisation<input id="tb" name="business" required autocomplete="organization"></label>
          <label for="tt">Type<select id="tt" name="bizType"><option>Pharmacy</option><option>Patent medicine store</option><option>Hospital or clinic</option><option>School or company</option><option>Supermarket or shop</option><option>Hotel, restaurant or events</option><option>Individual or family</option><option>Other</option></select></label></div>
        <div class="row2"><label for="tn">Your name<input id="tn" name="name" required autocomplete="name"></label><label for="tp">Phone number<input id="tp" name="phone" type="tel" required minlength="10" autocomplete="tel"></label></div>
        <div class="row2"><label for="te">Email<input id="te" name="email" type="email" autocomplete="email"></label>
          <label for="ts">Deliver to<select id="ts" name="state" required><option value="">Choose a state</option>${STATES.map(x => `<option>${esc(x)}</option>`).join("")}</select></label></div>
        <label for="tm">Products and quantities<span class="hint">For example: Paracetamol 500mg × 20 cartons, nitrile gloves size M × 50 boxes.</span><textarea id="tm" name="message" rows="5" required></textarea></label>
        <label for="tl">PCN or facility licence number<span class="hint">Only needed for prescription medicines.</span><input id="tl" name="pcn"></label>
        <div><button class="btn btn-primary" type="submit">Request quote</button></div></form>
    </div>` }),
  cookies: () => ({ title: "Cookies", lead: "", body: `${DRAFT}<div class="panel prose"><p>We don't use advertising or tracking cookies. Your browser stores your basket and the orders you've placed on this device so they're there when you come back. If we add analytics later, we'll ask for your consent first and list them here.</p></div>` }),
  careers: () => ({ title: "Careers at Synako", lead: "Join a pharmacy team that puts patients first.", body: `
    <div class="panel prose"><h2>Open roles</h2><p>We don't have open roles right now, but we'd love to hear from pharmacists, pharmacy technicians, dispatch riders and customer support staff. Register your interest and we'll contact you when a role opens.</p></div>
    <form class="f panel" id="careersform" novalidate style="margin-top:1rem"><div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div><h2>Register your interest</h2>
      <div class="row2"><label for="kn">Full name<input id="kn" name="name" required autocomplete="name"></label><label for="ke">Email<input id="ke" name="email" type="email" required autocomplete="email"></label></div>
      <div class="row2"><label for="kr">Role you're interested in<select id="kr" name="role"><option>Pharmacist</option><option>Pharmacy technician</option><option>Dispatch rider</option><option>Customer support</option><option>Other</option></select></label>
      <label for="kc">PCN registration number<span class="hint">Pharmacists and technicians only.</span><input id="kc" name="pcn"></label></div>
      <div><button class="btn btn-primary" type="submit">Register interest</button></div></form>` })
};
function slots() { const out = []; for (let m = 7 * 60 + 30; m <= 17 * 60; m += 30) out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`); return out; }
function vPage() {
  const c = (CONTENT[S.page] || CONTENT.about)();
  return `<div class="wrap page-head"><nav class="crumbs" aria-label="Breadcrumb">${link("/", "Home")}</nav><h1>${c.title}</h1>${c.lead ? `<p class="muted lead">${c.lead}</p>` : ""}</div>
    <div class="wrap content">${c.body}</div>`;
}
function vNotFound() {
  return `<div class="wrap page-head"><h1>Page not found</h1><p class="muted lead">The page you're looking for isn't here.</p></div>
    <div class="wrap" style="padding-bottom:3rem;display:flex;gap:.75rem;flex-wrap:wrap">${link("/", "Go to the home page", "btn btn-primary")}${link("/products", "Browse products", "btn btn-ghost")}</div>`;
}

/* ---------- Pharmacist Desk (staff) ---------- */
let deskTimer = null, trackTimer = null;
async function loadDesk(silent) {
  const st = S.staff; if (!st.token) return;
  try {
    const d = await api.staffList(st.token);
    const was = st.list ? deskCounts(st.list) : null;
    st.list = d; st.err = ""; st.updated = new Date();
    const now = deskCounts(d);
    if (was) {
      const news = [now.pack > was.pack && `${now.pack - was.pack} new paid order${now.pack - was.pack === 1 ? "" : "s"} to pack`,
        now.review > was.review && `${now.review - was.review} new prescription${now.review - was.review === 1 ? "" : "s"} to review`,
        now.requests > was.requests && `${now.requests - was.requests} new message${now.requests - was.requests === 1 ? "" : "s"}`].filter(Boolean);
      if (news.length) { toast(news.join(" · ")); chime(); }
    }
    if (st.sel && !silent) await loadDeskOrder(st.sel, true);
    if (st.tab === "supply" || (st.tab === "overview" && !st.supply)) await loadSupply(true);
  } catch (e) { if (e.status === 401) signOut(); else st.err = e.message; }
  if (S.mode === "staff") render();
}
const deskCounts = d => ({ pack: d.orders.filter(o => o.status === "paid").length, review: d.orders.filter(o => o.status === "pending_review").length, requests: (d.requests || []).filter(r => r.status === "new").length });
/* A short two-note chime, so a desk left open at the counter is noticed (no sound file needed) */
function chime() {
  if (!soundOn()) return;
  try {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    const ctx = chime.ctx || (chime.ctx = new A());
    [[880, 0], [1320, 0.18]].forEach(([f, at]) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    });
  } catch (e) { /* sound not available */ }
}
/* ---------- Prescription file viewer (desk) ----------
   The upload arrives as a data: address. Browsers won't open those in a new tab, and a handwritten prescription
   needs to be read full size, so the file is turned into a blob: address once and shown in a viewer that can zoom and
   rotate. The viewer sits outside the desk's own markup, so the desk's refresh every 10 seconds doesn't close it. */
let rxBlob = { data: "", url: "" };
const rxIsPdf = f => /^data:application\/pdf/.test(f.data);
function rxFileUrl(f) {
  if (rxBlob.data !== f.data) {
    if (rxBlob.url) { closeRxViewer(); URL.revokeObjectURL(rxBlob.url); }
    const comma = f.data.indexOf(","), type = (/^data:([^;,]+)/.exec(f.data) || [])[1] || "application/octet-stream";
    const bin = atob(f.data.slice(comma + 1)), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    rxBlob = { data: f.data, url: URL.createObjectURL(new Blob([bytes], { type })) };
  }
  return rxBlob.url;
}
function rxFileName(f, o) {
  const ext = rxIsPdf(f) ? "pdf" : ({ "image/png": "png", "image/webp": "webp" })[(/^data:([^;,]+)/.exec(f.data) || [])[1]] || "jpg";
  return `prescription-${o.id}.${ext}`;
}
const RX_ZOOM = [1, 1.5, 2, 3, 4]; // times the size that fits the screen
let rxv = null; // { el, img, zoom, rot, back }
function openRxViewer() {
  const f = S.staff.file, o = S.staff.detail;
  if (!f || !o || rxIsPdf(f)) return;
  closeRxViewer();
  const url = rxFileUrl(f), el = document.createElement("div");
  el.className = "rxv"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", `Prescription for order ${o.id}`);
  el.innerHTML = `<div class="rxv-bar"><b class="rxv-title">Prescription · <span class="mono">${esc(o.id)}</span></b>
    <div class="rxv-tools" role="toolbar" aria-label="Viewer tools">
      <button type="button" class="btn btn-ghost btn-sm" data-rxzoom="-1" aria-label="Zoom out" aria-keyshortcuts="-">−</button>
      <span class="rxv-level" aria-live="polite">Whole page</span>
      <button type="button" class="btn btn-ghost btn-sm" data-rxzoom="1" aria-label="Zoom in" aria-keyshortcuts="+">+</button>
      <button type="button" class="btn btn-ghost btn-sm" data-rxzoom="0" aria-keyshortcuts="0">Fit page</button>
      <button type="button" class="btn btn-ghost btn-sm" data-rxrotate aria-keyshortcuts="R">Rotate</button>
      <a class="btn btn-ghost btn-sm" href="${url}" target="_blank" rel="noopener">New tab</a>
      <a class="btn btn-ghost btn-sm" href="${url}" download="${esc(rxFileName(f, o))}">${icon("download", "ic sm")} Download</a>
      <button type="button" class="iconbtn rxv-close" data-rxclose aria-label="Close" aria-keyshortcuts="Escape">${icon("close", "ic sm")}</button>
    </div></div>
    <div class="rxv-stage"><div class="rxv-frame"><img src="${url}" alt="Uploaded prescription for order ${esc(o.id)}"></div></div>`;
  document.body.appendChild(el);
  rxv = { el, img: el.querySelector("img"), zoom: 0, rot: 0, back: document.activeElement };
  document.body.classList.add("rxv-open");
  if (rxv.img.complete) rxLayout(); else rxv.img.addEventListener("load", rxLayout);
  el.querySelector("[data-rxclose]").focus();
}
function closeRxViewer() {
  if (!rxv) return;
  const back = rxv.back; rxv.el.remove(); rxv = null;
  document.body.classList.remove("rxv-open");
  if (back && back.isConnected) back.focus(); // the desk may have redrawn: then focus stays on the page
}
/* Sizes the picture: "fit" shows the whole page; zooming makes it bigger and the stage scrolls. Rotating swaps width and height. */
function rxLayout() {
  if (!rxv || !rxv.img.naturalWidth) return;
  const { img } = rxv, stage = rxv.el.querySelector(".rxv-stage"), frame = rxv.el.querySelector(".rxv-frame");
  const w = img.naturalWidth, h = img.naturalHeight, side = rxv.rot % 180 !== 0;
  const rw = side ? h : w, rh = side ? w : h;
  const fit = Math.min((stage.clientWidth - 16) / rw, (stage.clientHeight - 16) / rh);
  const s = fit * RX_ZOOM[rxv.zoom];
  img.style.width = Math.round(w * s) + "px"; img.style.height = Math.round(h * s) + "px";
  img.style.transform = `translate(-50%, -50%) rotate(${rxv.rot}deg)`;
  frame.style.width = Math.round(rw * s) + "px"; frame.style.height = Math.round(rh * s) + "px";
  rxv.el.querySelector(".rxv-level").textContent = rxv.zoom ? Math.round(RX_ZOOM[rxv.zoom] * 100) + "%" : "Whole page";
  rxv.el.querySelector('[data-rxzoom="-1"]').disabled = rxv.zoom === 0;
  rxv.el.querySelector('[data-rxzoom="1"]').disabled = rxv.zoom === RX_ZOOM.length - 1;
}
function rxZoom(step) {
  if (!rxv) return;
  rxv.zoom = step === 0 ? 0 : Math.max(0, Math.min(RX_ZOOM.length - 1, rxv.zoom + step));
  rxLayout();
}
function rxRotate() { if (rxv) { rxv.rot = (rxv.rot + 90) % 360; rxLayout(); } }
document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("[data-rxview],[data-rxzoom],[data-rxrotate],[data-rxclose]");
  if (!t) return;
  if (t.hasAttribute("data-rxview")) openRxViewer();
  else if (t.hasAttribute("data-rxzoom")) rxZoom(Number(t.dataset.rxzoom));
  else if (t.hasAttribute("data-rxrotate")) rxRotate();
  else closeRxViewer();
});
document.addEventListener("dblclick", e => { if (rxv && e.target === rxv.img) rxZoom(rxv.zoom ? 0 : 2); });
window.addEventListener("resize", () => rxLayout());
/* While the viewer is open its keys win over the desk's shortcuts (window, capture phase, runs first) */
window.addEventListener("keydown", e => {
  if (!rxv) return;
  const k = e.key;
  if (k === "Escape") closeRxViewer();
  else if (k === "+" || k === "=") rxZoom(1);
  else if (k === "-" || k === "_") rxZoom(-1);
  else if (k === "0") rxZoom(0);
  else if (k === "r" || k === "R") rxRotate();
  else if (k === "Tab") { // keep focus inside the viewer
    const f = [...rxv.el.querySelectorAll("button:not([disabled]), a[href]")], i = f.indexOf(document.activeElement);
    if (!f.length) return;
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  } else return;
  e.preventDefault(); e.stopPropagation();
}, true);

async function loadDeskOrder(id, quiet) {
  const st = S.staff; st.sel = id;
  if (!quiet) { st.detail = null; render(); }
  try { const d = await api.staffOrder(st.token, id); st.detail = d.order; st.file = d.file; st.err = ""; }
  catch (e) { if (e.status === 401) return signOut(); st.err = e.message; }
  if (S.mode === "staff") render();
}
function signOut() { S.staff = { token: "", name: S.staff.name, list: null, sel: null, detail: null, file: null, tab: "overview", err: "" }; store.sset("synako.staff", ""); render(); }
function vStaff() {
  const st = S.staff;
  if (!st.token) return `<div class="wrap desk-login"><form class="f panel" id="staffform" novalidate>
      <h1 class="h2">Pharmacist Desk</h1><p class="muted small">For Synako pharmacy staff only. Sign in to review prescriptions and manage orders.</p>
      ${alertBox(st.err)}
      <label for="sname">Username<span class="hint">Your admin gives you a username and a one-time password. The owner can sign in with their name and the master password.</span><input id="sname" name="sname" required autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(st.user || "")}"></label>
      <label for="spw">Password<input id="spw" name="spw" type="password" required autocomplete="current-password"></label>
      <button class="btn btn-primary" type="submit">Sign in</button>
      ${DEMO ? `<p class="small muted">Design preview: any password works.</p>` : ""}</form></div>`;
  const d = st.list;
  if (!d) return `<div class="wrap"><p class="muted" style="padding:2rem 0">Loading the desk…</p></div>`;
  if (d.me && d.me.mustChange) { $("#staff-stats").innerHTML = ""; return `<div class="wrap desk-login">${alertBox(st.err)}${pwForm(true)}</div>`; }
  const groups = deskGroups(d);
  if (d.out) applyStock(d.out);
  const tab = st.tab || "overview";
  const list = groups[tab] || null;
  const day = t => new Date(t).toLocaleDateString("en-CA", { timeZone: CFG.site.timezone }), today = day(Date.now());
  const paidToday = d.orders.filter(o => PAID(o.status) && day(o.createdAt) === today);
  const takings = paidToday.reduce((t, o) => t + (Number(o.total) || 0), 0);
  $("#staff-stats").innerHTML = `<button type="button" class="cmdk-btn" data-cmdk aria-keyshortcuts="Control+K Meta+K" aria-haspopup="dialog">${icon("search", "ic sm")}<span>Search orders, products and actions</span><kbd>Ctrl K</kbd></button>`;
  const newMsgs = d.requests.filter(r => r.status === "new").length;
  const js = journalState(d);
  const count = { review: groups.review.length, pack: groups.pack.length, pay: groups.pay.length, requests: newMsgs, stock: P.filter(p => p.out).length, supply: shortCount(d), journal: js.fresh.length || (js.todayDone ? 0 : "Post due") };
  const warn = { review: groups.review.some(o => waitMins(o) > 60), pack: d.orders.some(o => o.status === "paid" && waitMins(o) > 60), supply: count.supply > 0, requests: newMsgs > 0, journal: !js.todayDone };
  let n = 0;
  const navHtml = deskNav().map(([label, items]) => `<p class="dk-nav-label">${label}</p>${items.map(([k, l, ic]) => { n++; return `<button type="button" class="dk-link" data-dtab="${k}"${tab === k ? ' aria-current="page"' : ""}>${icon(ic, "ic sm")}<span>${l}</span>${count[k] ? `<span class="count${warn[k] ? " warn" : ""}">${count[k]}${k === "stock" ? " out" : ""}</span>` : ""}${n < 10 ? `<kbd aria-hidden="true">${n}</kbd>` : ""}</button>`; }).join("")}`).join("");
  let [group, title, sub] = DESK_TITLES[tab] || DESK_TITLES.overview;
  if (tab === "overview") { group = "Main dashboard"; title = `${greeting()}, ${esc(String(st.name || "").split(/\s+/).filter(w => w && !/^(pharm|dr|mr|mrs|ms|miss|prof|pst|chief)\.?$/i.test(w))[0] || "team")}.`; sub = overviewSummary(d, groups); }
  const ov = tab === "overview" ? overviewPanel(d, groups, takings, paidToday, day) : null;
  const head = `<header class="dk-head${tab === "overview" ? " is-dash" : ""}"><div><p class="dk-eyebrow">${group}</p><h1 tabindex="-1" id="dk-title">${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>${tab === "overview" ? overviewActions(d, groups) : ""}</header>`;
  const body = ov ? ov.rest
    : tab === "supply" ? supplyPanel() : tab === "stock" ? stockPanel() : tab === "requests" ? requestsPanel(d) : tab === "neworder" ? newOrderPanel() : tab === "journal" ? journalPanel(d) : tab === "team" ? (isAdmin() ? teamPanel(d) : `<p class="muted">Only an admin can see the team.</p>`)
    : `<div class="desk${st.sel ? " has-sel" : ""}">
      <div class="queue-wrap">${queueTools(list)}<nav class="queue" id="queue" aria-label="Orders">${queueRows(list)}</nav></div>
      <section class="panel" aria-live="polite">${deskDetail()}</section>
    </div>`;
  return `<div class="dk">
    <nav class="dk-nav" aria-label="Desk sections">${navHtml}
      <div class="dk-tools" aria-label="Tools"><p class="dk-nav-label">Tools</p>
        <button class="dk-tool" type="button" data-remind>${icon("card", "ic sm")} Send payment reminders</button>
        <button class="dk-tool" type="button" data-csv>${icon("download", "ic sm")} Download orders (CSV)</button>
        <button class="dk-tool" type="button" data-testmail>${icon("chat", "ic sm")} Send test email</button>
        <a class="dk-tool" href="/pos" data-link>${icon("card", "ic sm")} Till (point of sale)</a>
        <a class="dk-tool" href="/rider" data-link>${icon("truck", "ic sm")} Rider page</a>
        <button class="dk-tool" type="button" data-sound aria-pressed="${soundOn()}">${soundOn() ? `${icon("bell", "ic sm")} Sound on` : `${icon("belloff", "ic sm")} Sound off`}</button>
        <button class="dk-tool" type="button" data-keys>${icon("keys", "ic sm")} Keyboard shortcuts</button>
      </div>
      ${d.me ? `<p class="dk-me">${icon("users", "ic sm")}<span>Signed in as <b>${esc(d.me.name || st.name || "")}</b><br><span class="small">${esc(d.me.roleLabel || "")}</span></span></p>${d.me.master || DEMO ? "" : `<button class="dk-tool" type="button" data-pwopen>${icon("lock", "ic sm")} Change my password</button>`}` : ""}
      <p class="dk-sync" role="status"><span class="dot" aria-hidden="true"></span>Live · ${st.updated ? `updated ${st.updated.toLocaleTimeString("en-GB")}` : "connecting"}</p>
    </nav>
    <div class="dk-main">
      ${ov ? `<div class="ov-hero2">${head}${ov.flow}</div>` : head}
      ${st.err ? alertBox(st.err) : ""}
      ${st.pw ? pwForm(false) : ""}
      ${st.mail ? `<div class="notice ${/NOT sent/.test(st.mail) ? "bad" : "info"} small" role="status"><span>${esc(st.mail)}</span></div>` : ""}
      ${body}
      ${ov ? ov.progress : ""}
    </div>
  </div>
  ${st.keys ? keysHelp() : ""}${st.cmdk ? cmdkView() : ""}`;
}
function requestsPanel(d) {
  return `<div class="requests">${d.requests.length ? d.requests.slice().sort((a, b) => (a.status === "done") - (b.status === "done")).map(r => `<article class="panel req${r.status === "done" ? " done" : ""}"><div class="top"><b>${{ appointment: "Consultation booking", message: "Message", careers: "Careers interest", trade: "Wholesale quote request", restock: "Back-in-stock request", experience: "Customer experience" }[r.type]}</b><span class="small muted">${stamp(r.createdAt)}</span></div>
        <div class="small"><b>${esc(r.name)}</b> · ${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ""} ${esc(r.email || "")}</div>
        ${r.type === "experience" ? `<div class="small">${jStars(r.rating)}${r.town ? ` · ${esc(r.town)}` : ""}${r.order ? ` · <span class="mono">${esc(r.order)}</span>` : ""} · ${r.publish ? "may be shared on the journal" : "private"}</div>` : ""}${r.type === "appointment" ? `<div class="small">Wants: <b>${esc(r.date)} at ${esc(PR.fmt12(r.time || "00:00"))}</b></div>` : ""}${r.topic ? `<div class="small">${esc(r.topic)}</div>` : ""}${r.role ? `<div class="small">${esc(r.role)} ${r.pcn ? `· PCN ${esc(r.pcn)}` : ""}</div>` : ""}${r.business ? `<div class="small"><b>${esc(r.business)}</b>${r.bizType ? ` · ${esc(r.bizType)}` : ""}${r.state ? ` · ${esc(r.state)}` : ""}${r.pcn && !r.role ? ` · Licence ${esc(r.pcn)}` : ""}</div>` : ""}
        ${r.message ? `<p class="small" style="white-space:pre-line">${esc(r.message)}</p>` : ""}
        <div class="req-foot">${r.status === "done" ? `<span class="tag ok">Handled${r.handledBy ? ` by ${esc(r.handledBy)}` : ""}</span><button class="linkbtn" type="button" data-req="${esc(r.id)}" data-st="new">Mark as new</button>` : `<button class="btn btn-secondary btn-sm" type="button" data-req="${esc(r.id)}" data-st="done">${icon("check", "ic sm")} Mark as handled</button>`}</div></article>`).join("") : `<p class="muted">No messages or bookings yet.</p>`}</div>`;
}
/* How long an order has been waiting on us: prescriptions since they arrived, paid orders since payment */
const waitFrom = o => Date.parse(o.status === "paid" && o.paidAt ? o.paidAt : o.createdAt) || Date.now();
const waitMins = o => (Date.now() - waitFrom(o)) / 60000;
/* ---------- New WhatsApp / phone order: staff key in what the customer asked for ---------- */
const noState = () => S.staff.no || (S.staff.no = { lines: [], q: "", channel: "whatsapp", state: "Ondo", rxRequest: false, done: null });
const noQuote = n => PR.quote({ items: n.lines.map(l => ({ id: l.id, q: l.q, u: l.u })), state: n.state || "", city: n.city || "", speed: n.speed || "", rxRequest: !!n.rxRequest }, CFG, P);
function noHits(q) { const ts = terms(q); return ts.length ? P.map(p => [p, score(p, ts)]).filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0]) : []; }
function newOrderPanel() {
  const n = noState(), v = k => esc(n[k] || "");
  if (n.done) { const o = n.done, wa = waTo(o.customer.phone, waUpdate(o)); return `<section class="panel no-done" style="display:grid;gap:.8rem;max-width:640px">
    <h2 class="h3">Order ${esc(o.id)} saved</h2>
    <p>${o.rx && !o.hasFile ? "The customer now needs to upload their prescription from their order page. Send them the link below; the order goes to <b>To review</b> once it arrives." : o.rx ? "It's in <b>To review</b> for a pharmacist." : `The customer can pay ${NGN(o.total)} from their order page. Send them the link below.`}</p>
    <p class="small muted">${o.customer.email ? "An email went to the customer. " : ""}A text goes too once SMS is set up.</p>
    <div style="display:flex;gap:.6rem;flex-wrap:wrap">${wa ? `<a class="btn btn-primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon("chat", "ic sm")} Send the link on WhatsApp</a>` : ""}<button class="btn btn-secondary" type="button" data-noopen="${esc(o.id)}">Open the order</button><button class="btn btn-ghost" type="button" data-nonew>Key in another order</button></div></section>`; }
  const q = noQuote(n), hits = noHits(n.q);
  const lines = n.lines.map((l, i) => { const p = prod(l.id); if (!p) return ""; const u = U(p, l.u); return `<li class="no-line"><div><b>${esc(p.name)}</b> <span class="small muted">${esc(p.pack)}</span> ${p.cls === "pom" ? `<span class="tag rx">Prescription</span>` : ""}${p.out ? ` <span class="tag bad">Out of stock</span>` : ""}</div>
    ${p.units.length > 1 ? `<select aria-label="Unit for ${esc(p.name)}" data-nounit="${i}">${p.units.map(x => U(p, x.id)).map(x => `<option value="${x.id}" ${x.id === (u && u.id) ? "selected" : ""}>${x.n > 1 ? esc(x.label) : "Single"} · ${NGN(x.price)}</option>`).join("")}</select>` : `<span class="small">${u ? NGN(u.price) : ""}</span>`}
    <input type="number" min="1" max="999" value="${l.q}" aria-label="Quantity of ${esc(p.name)}" data-noqty="${i}" class="no-qty"><button class="linkbtn" type="button" data-norm="${i}">Remove</button></li>`; }).join("");
  const rx = n.rxRequest || n.lines.some(l => prod(l.id) && prod(l.id).cls === "pom");
  return `<form class="f panel no-form" id="noform" novalidate style="display:grid;gap:1rem;max-width:860px">
    <fieldset><legend>How did they order?</legend><div class="no-chan">${[["whatsapp", "WhatsApp"], ["phone", "Phone call"], ["walkin", "In the shop"]].map(([k, l]) => `<label><input type="radio" name="channel" value="${k}" ${n.channel === k ? "checked" : ""} data-nof="channel"> ${l}</label>`).join("")}</div></fieldset>
    <fieldset><legend>Customer</legend>
      <div class="row2"><label for="no-name">Full name<input id="no-name" required value="${v("name")}" data-nof="name" autocomplete="off"></label><label for="no-phone">Phone (their WhatsApp number)<input id="no-phone" type="tel" required minlength="10" value="${v("phone")}" data-nof="phone" autocomplete="off"></label></div>
      <div class="row2"><label for="no-dob">Date of birth<span class="hint">Medicines are for adults (18+) only.</span><input id="no-dob" type="date" required value="${v("dob")}" data-nof="dob"></label><label for="no-email">Email<span class="hint">Optional.</span><input id="no-email" type="email" value="${v("email")}" data-nof="email" autocomplete="off"></label></div></fieldset>
    <fieldset><legend>Delivery</legend>
      <div class="row2"><label for="no-state">State<select id="no-state" required data-nof="state">${STATES.map(x => `<option ${n.state === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label><label for="no-city">Town or LGA<input id="no-city" required value="${v("city")}" data-nof="city" autocomplete="off"></label></div>
      <label for="no-addr">Address<input id="no-addr" required value="${v("addr")}" data-nof="addr" autocomplete="off"></label>
      <label for="no-land">Landmark<span class="hint">Optional.</span><input id="no-land" value="${v("landmark")}" data-nof="landmark" autocomplete="off"></label>
      ${q.options && q.options.length ? `<label for="no-speed">Delivery<select id="no-speed" data-nof="speed">${q.options.map(o => `<option value="${o.speed}" ${q.speed === o.speed ? "selected" : ""} ${o.available ? "" : "disabled"}>${esc(o.label || o.speed)}${o.fee != null ? ` · ${o.fee ? NGN(o.fee) : "Free"}` : ""}</option>`).join("")}</select></label>` : ""}</fieldset>
    <fieldset><legend>What they want</legend>
      <label for="no-q">Find a product<input id="no-q" type="search" value="${v("q")}" placeholder="Name, brand or what it's for" autocomplete="off"></label>
      ${hits.length ? `<ul class="no-hits">${hits.map(p => `<li><button type="button" class="linkbtn dark" data-noadd="${esc(p.id)}">${esc(p.name)} <span class="small muted">${esc(p.pack)} · ${NGN(U(p, p.units[0].id).price)}</span>${p.cls === "pom" ? ` <span class="tag rx">Prescription</span>` : ""}</button></li>`).join("")}</ul>` : n.q ? `<p class="small muted">No products match "${v("q")}".</p>` : ""}
      ${lines ? `<ul class="no-lines">${lines}</ul>` : `<p class="small muted">No products yet.</p>`}
      <label class="check"><input type="checkbox" data-nof="rxRequest" ${n.rxRequest ? "checked" : ""}> They have a prescription for the pharmacist to read and price (not in the list above)</label>
      ${rx ? `<p class="notice rx small"><b>Prescription needed.</b> Don't accept the prescription photo in WhatsApp. After saving, send the customer their order link: they upload it there and it goes to a pharmacist. Controlled medicines can't be ordered online.</p>` : ""}</fieldset>
    <label for="no-note">Note for the team<span class="hint">Optional. Kept on the internal record.</span><textarea id="no-note" rows="2" data-nof="staffNote">${v("staffNote")}</textarea></label>
    <label class="check"><input type="checkbox" id="no-consent" data-nof="consent" ${n.consent ? "checked" : ""}> The customer has seen our privacy notice (${esc(SITE_URL)}/privacy) and agreed to it</label>
    <div class="no-total"><span>${q.lines.length ? `${q.lines.length} item${q.lines.length === 1 ? "" : "s"} · ${NGN(q.subtotal)} + delivery ${q.deliveryFee ? NGN(q.deliveryFee) : "free"}` : n.rxRequest ? "Priced by the pharmacist" : ""}</span><b class="num">${q.lines.length ? NGN(q.total) + (n.rxRequest ? "+" : "") : ""}</b></div>
    ${S.staff.noErr ? alertBox(S.staff.noErr) : ""}
    <div><button class="btn btn-primary" type="submit" ${S.staff.noBusy ? "disabled" : ""}>${S.staff.noBusy ? "Saving…" : "Save order"}</button></div></form>`;
}
async function noSubmit(f) {
  const n = noState();
  if (!f.reportValidity()) return;
  const age = (Date.now() - new Date(n.dob)) / (365.25 * 864e5);
  if (!(age >= 18)) { S.staff.noErr = "Medicines can only be supplied to adults aged 18 or over. Check the date of birth."; return render(); }
  if (!n.lines.length && !n.rxRequest) { S.staff.noErr = "Add at least one product, or tick that they have a prescription for the pharmacist to price."; return render(); }
  if (!n.consent) { S.staff.noErr = "Confirm the customer has agreed to the privacy notice. Send them the link on WhatsApp first."; return render(); }
  S.staff.noBusy = true; S.staff.noErr = ""; render();
  try {
    const r = await api.staffCreate(S.staff.token, { channel: n.channel, items: n.lines.map(l => ({ id: l.id, q: l.q, u: l.u })), rxRequest: !!n.rxRequest, consent: true, staffNote: n.staffNote || "",
      customer: { name: n.name, phone: n.phone, email: n.email || "", dob: n.dob }, delivery: { state: n.state, city: n.city, addr: n.addr, landmark: n.landmark || "", speed: n.speed || "" } });
    S.staff.no = Object.assign(noState(), { done: r.order }); toast(`Order ${r.order.id} saved.`); loadDesk(true); window.scrollTo(0, 0);
  } catch (e) { S.staff.noErr = e.message; }
  S.staff.noBusy = false; render();
}
/* Desk events for the new-order form (kept together so they don't touch the other desk handlers) */
document.addEventListener("input", e => {
  const t = e.target; if (S.mode !== "staff" || !t.closest || !t.closest("#noform")) return;
  const n = noState();
  if (t.id === "no-q") { n.q = t.value; const at = t.selectionStart; render(); const el = $("#no-q"); if (el) { el.focus(); try { el.setSelectionRange(at, at); } catch (er) { /* search box */ } } return; }
  if (t.dataset.noqty) { const l = n.lines[+t.dataset.noqty]; if (l) { l.q = Math.max(1, Math.min(999, Math.round(Number(t.value) || 1))); const tot = $(".no-total"); if (tot) { const box = document.createElement("div"); box.innerHTML = newOrderPanel(); const fresh = box.querySelector(".no-total"); if (fresh) tot.innerHTML = fresh.innerHTML; } } return; }
  if (t.dataset.nof && t.type !== "checkbox" && t.type !== "radio" && t.tagName !== "SELECT") n[t.dataset.nof] = t.value;
});
document.addEventListener("change", e => {
  const t = e.target; if (S.mode !== "staff" || !t.closest || !t.closest("#noform")) return;
  const n = noState();
  if (t.dataset.nounit) { const l = n.lines[+t.dataset.nounit]; if (l) l.u = t.value; return render(); }
  if (t.dataset.noqty) return render();
  if (!t.dataset.nof) return;
  n[t.dataset.nof] = t.type === "checkbox" ? t.checked : t.value;
  if (["state", "city", "speed", "rxRequest", "channel"].includes(t.dataset.nof)) render();
});
document.addEventListener("click", e => {
  const t = e.target.closest && e.target.closest("[data-noadd], [data-norm], [data-noopen], [data-nonew]"); if (!t || S.mode !== "staff") return;
  const n = noState();
  if (t.dataset.noadd) { render.fresh = true; const p = prod(t.dataset.noadd); if (p) { const u = p.units[0].id, have = n.lines.find(l => l.id === p.id && l.u === u); if (have) have.q++; else n.lines.push({ id: p.id, q: 1, u }); n.q = ""; } render(); const el = $("#no-q"); if (el) el.focus(); return; }
  if (t.dataset.norm) { render.fresh = true; n.lines.splice(+t.dataset.norm, 1); return render(); }
  if (t.dataset.noopen) { openOrder(t.dataset.noopen); return; }
  if (t.dataset.nonew) { render.fresh = true; S.staff.no = null; S.staff.noErr = ""; render(); const el = $("#no-name"); if (el) el.focus(); }
});
function waitText(t) { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`; }
/* Takings for the last 7 days as a small bar chart (from the latest 200 orders) */
function weekBars(orders, day) {
  const days = [...Array(7)].map((_, i) => day(Date.now() - (6 - i) * 864e5));
  const sums = days.map(k => orders.filter(o => PAID(o.status) && day(o.createdAt) === k).reduce((t, o) => t + (Number(o.total) || 0), 0));
  const max = Math.max(...sums, 1);
  return `<svg class="week" viewBox="0 0 70 18" role="img" aria-label="Takings, last 7 days: ${sums.map(n => NGN(n)).join(", ")}">${sums.map((n, i) => `<rect x="${i * 10 + 1}" y="${18 - Math.max(1.5, 16 * n / max)}" width="7" height="${Math.max(1.5, 16 * n / max)}" rx="1.5"${i === 6 ? ' class="now"' : ""}><title>${days[i]}: ${NGN(n)}</title></rect>`).join("")}</svg>`;
}
const soundOn = () => store.get("synako.sound", true) !== false;
function keysHelp() {
  return `<div class="keys-help" role="dialog" aria-label="Keyboard shortcuts"><div class="panel"><div class="top"><h2 class="h3">Keyboard shortcuts</h2><button class="iconbtn" type="button" data-keys aria-label="Close">${icon("close", "ic sm")}</button></div>
    <dl class="kv"><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Search orders, products and actions</dd><dt><kbd>1</kbd>–<kbd>9</kbd></dt><dd>Go to a section (the numbers in the sidebar)</dd><dt><kbd>/</kbd></dt><dd>Search orders</dd><dt><kbd>J</kbd> <kbd>K</kbd> or <kbd>↓</kbd> <kbd>↑</kbd></dt><dd>Next / previous order</dd><dt><kbd>Esc</kbd></dt><dd>Close the order, or this box</dd><dt><kbd>R</kbd></dt><dd>Refresh now</dd><dt><kbd>?</kbd></dt><dd>Show or hide these shortcuts</dd></dl></div></div>`;
}
/* Order progress at a glance, from its record */
function progressSteps(o) {
  const pub = o.history.filter(h => !h.internal), at = re => (pub.find(h => re.test(h.m)) || {}).t;
  const steps = [["Placed", at(/^Order placed/)]].concat(o.rx ? [["Approved", at(/^Prescription approved/)]] : [],
    [["Paid", at(/^Payment received/)], ["Packed", at(/^Packed/)], ["On the road", at(/^Out for delivery/)], ["Delivered", at(/^Delivered/)]]);
  if (["rejected", "cancelled"].includes(o.status)) return `<p class="small"><span class="tag bad">${esc(o.statusLabel || o.status)}</span></p>`;
  const cur = steps.findIndex(x => !x[1]);
  return `<ol class="steps${cur < 0 ? " complete" : ""}">${steps.map(([l, t], i) => `<li class="${t ? "done" : i === cur ? "now" : ""}"><span class="dot" aria-hidden="true">${t ? icon("check", "ic sm") : i + 1}</span><b>${l}</b><span class="small muted">${t ? stamp(t) : i === cur ? "Next" : ""}</span></li>`).join("")}</ol>`;
}
/* ---------- Desk layout: sections, overview and the command palette ---------- */
/* The desk's own typefaces (Host Grotesk for headings, Instrument Sans for text), loaded only for staff screens */
function deskFonts() {
  if (deskFonts.done) return; deskFonts.done = true;
  const l = document.createElement("link"); l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Host+Grotesk:wght@500;600;700;800&family=Instrument+Sans:wght@400;500;600;700&display=swap";
  document.head.appendChild(l);
}
const DESK_NAV = [
  ["Operations", [["overview", "Overview", "pulse"], ["review", "To review", "rx"], ["pack", "Pack & deliver", "box"], ["pay", "Awaiting payment", "card"], ["done", "Completed", "check"]]],
  ["Customers", [["neworder", "New WhatsApp order", "phone"], ["requests", "Messages & bookings", "chat"]]],
  ["Inventory", [["stock", "Stock", "layers"], ["supply", "Supply", "truck"]]],
  ["Website", [["journal", "Journal", "pen"]]],
  ["Admin", [["team", "Team", "users"]]]
];
const DESK_TABS = DESK_NAV.flatMap(([, items]) => items.map(i => i[0]));
const DESK_TITLES = {
  overview: ["Main dashboard", "Overview", ""],
  review: ["Operations", "To review", "Prescriptions waiting for a pharmacist's decision, oldest first."],
  pack: ["Operations", "Pack & deliver", "Paid orders to pack, and orders out with riders. 30-minute deliveries come first."],
  pay: ["Operations", "Awaiting payment", "Placed or approved orders the customer hasn't paid yet. One reminder goes out after 2 hours."],
  done: ["Operations", "Completed", "Delivered, cancelled and not-approved orders."],
  neworder: ["Customers", "New WhatsApp or phone order", "Key in an order a customer sent on WhatsApp, by phone or in person, so it gets an order number, website prices and a full record."],
  requests: ["Customers", "Messages & bookings", "Messages, consultations, wholesale quotes and back-in-stock requests."],
  stock: ["Inventory", "Stock", "Mark products running low or out of stock. Out-of-stock items can't be ordered online."],
  supply: ["Inventory", "Supply", "Shortages, purchase orders to wholesalers, and your wholesaler list."],
  team: ["Admin", "Team", "Staff accounts. Each person signs in with their own username and password, so the record shows who did what."],
  journal: ["Website", "Journal", "Your daily routine for the shop's journal: a post every day, customer stories, and the week in review."]
};
function goDesk(tab, extra) {
  const st = S.staff; st.tab = tab; st.sel = null; st.detail = null; st.status = ""; Object.assign(st, extra || {});
  render(); if (tab === "supply" || tab === "overview") loadSupply(true);
  const h = $("#dk-title"); if (h) h.focus({ preventScroll: true });
}
function greeting() { const h = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: CFG.site.timezone })); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
/* The dashboard's opening line: what needs the dispensary now */
function overviewSummary(d, groups) {
  const toPack = d.orders.filter(o => o.status === "paid").length, onRoad = d.orders.filter(o => o.status === "out_for_delivery").length, now = groups.review.length + toPack;
  const parts = [groups.review.length && `${groups.review.length} prescription${groups.review.length === 1 ? "" : "s"} to review`, toPack && `${toPack} to pack`].filter(Boolean);
  return (now ? `${now} order${now === 1 ? " needs" : "s need"} you now: ${parts.join(" and ")}.` : "Nothing is waiting on the dispensary right now.") + (onRoad ? ` ${onRoad} on the road with riders.` : "");
}
function overviewActions(d, groups) {
  const waiting = groups.review.concat(d.orders.filter(o => o.status === "paid")).sort((a, b) => waitFrom(a) - waitFrom(b)), next = waiting[0], short = shortCount(d);
  return `<div class="dk-head-actions">${next ? `<button class="btn btn-primary" type="button" data-openorder="${esc(next.id)}" data-otab="${next.status === "paid" ? "pack" : "review"}">Open next order · <span class="mono">${esc(next.id)}</span></button>` : `<button class="btn btn-primary" type="button" data-dtab="pack" data-dstatus="">Go to Pack &amp; deliver</button>`}<button class="btn btn-ghost" type="button" data-dtab="supply" data-dstatus="" data-sv="short">Review shortages${short ? ` (${short})` : ""}</button></div>`;
}
function overviewPanel(d, groups, takings, paidToday, day) {
  const st = S.staff, sp = st.supply, today = day(Date.now());
  const toPack = d.orders.filter(o => o.status === "paid"), onRoad = d.orders.filter(o => o.status === "out_for_delivery");
  const delivered = d.orders.filter(o => o.status === "delivered" && day(o.createdAt) === today).length;
  const newMsgs = d.requests.filter(r => r.status === "new").length, short = shortCount(d);
  const openPos = sp ? sp.pos.filter(p => ["draft", "sent", "confirmed"].includes(p.status)).length : null;
  const oldest = l => l.length ? `oldest ${waitText(Math.min(...l.map(waitFrom)))}` : "nothing waiting";
  const now = groups.review.length + toPack.length;
  const fact = (tab, status, label, value, note, hot) => `<li><button type="button" class="fact${hot ? " hot" : ""}" data-dtab="${tab}" data-dstatus="${status}"><span class="fact-label">${label}</span><b>${value}</b><span class="fact-note">${note}</span></button></li>`;
  const tile = (tab, status, label, value) => `<button type="button" class="flow-tile" data-dtab="${tab}" data-dstatus="${status}"><b>${value}</b><span>${label}</span></button>`;
  const step = (i, tab, status, label, n, note, hot) => `<li><button type="button" class="step${hot ? " hot" : ""}${n ? " live" : ""}" data-dtab="${tab}" data-dstatus="${status}"><span class="step-n" aria-hidden="true">${i}</span><span class="step-label">${label}</span><b>${n}</b><span class="fact-note">${note}</span></button></li>`;
  const progress = `<section class="ov-field ov-top" aria-labelledby="pipe-h">
      <div class="ov-field-head"><h2 id="pipe-h" class="h3">Order progress</h2><p class="small">Every order moves left to right. Select a stage to open it.</p></div>
      <ol class="dk-steps">
        ${step(1, "review", "", "Pharmacist review", groups.review.length, oldest(groups.review), groups.review.some(o => waitMins(o) > 60))}
        ${step(2, "pay", "", "Customer pays", groups.pay.length, "awaiting payment", false)}
        ${step(3, "pack", "paid", "Pack and check", toPack.length, oldest(toPack), toPack.some(o => waitMins(o) > 60))}
        ${step(4, "pack", "out_for_delivery", "Deliver with code", onRoad.length, `${delivered} delivered today`, false)}
      </ol>
    </section>`;
  const rest = `<div class="ov-grid">
      <section aria-labelledby="facts-h"><h2 id="facts-h" class="h3 ov-sub">Today at a glance</h2>
        <ul class="dk-facts">
          ${fact("review", "", "To review", groups.review.length, oldest(groups.review), groups.review.some(o => waitMins(o) > 60))}
          ${fact("pack", "paid", "To pack", toPack.length, oldest(toPack), toPack.some(o => waitMins(o) > 60))}
          ${fact("pack", "out_for_delivery", "On the road", onRoad.length, "with riders", false)}
          ${fact("pay", "", "Awaiting payment", groups.pay.length, "reminder after 2 h", false)}
          ${fact("supply", "", "Items short", short, short ? "low or out of stock" : "all in stock", short > 0)}
          <li><button type="button" class="fact" data-dtab="done" data-dstatus=""><span class="fact-label">Takings today</span><b>${NGN(takings)}</b><span class="fact-note">${paidToday.length} paid · 7 days ${weekBars(d.orders, day)}</span></button></li>
        </ul>
      </section>

    </div>`;
  const flow = `<section class="ov-flowtop" aria-label="How work flows"><figure class="dk-flow" aria-labelledby="flow-h">
        <h2 id="flow-h" class="h3 ov-sub">How work flows</h2>
        <div class="flow-row">${tile("review", "", "Prescriptions", groups.review.length)}${tile("pack", "paid", "Paid orders", toPack.length)}${tile("supply", "", "Wholesaler orders", openPos === null ? "…" : openPos)}${tile("requests", "", "Messages", newMsgs)}</div>
        <svg class="flow-lines" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M12.5 0 C12.5 22 50 18 50 40M37.5 0 C37.5 22 50 18 50 40M62.5 0 C62.5 22 50 18 50 40M87.5 0 C87.5 22 50 18 50 40"/></svg>
        <div class="flow-core"><span>Dispensary</span><b>${now + onRoad.length}</b><span>orders in progress</span></div>
        <svg class="flow-lines" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M50 0 C50 22 30 18 30 40M50 0 C50 22 70 18 70 40"/></svg>
        <div class="flow-row flow-out">${tile("pack", "out_for_delivery", "With riders", onRoad.length)}${tile("done", "", "Delivered today", delivered)}</div>
      </figure></section>`;
  return { flow, progress, rest };
}
/* Command palette: Ctrl/⌘+K jumps to any order, section, product or action */
let cmdkList = [];
function cmdkItems(q) {
  const st = S.staff, d = st.list, nq = norm(q || "");
  const sections = deskNav().flatMap(([g, items]) => items.map(([k, l]) => ({ kind: "Section", label: l, sub: g, run: () => goDesk(k) })));
  const actions = [
    { kind: "Action", label: "Send payment reminders now", run: () => { const b = document.querySelector("[data-remind]"); if (b) sendReminders(b); } },
    { kind: "Action", label: "Create a purchase order", sub: "Supply · Shortages", run: () => goDesk("supply", { sview: "short" }) },
    { kind: "Action", label: "Add a wholesaler", sub: "Supply · Wholesalers", run: () => goDesk("supply", { sview: "suppliers", editSup: "new" }) },
    { kind: "Action", label: "Download orders (CSV)", run: () => downloadCsv() },
    { kind: "Action", label: "Send test email", run: () => { const b = document.querySelector("[data-testmail]"); if (b) testEmail(b); } },
    { kind: "Action", label: soundOn() ? "Turn the new-order sound off" : "Turn the new-order sound on", run: () => { store.set("synako.sound", !soundOn()); render(); } },
    { kind: "Action", label: "Keyboard shortcuts", run: () => { st.keys = true; render(); } },
    { kind: "Page", label: "Till (point of sale)", sub: "/pos", run: () => go("/pos") },
    { kind: "Page", label: "Rider page", sub: "/rider", run: () => go("/rider") },
    { kind: "Page", label: "Back to the shop", sub: "/", run: () => go("/") }
  ];
  const orders = (d ? d.orders : []).map(o => ({ kind: "Order", label: `${o.id} · ${o.customer}`, sub: `${o.statusLabel}${o.city ? ` · ${o.city}` : ""}`, key: [o.id, o.customer, o.phone, o.city, o.items.join(" ")].join(" "), run: () => openOrder(o.id) }));
  const products = nq.length >= 2 ? P.filter(p => norm([p.name, p.generic, p.brand].join(" ")).includes(nq)).slice(0, 6).map(p => ({ kind: "Stock", label: p.name, sub: p.out ? "Out of stock" : (d && (d.low || []).includes(p.id)) ? "Running low" : "In stock", run: () => goDesk("stock", { stockQ: p.name }) })) : [];
  const all = nq ? sections.concat(actions, orders, products).filter(i => norm([i.label, i.sub, i.key].join(" ")).includes(nq) || i.kind === "Stock") : sections.concat(actions.slice(0, 3), orders.slice(0, 5));
  return all.slice(0, 14);
}
function cmdkOptions() {
  const st = S.staff; cmdkList = cmdkItems(st.cq);
  if (st.ci >= cmdkList.length) st.ci = Math.max(0, cmdkList.length - 1);
  return cmdkList.length ? cmdkList.map((it, i) => `<li role="option" id="cmdk-${i}" data-cmd="${i}" aria-selected="${i === (st.ci || 0)}"><span class="cmdk-kind">${it.kind}</span><span class="cmdk-label">${esc(it.label)}</span>${it.sub ? `<span class="cmdk-sub">${esc(it.sub)}</span>` : ""}</li>`).join("") : `<li class="cmdk-empty" role="presentation">No matches. Try an order number, a name, a product or an action.</li>`;
}
function cmdkView() {
  const st = S.staff;
  return `<div class="cmdk" data-cmdkclose><div class="cmdk-box" role="dialog" aria-modal="true" aria-label="Search the desk">
    <div class="cmdk-input">${icon("search", "ic sm")}<input id="cmdk-q" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" aria-activedescendant="cmdk-${st.ci || 0}" autocomplete="off" spellcheck="false" placeholder="Search orders, products and actions" value="${esc(st.cq || "")}"></div>
    <ul id="cmdk-list" role="listbox" aria-label="Results">${cmdkOptions()}</ul>
    <p class="cmdk-hint"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close</p></div></div>`;
}
function cmdkOpen() { const st = S.staff; st.cmdk = true; st.cq = ""; st.ci = 0; st.cmdkFrom = document.activeElement; render(); const q = $("#cmdk-q"); if (q) q.focus(); }
function cmdkClose() { const st = S.staff; st.cmdk = false; render(); const f = st.cmdkFrom; if (f && document.contains(f)) f.focus(); else { const b = $(".cmdk-btn"); if (b) b.focus(); } }
function cmdkRefresh() { const l = $("#cmdk-list"), q = $("#cmdk-q"); if (l) l.innerHTML = cmdkOptions(); if (q) q.setAttribute("aria-activedescendant", "cmdk-" + (S.staff.ci || 0)); const a = $("#cmdk-" + (S.staff.ci || 0)); if (a) a.scrollIntoView({ block: "nearest" }); }
function cmdkRun(i) { const it = cmdkList[i]; if (!it) return; S.staff.cmdk = false; it.run(); if (S.staff.cmdk === false && S.mode === "staff") render(); }
function openOrder(id) {
  const o = (S.staff.list ? S.staff.list.orders : []).find(x => x.id === id); if (!o) return;
  const g = deskGroups(S.staff.list), tab = Object.keys(g).find(k => g[k].some(x => x.id === id)) || "done";
  S.staff.tab = tab; S.staff.status = ""; S.staff.q = ""; loadDeskOrder(id);
  setTimeout(() => { const b = document.querySelector(`[data-sel="${id}"]`); if (b) b.scrollIntoView({ block: "nearest" }); }, 0);
}
/* Desk: the journal. The daily routine (a post a day, customer stories, the week in review), the next 7 days, the editor and every post */
const jAddDays = (iso, n) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const jStage = (p, today) => p.status === "draft" ? ["gen", "Draft"] : p.date > today ? ["warn", "Scheduled"] : ["ok", "Published"];
const jStars = n => `<span class="jstars" aria-label="${n} out of 5">${"★".repeat(n)}<span aria-hidden="true">${"★".repeat(5 - n)}</span></span>`;
function journalState(d) {
  const today = jToday(), posts = (d.posts || J.merge([])).filter(p => p.status !== "hidden");
  const stories = (d.requests || []).filter(r => r.type === "experience");
  return { today, posts, stories, fresh: stories.filter(r => r.status === "new"),
    todayDone: posts.some(p => p.date === today && p.status === "published"),
    weekDone: posts.some(p => p.kind === "week" && p.status === "published" && p.date > jAddDays(today, -7) && p.date <= today) };
}
function journalEditor() {
  const e = S.staff.jedit;
  if (!e) return "";
  return `<form class="f panel jeditor" id="jform" novalidate aria-labelledby="jform-h">
    <div class="jeditor-top"><h2 class="h3" id="jform-h">${e.id ? "Edit post" : e.kind === "week" ? "Week in review (draft from this week's orders)" : e.story ? "Customer story" : "New post"}</h2><button class="linkbtn" type="button" data-jcancel>Cancel</button></div>
    ${e.kind === "week" && !e.id ? `<div class="notice info small"><span>The figures come from this week's orders: counts only, no names or medicines. Check them, then replace the line in brackets with a note from the counter.</span></div>` : ""}
    ${e.story ? `<div class="notice info small"><span>The customer agreed to share this with their first name and town. Keep their words; trim anything that identifies them further.</span></div>` : ""}
    <div class="row2"><label for="jtitle">Title<input id="jtitle" required maxlength="140" value="${esc(e.title || "")}"></label>
      <label for="jkind">Type<select id="jkind">${Object.entries(J.KINDS).map(([k, v]) => `<option value="${k}"${(e.kind || "diary") === k ? " selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label></div>
    <div class="row2"><label for="jdate">Publish on<span class="hint">A later date schedules it. Posts go live that day (Nigeria time).</span><input id="jdate" type="date" required value="${esc(e.date || jToday())}"></label>
      <label for="jauthor">Written by<input id="jauthor" maxlength="60" value="${esc(e.author || S.staff.name || "")}"></label></div>
    <label for="jbody">Post<span class="hint">Leave a blank line between paragraphs. <code>## </code> starts a subheading, <code>- </code> a list item, <code>**bold**</code>, and <code>[words](/products/otc)</code> makes a link. Never name a customer or their medicines without their permission.</span><textarea id="jbody" rows="14" required>${esc(e.body || "")}</textarea></label>
    <div class="actions"><button class="btn btn-primary" type="button" data-jsave="published">${icon("check", "ic sm")} Publish</button><button class="btn btn-ghost" type="button" data-jsave="draft">Save as draft</button></div>
  </form>`;
}
function journalPanel(d) {
  const st = S.staff, j = journalState(d), today = j.today;
  const days = [...Array(7)].map((_, i) => jAddDays(today, i));
  const dayPosts = iso => j.posts.filter(p => p.date === iso);
  const todo = (done, label, note, btn) => `<li class="${done ? "done" : ""}"><span class="jtick" aria-hidden="true">${done ? icon("check", "ic sm") : ""}</span><div><b>${label}</b><span class="small muted">${note}</span></div>${btn || ""}<span class="sr">${done ? "(done)" : "(to do)"}</span></li>`;
  const routine = `<section class="panel jroutine" aria-labelledby="jr-h"><h2 class="h3" id="jr-h">Today's routine · ${jDate(today, { weekday: "long", year: undefined })}</h2>
    <ol class="jtodo">
      ${todo(j.todayDone, "Post today's note", j.todayDone ? "Today's post is live on the journal." : "What came in, what customers asked about, anything to know before ordering.", j.todayDone ? "" : `<button class="btn btn-primary btn-sm" type="button" data-jnew="${today}">Write today's post</button>`)}
      ${todo(!j.fresh.length, "Read customer experiences", j.fresh.length ? `${j.fresh.length} new, below. Publish the ones customers agreed to share.` : "Nothing new.", "")}
      ${todo(j.weekDone, "Week in review", j.weekDone ? "This week's review is published." : "Once a week: the orders and deliveries in numbers, drafted for you.", j.weekDone ? "" : `<button class="btn btn-ghost btn-sm" type="button" data-jweek>Draft from this week's orders</button>`)}
    </ol></section>`;
  const plan = `<section class="jweek" aria-labelledby="jw-h"><h2 class="h3 ov-sub" id="jw-h">The next 7 days</h2>
    <ol class="jdays">${days.map((iso, i) => { const ps = dayPosts(iso); return `<li class="jday${ps.some(p => p.status === "published") ? " has" : ""}${i === 0 ? " today" : ""}"><p class="jday-name">${i === 0 ? "Today" : jDate(iso, { weekday: "short", month: "short", year: undefined })}</p>
      ${ps.map(p => { const [c, l] = jStage(p, today); return `<button type="button" class="jday-post" data-jedit="${esc(p.id)}"><span class="tag ${c}">${l}</span><span>${esc(p.title)}</span></button>`; }).join("")}
      ${ps.length ? "" : `<button type="button" class="linkbtn small" data-jnew="${iso}">+ Plan a post</button>`}</li>`; }).join("")}</ol></section>`;
  const stories = j.fresh.length ? `<section aria-labelledby="js-h"><h2 class="h3 ov-sub" id="js-h">New customer experiences</h2><div class="requests">${j.fresh.map(r => `<article class="panel req"><div class="top">${jStars(r.rating)}<span class="small muted">${stamp(r.createdAt)}</span></div>
      <div class="small"><b>${esc(r.name)}</b>${r.town ? ` · ${esc(r.town)}` : ""}${r.order ? ` · <button class="linkbtn mono" type="button" data-openorder="${esc(r.order)}">${esc(r.order)}</button>` : ""}</div>
      <p class="small" style="white-space:pre-line">${esc(r.message)}</p>
      <div class="req-foot">${r.publish ? `<span class="tag ok">May be shared</span><button class="btn btn-secondary btn-sm" type="button" data-jstory="${esc(r.id)}">${icon("pen", "ic sm")} Write up as a story</button>` : `<span class="tag gen">Private</span>`}<button class="linkbtn" type="button" data-req="${esc(r.id)}" data-st="done">Mark as read</button></div></article>`).join("")}</div></section>` : "";
  const rows = j.posts.slice().sort((a, b) => b.date.localeCompare(a.date)).map(p => { const [c, l] = jStage(p, today); return `<tr><td class="mono small">${esc(p.date)}</td><td>${p.status === "published" && p.date <= today ? link("/journal/" + p.id, esc(p.title)) : esc(p.title)}</td><td class="small">${esc(jKind(p).name)}</td><td><span class="tag ${c}">${l}</span></td>
    <td class="jrow-btns"><button class="btn btn-ghost btn-sm" type="button" data-jedit="${esc(p.id)}">Edit</button><button class="linkbtn small" type="button" data-jhide="${esc(p.id)}">Remove</button></td></tr>`; }).join("");
  return `<div class="jdesk">
    <div class="jdesk-top">${routine}${plan}</div>
    ${journalEditor()}
    ${st.jedit ? "" : `<div class="jdesk-new"><button class="btn btn-primary" type="button" data-jnew="${today}">${icon("pen", "ic sm")} New post</button><a class="btn btn-ghost" href="/journal" data-link>View the journal</a></div>`}
    ${stories}
    <section aria-labelledby="jp-h"><h2 class="h3 ov-sub" id="jp-h">All posts</h2><div class="panel jtable-wrap"><table class="jtable"><thead><tr><th scope="col">Date</th><th scope="col">Title</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div></section>
  </div>`;
}
function journalOpen(post) {
  S.staff.jedit = post; render.fresh = true; render();
  const f = $("#jtitle"); if (f) { f.closest("form").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); f.focus({ preventScroll: true }); }
}
function journalStory(id) {
  const r = (S.staff.list.requests || []).find(x => x.id === id); if (!r) return;
  const first = String(r.message).split(/(?<=[.!?])\s/)[0].slice(0, 90).trim();
  journalOpen({ kind: "story", date: jToday(), author: S.staff.name, story: r.id, title: `“${first}”`,
    body: `${r.message.trim()}\n\n— ${r.name}${r.town ? `, ${r.town}` : ""}${r.rating ? `, who rated us ${r.rating} out of 5` : ""}` });
}
async function journalCall(b, btn) {
  if (btn) btn.disabled = true;
  try { return await api.journalAct(S.staff.token, Object.assign({ by: S.staff.name }, b)); }
  catch (e) { if (e.status === 401) signOut(); else toast(e.message); return null; }
  finally { if (btn) btn.disabled = false; }
}
async function journalSave(status, btn) {
  const st = S.staff, f = $("#jform"); if (!f || !f.reportValidity()) return;
  const v = id => ($("#" + id) || {}).value || "";
  const r = await journalCall({ action: "journal-save", post: { id: st.jedit.id || "", story: st.jedit.story || "", title: v("jtitle"), kind: v("jkind"), date: v("jdate"), author: v("jauthor"), body: v("jbody"), status } }, btn);
  if (!r) return;
  st.list.posts = r.posts; st.jedit = null; S.journal.posts = null; render.fresh = true;
  toast(status === "draft" ? "Saved as a draft. Only staff can see it." : r.post.date > jToday() ? `Scheduled for ${jDate(r.post.date)}.` : "Published on the journal.");
  if (r.post.story) await loadDesk(true); else render();
}
async function journalHide(id, btn) {
  if (!confirm("Remove this post from the journal?")) return;
  const r = await journalCall({ action: "journal-hide", id }, btn);
  if (r) { S.staff.list.posts = r.posts; S.journal.posts = null; toast("Post removed."); render(); }
}
async function journalWeek(btn) {
  const r = await journalCall({ action: "journal-week" }, btn);
  if (r) journalOpen(Object.assign({ author: S.staff.name }, r.draft));
}
/* Design preview: posts kept in memory, like the demo orders */
const jDemo = [];
function demoJournal(b) {
  const done = v => new Promise(ok => setTimeout(() => ok(v), 200));
  if (b.action === "journal-week") return demo.weekDraft();
  const all = J.merge(jDemo), put = p => { const i = jDemo.findIndex(x => x.id === p.id); if (i >= 0) jDemo[i] = p; else jDemo.push(p); };
  if (b.action === "journal-hide") { put(Object.assign({}, all.find(x => x.id === b.id), { status: "hidden" })); return done({ posts: J.merge(jDemo) }); }
  const p = b.post;
  if (!p.title.trim()) return Promise.reject(new Error("Give the post a title."));
  if (p.body.trim().length < 20) return Promise.reject(new Error("Write a little more before saving."));
  let id = p.id;
  if (!id) { const base = J.slug(p.title) || "post"; id = base; for (let n = 2; all.some(x => x.id === id); n++) id = `${base}-${n}`; }
  const post = Object.assign({}, p, { id, title: p.title.trim(), body: p.body.trim(), author: p.author || B.name, createdAt: new Date().toISOString() });
  put(post);
  return done({ post, posts: J.merge(jDemo) });
}

/* ---------- Team: staff accounts (admins only). Each person signs in with their own username; there's no public sign-up ---------- */
const ROLE_INFO = [["staff", "Shop staff", "Packing, deliveries, messages, stock, supply and the journal. Can't make prescription decisions."],
  ["pharmacist", "Pharmacist", "The whole desk, including approving prescriptions."],
  ["admin", "Admin", "Everything, plus this Team page: adding staff and setting passwords."],
  ["till", "Till", "The till (/pos) only: counter sales, receiving stock and customer records."],
  ["rider", "Rider", "The rider page only (/rider): deliveries, directions and delivery codes."]];
const isAdmin = () => !!(S.staff.list && S.staff.list.me && S.staff.list.me.role === "admin") || (DEMO && !!S.staff.token);
const deskNav = () => DESK_NAV.filter(([g]) => g !== "Admin" || isAdmin());
function teamStatus(a) {
  return !a.active ? ["bad", "Switched off"] : !a.ready ? ["warn", "Needs a password"] : a.mustChange ? ["gen", "Waiting for first sign-in"] : ["ok", "Active"];
}
function teamPanel(d) {
  const st = S.staff, list = d.team || [], me = d.me || {}, shown = st.teamPw;
  const roleSel = a => `<label class="sr" for="tr-${esc(a.id)}">Role for ${esc(a.name)}</label><select id="tr-${esc(a.id)}" data-teamrole="${esc(a.id)}">${ROLE_INFO.map(([k, l]) => `<option value="${k}"${a.role === k ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  const rows = list.map(a => { const [c, l] = teamStatus(a), self = me.id && me.id === a.id; return `<tr><td><b>${esc(a.name)}</b>${self ? ` <span class="small muted">(you)</span>` : ""}</td><td class="mono small">${esc(a.username)}</td><td>${self ? esc(a.roleLabel) : roleSel(a)}</td><td><span class="tag ${c}">${l}</span></td><td class="small muted">${a.lastLogin ? stamp(a.lastLogin) : "Never"}</td>
    <td class="jrow-btns"><button class="btn btn-ghost btn-sm" type="button" data-teampw="${esc(a.id)}">${a.ready ? "Reset password" : "Set password"}</button>${self ? "" : `<button class="linkbtn small" type="button" data-teamactive="${esc(a.id)}" data-on="${a.active ? "" : "1"}">${a.active ? "Switch off" : "Switch on"}</button><button class="linkbtn small danger" type="button" data-teamremove="${esc(a.id)}">Remove</button>`}</td></tr>`; }).join("");
  return `<div class="team">
    ${shown ? `<div class="notice ok team-pw" role="status"><b>${shown.for ? `${esc(shown.for.name)} can now sign in` : "One-time password ready"}</b>
      <span>Username <b class="mono">${esc(shown.for ? shown.for.username : "")}</b> · one-time password <b class="mono team-code">${esc(shown.password)}</b></span>
      <span>Give it to them in person or by phone, not in a group chat. They choose their own password the first time they sign in. It won't be shown again.</span>
      <div class="team-pw-btns"><button class="btn btn-secondary btn-sm" type="button" data-teamcopy>Copy</button><button class="linkbtn" type="button" data-teamdone>Done</button></div></div>` : ""}
    <section class="panel team-list" aria-labelledby="tl-h"><div class="team-head"><h2 class="h3" id="tl-h">Staff accounts</h2><p class="small muted">Only an admin can add people. Switching someone off signs them out straight away.</p></div>
      <div class="jtable-wrap"><table class="jtable"><thead><tr><th scope="col">Name</th><th scope="col">Username</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">No accounts yet.</td></tr>`}</tbody></table></div></section>
    <div class="team-grid">
      <form class="f panel" id="teamform" novalidate aria-labelledby="ta-h"><h2 class="h3" id="ta-h">${icon("users", "ic")} Add a member of staff</h2>
        <div class="row2"><label for="tm-name">Full name<input id="tm-name" required maxlength="60" autocomplete="off"></label>
          <label for="tm-user">Username<span class="hint">Letters and numbers. Leave empty to use their first name.</span><input id="tm-user" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" class="mono"></label></div>
        <label for="tm-role">Role<select id="tm-role">${ROLE_INFO.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
        <button class="btn btn-primary" type="submit">Create account</button></form>
      <section class="panel team-roles" aria-labelledby="tr-h"><h2 class="h3" id="tr-h">What each role can do</h2><dl class="kv">${ROLE_INFO.map(([, l, t]) => `<dt>${l}</dt><dd>${t}</dd>`).join("")}</dl>
        <p class="small muted">${me.master ? "You're signed in with the master password. Give yourself an admin account too, so the record shows your name." : "The owner can always sign in with the master password (STAFF_PASSWORD) to recover access."}</p></section>
    </div>
  </div>`;
}
async function teamCall(b, btn, done) {
  if (btn) btn.disabled = true;
  try {
    const r = await api.teamAct(S.staff.token, b);
    S.staff.list.team = r.team; if (r.password) S.staff.teamPw = { password: r.password, for: r.for };
    if (done) toast(done);
    render.fresh = true; render();
    return r;
  } catch (e) { if (e.status === 401) signOut(); else toast(e.message); }
  finally { if (btn && document.contains(btn)) btn.disabled = false; }
}
/* Design preview: a pretend team, nothing is saved */
const demoTeamList = [{ id: "starter-ogwe", name: "Ogwe", username: "ogwe", role: "staff", roleLabel: "Shop staff", active: true, ready: false }, { id: "starter-kanny", name: "Kanny", username: "kanny", role: "staff", roleLabel: "Shop staff", active: true, ready: false }];
function demoTeam(b) {
  const L = demoTeamList, a = L.find(x => x.id === b.id), label = k => (ROLE_INFO.find(r => r[0] === k) || [])[1];
  let password = "";
  if (b.action === "team-save" && a) Object.assign(a, { name: b.name, role: b.role, roleLabel: label(b.role) });
  else if (b.action === "team-save") { const u = String(b.username || b.name.split(/\s+/)[0]).toLowerCase().replace(/[^a-z0-9._-]/g, ""); if (L.some(x => x.username === u)) return Promise.reject(new Error(`The username "${u}" is already taken.`)); L.push({ id: "U" + Date.now(), name: b.name, username: u, role: b.role, roleLabel: label(b.role), active: true, ready: true, mustChange: true }); password = "demo2-pass7"; }
  else if (b.action === "team-password") { Object.assign(a, { ready: true, mustChange: true }); password = "demo2-pass7"; }
  else if (b.action === "team-active") a.active = !!b.active;
  else if (b.action === "team-remove") L.splice(L.indexOf(a), 1);
  const who = b.action === "team-save" && !a ? L[L.length - 1] : a;
  return new Promise(ok => setTimeout(() => ok({ team: L.map(x => Object.assign({}, x)), password, for: password ? who : null }), 200));
}
function pwForm(forced) {
  const me = (S.staff.list && S.staff.list.me) || {};
  return `<form class="f panel pwform" id="pwform" novalidate aria-labelledby="pw-h"><h2 class="h3" id="pw-h">${forced ? `Welcome, ${esc(me.name || "")}. Choose your own password` : "Change my password"}</h2>
    ${forced ? `<p class="small muted">You signed in with a one-time password. Choose a password only you know before using the desk.</p>` : ""}
    <label for="pw-cur">${forced ? "One-time password" : "Current password"}<input id="pw-cur" type="password" required autocomplete="current-password"></label>
    <div class="row2"><label for="pw-new">New password<span class="hint">At least 8 characters.</span><input id="pw-new" type="password" required minlength="8" autocomplete="new-password"></label>
      <label for="pw-new2">New password again<input id="pw-new2" type="password" required minlength="8" autocomplete="new-password"></label></div>
    <div class="actions"><button class="btn btn-primary" type="submit">Save password</button>${forced ? `<button class="linkbtn" type="button" id="pw-out">Sign out</button>` : `<button class="linkbtn" type="button" data-pwclose>Cancel</button>`}</div></form>`;
}

/* ---------- Supply: shortages, purchase orders to wholesalers, suppliers ---------- */
const shortCount = d => new Set([...(d.out || []), ...(d.low || []), ...P.filter(p => p.outInData).map(p => p.id)]).size;
async function loadSupply(silent) {
  const st = S.staff; if (!st.token) return;
  try { st.supply = DEMO ? { shortages: [], suppliers: [], pos: [], overdue: [], email: false, sms: false } : await call("staff/orders?view=supply", { token: st.token }); st.supplyErr = ""; }
  catch (e) { if (e.status === 401) return signOut(); st.supplyErr = e.message; }
  if (S.mode === "staff" && ["supply", "overview"].includes(st.tab)) render();
}
async function supplyPost(body, btn) {
  if (btn) btn.disabled = true;
  try { const r = await call("staff/orders", { method: "POST", body: Object.assign({ by: S.staff.name }, body), token: S.staff.token }); if (r.shortages) S.staff.supply = r; return r; }
  catch (e) { if (e.status === 401) signOut(); else toast(e.message); return null; }
  finally { if (btn) btn.disabled = false; }
}
async function setLowStock(id, low, btn) {
  const r = await supplyPost({ action: "stock-low", id, low }, btn);
  if (r) { S.staff.list.low = r.low; toast(low ? `${prod(id).name} marked running low. The supply manager has been told.` : `${prod(id).name} is no longer marked low.`); render(); }
}
async function supplierCall(body, btn, msg, close) {
  const r = await supplyPost(body, btn);
  if (r) { if (close) S.staff.editSup = null; toast(msg); render.fresh = true; render(); }
}
async function createPO(btn) {
  const st = S.staff, sh = (st.supply || {}).shortages || [], sel = st.shsel || {};
  const lines = sh.filter(x => sel[x.id]).map(x => ({ id: x.id, qty: Number(($("#shq-" + x.id) || {}).value || 0) }));
  const supplier = ($("#po-sup") || {}).value || "";
  if (!lines.length) return toast("Tick the items to order.");
  if (!supplier) return toast("Choose a wholesaler.");
  const r = await supplyPost({ action: "po-create", supplier, lines, note: ($("#po-note") || {}).value || "" }, btn);
  if (r) { st.shsel = {}; st.sview = "pos"; st.openPo = r.po.id; toast(`Purchase order ${r.po.id} created. Send it to ${r.po.supplierName} next.`); render.fresh = true; render(); }
}
function poText(po) {
  return [`Purchase order ${po.id} from ${B.companyName || B.name}`, ...po.lines.map(l => `• ${l.qty} × ${l.name}${l.pack ? ` (${l.pack})` : ""}`), po.note ? `Note: ${po.note}` : "",
    `Deliver to: ${[B.address, B.city, B.state].filter(has).join(", ")}`, `Contact: ${[B.phone, B.email].filter(has).join(" · ")}`, "Please confirm availability, price and delivery date. Thank you."].filter(Boolean).join("\n");
}
async function poAction(act, extra, btn) {
  const st = S.staff, po = ((st.supply || {}).pos || []).find(x => x.id === st.openPo); if (!po) return;
  const sup = ((st.supply || {}).suppliers || []).find(x => x.id === po.supplier) || {};
  if (extra.via === "copy") { try { await navigator.clipboard.writeText(poText(po)); toast("Order copied. Paste it into a message to the wholesaler."); } catch (e) { toast("Couldn't copy on this device."); } return; }
  if (extra.via === "whatsapp") { const link = waTo(sup.whatsapp || sup.phone, poText(po)); if (!link) return toast("Add a WhatsApp or phone number for this wholesaler first."); window.open(link, "_blank", "noopener"); }
  const r = await supplyPost(Object.assign({ action: "po-update", id: po.id, po: act }, extra), btn);
  if (r) toast({ send: extra.via === "email" ? `Emailed to ${sup.email}.` : "Marked as sent.", confirmed: "Marked as confirmed.", received: "Received. The items are back in stock.", cancel: "Purchase order cancelled.", "": "Delivery date saved." }[act] || "Saved.");
  if (r && act === "received") await loadDesk(true);
  render();
}
function supplyPanel() {
  const st = S.staff, sp = st.supply, view = st.sview || "short";
  if (!sp) return `<section class="panel supply"><p class="muted">${st.supplyErr ? esc(st.supplyErr) : "Loading supply…"}</p></section>`;
  const toOrder = sp.shortages.filter(x => !x.onOrder.length), open = sp.pos.filter(p => ["draft", "sent", "confirmed"].includes(p.status));
  const out = sp.shortages.filter(x => x.state === "out").length, low = sp.shortages.length - out;
  const waiting = sp.shortages.reduce((t, x) => t + x.waiting, 0), late = sp.overdue.length;
  const fact = (sv, f, label, value, note, hot) => `<li><button type="button" class="fact${hot ? " hot" : ""}" data-sview="${sv}"${f ? ` data-shf="${f}"` : ""}><span class="fact-label">${label}</span><b>${value}</b><span class="fact-note">${note}</span></button></li>`;
  const tile = (sv, label, value, extra) => `<button type="button" class="flow-tile" data-sview="${sv}"${extra || ""}><b>${value}</b><span>${label}</span></button>`;
  const busiest = sp.suppliers.map(w => ({ w, n: open.filter(p => p.supplier === w.id).length })).sort((a, b) => b.n - a.n || a.w.name.localeCompare(b.w.name)).slice(0, 4);
  const nav = [["short", "Shortages", toOrder.length, toOrder.length > 0], ["pos", "Purchase orders", open.length, late > 0], ["suppliers", "Wholesalers", sp.suppliers.length, false]];
  const step = (i, f, label, n, note, hot) => `<li><button type="button" class="step${hot ? " hot" : ""}${n ? " live" : ""}" data-sview="pos" data-pof="${f}"><span class="step-n" aria-hidden="true">${i}</span><span class="step-label">${label}</span><b>${n}</b><span class="fact-note">${note}</span></button></li>`;
  const by = s => sp.pos.filter(p => p.status === s).length, recent = sp.pos.filter(p => p.status === "received" && Date.now() - Date.parse(p.receivedAt || p.createdAt) < 30 * 864e5).length;
  return `<section class="supply" aria-label="Supply console">
    <div class="sup-hero">
      <ul class="dk-facts" aria-label="Supply figures">
        ${fact("short", "open", "To order", toOrder.length, toOrder.length ? "short and not on order" : "nothing to order", toOrder.length > 0)}
        ${fact("short", "out", "Out of stock", out, out ? "can't be ordered online" : "none", out > 0)}
        ${fact("short", "low", "Running low", low, low ? "order before it runs out" : "none", false)}
        ${fact("short", "", "Customers waiting", waiting, waiting ? "asked to be told when back" : "nobody waiting", waiting > 0)}
        ${fact("pos", "", "Open orders", open.length, open.length ? "with wholesalers" : "none open", false)}
        ${fact("pos", "late", "Late", late, late ? "past due or unconfirmed" : "all on time", late > 0)}
      </ul>
      <figure class="dk-flow" aria-labelledby="sflow-h">
        <h2 id="sflow-h" class="h3 ov-sub">Supply chain</h2>
        <div class="flow-row" style="grid-template-columns:repeat(${Math.max(1, busiest.length)},minmax(0,1fr))">${busiest.length ? busiest.map(({ w, n }) => tile("suppliers", esc(w.name.replace(/\s+(Pharmaceuticals?|LTD|Ltd|Limited)\b.*$/i, "")), n, ` title="${esc(w.name)}: ${n} open order${n === 1 ? "" : "s"}"`)).join("") : tile("suppliers", "Add a wholesaler", "+")}</div>
        <svg class="flow-lines" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="${(busiest.length ? busiest : [0]).map((_, i, a) => { const x = (i + 0.5) * 100 / a.length; return `M${x} 0 C${x} 22 50 18 50 40`; }).join("")}"/></svg>
        <div class="flow-core"><span>Synako stock</span><b>${sp.shortages.length}</b><span>item${sp.shortages.length === 1 ? "" : "s"} short · ${open.length} on order</span></div>
        <svg class="flow-lines" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M50 0 C50 22 30 18 30 40M50 0 C50 22 70 18 70 40"/></svg>
        <div class="flow-row flow-out">${tile("short", "Customers waiting", waiting)}${tile("pos", "Received, 30 days", recent, ' data-pof="received"')}</div>
        <figcaption class="sr">Wholesalers with open purchase orders feed Synako's stock; ${sp.shortages.length} items are short and ${waiting} customers are waiting.</figcaption>
      </figure>
    </div>
    <section class="ov-field" aria-labelledby="popipe-h">
      <div class="ov-field-head"><h2 id="popipe-h" class="h3">Purchase order pipeline</h2><p class="small">Each order moves left to right. Select a stage to see its orders.</p></div>
      <ol class="dk-steps">
        ${step(1, "draft", "Draft", by("draft"), "not sent yet", by("draft") > 0)}
        ${step(2, "sent", "Sent to wholesaler", by("sent"), late ? `${late} late` : "awaiting reply", late > 0)}
        ${step(3, "confirmed", "Confirmed", by("confirmed"), "on the way", false)}
        ${step(4, "received", "Received", recent, "last 30 days · back in stock", false)}
      </ol>
    </section>
    <div class="seg" role="tablist" aria-label="Supply views">${nav.map(([k, l, n, hot]) => `<button type="button" role="tab" id="sv-${k}" aria-controls="sv-panel" data-sview="${k}" aria-selected="${view === k}">${l} <span class="count${hot ? " warn" : ""}">${n}</span></button>`).join("")}</div>
    <div id="sv-panel" role="tabpanel" aria-labelledby="sv-${view}">${view === "short" ? shortagesView(sp) : view === "pos" ? posView(sp) : suppliersView(sp)}</div>
  </section>`;
}
const SH_COLS = [["name", "Item"], ["state", "Status"], ["waiting", "Waiting"], ["sold7", "Sold 7 days"]];
function shortagesView(sp) {
  const st = S.staff, sel = st.shsel || {}, f = st.shf || "", q = norm(st.shq || ""), sort = st.shsort || { k: "", dir: 1 };
  if (!sp.shortages.length) return `<div class="panel empty-state">${icon("check", "ic big")}<p><b>Nothing is short right now</b></p><p class="muted small">When staff mark items as running low or out of stock in the Stock section, they appear here to order.</p></div>`;
  const suggest = x => Math.max(10, Math.ceil((x.sold7 * 2 + x.waiting) / 5) * 5);
  const counts = { "": sp.shortages.length, open: sp.shortages.filter(x => !x.onOrder.length).length, out: sp.shortages.filter(x => x.state === "out").length, low: sp.shortages.filter(x => x.state === "low").length };
  let rows = sp.shortages.filter(x => (!f || (f === "open" ? !x.onOrder.length : x.state === f)) && (!q || norm(x.name + " " + x.pack).includes(q)));
  if (sort.k) rows = rows.slice().sort((a, b) => (sort.k === "name" ? a.name.localeCompare(b.name) : sort.k === "state" ? (a.state === "out" ? 0 : 1) - (b.state === "out" ? 0 : 1) : (a[sort.k] - b[sort.k])) * sort.dir);
  const picked = sp.shortages.filter(x => sel[x.id]), allOn = rows.length && rows.every(x => sel[x.id]);
  const chosen = st.poSup && sp.suppliers.some(w => w.id === st.poSup) ? st.poSup : "";
  const lead = (sp.suppliers.find(w => w.id === chosen) || {}).leadDays;
  const th = ([k, l]) => `<th scope="col" aria-sort="${sort.k === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" data-shsort="${k}">${l}<span aria-hidden="true">${sort.k === k ? (sort.dir > 0 ? " ↑" : " ↓") : ""}</span></button></th>`;
  return `<div class="panel dtable-wrap">
    <div class="dt-tools">
      <div class="chips" role="group" aria-label="Filter shortages">${[["", "All"], ["open", "Not on order"], ["out", "Out of stock"], ["low", "Running low"]].map(([k, l]) => `<button type="button" class="chip" data-shf="${k}" aria-pressed="${f === k}">${l} <span class="count">${counts[k]}</span></button>`).join("")}</div>
      <label class="dt-search"><span class="sr">Search shortages</span>${icon("search", "ic sm")}<input id="shq" type="search" placeholder="Search items" value="${esc(st.shq || "")}" autocomplete="off"></label>
    </div>
    <table class="dtable">
      <caption class="sr">Items short, ${rows.length} shown. Tick items, choose a wholesaler and create a purchase order.</caption>
      <thead><tr><th scope="col" class="c-check"><input type="checkbox" id="sh-all" ${allOn ? "checked" : ""} aria-label="Select all shown items"></th>${SH_COLS.map(th).join("")}<th scope="col">On order</th><th scope="col" class="c-num">Order qty</th></tr></thead>
      <tbody>${rows.length ? rows.map(x => `<tr class="${sel[x.id] ? "on" : ""}${x.onOrder.length ? " ordered" : ""}">
        <td class="c-check"><input type="checkbox" id="sh-${esc(x.id)}" data-shsel="${esc(x.id)}" ${sel[x.id] ? "checked" : ""} aria-label="Select ${esc(x.name)}"></td>
        <td data-label="Item"><label for="sh-${esc(x.id)}"><b>${esc(x.name)}</b> <span class="muted small">${esc(x.pack)}</span></label></td>
        <td data-label="Status">${x.state === "out" ? `<span class="tag bad">Out of stock</span>` : `<span class="tag warn">Running low</span>`}</td>
        <td data-label="Waiting" class="c-num">${x.waiting || "–"}</td>
        <td data-label="Sold 7 days" class="c-num">${x.sold7 || "–"}</td>
        <td data-label="On order">${x.onOrder.length ? x.onOrder.map(o => `<span class="small ok-text">${o.qty} · ${esc(o.po)} <span class="muted">(${esc(o.status)})</span></span>`).join("<br>") : `<span class="muted small">Not ordered</span>`}</td>
        <td data-label="Order qty" class="c-num"><input class="qty-in" id="shq-${esc(x.id)}" type="number" min="1" step="1" inputmode="numeric" value="${suggest(x)}" aria-label="Quantity of ${esc(x.name)} to order"></td>
      </tr>`).join("") : `<tr><td colspan="7" class="muted small">No items match. <button class="linkbtn" type="button" data-shf="">Show all</button></td></tr>`}</tbody>
    </table>
    <div class="po-bar${picked.length ? " live" : ""}" role="region" aria-label="New purchase order">
      <p class="po-bar-count"><b>${picked.length}</b> item${picked.length === 1 ? "" : "s"} selected</p>
      ${sp.suppliers.length ? `<label for="po-sup"><span>Wholesaler</span><select id="po-sup"><option value="">Choose…</option>${sp.suppliers.map(w => `<option value="${esc(w.id)}"${w.id === chosen ? " selected" : ""}>${esc(w.name)}${w.leadDays ? ` · ${w.leadDays} day${w.leadDays === 1 ? "" : "s"}` : ""}</option>`).join("")}</select></label>
      <label for="po-note"><span>Note${lead ? ` · due about ${new Date(Date.now() + lead * 864e5).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</span><input id="po-note" placeholder="Optional, e.g. deliver before Friday"></label>
      <button class="btn btn-primary" type="button" data-pocreate ${picked.length ? "" : "disabled"}>Create purchase order</button>`
      : `<p class="small">Add your wholesalers first. <button class="linkbtn" type="button" data-supedit="">Add a wholesaler</button></p>`}
    </div>
  </div>`;
}
const PO_TAG = { draft: "gen", sent: "warn", confirmed: "otc", received: "ok", cancelled: "bad" };
function poCsv() {
  const pos = ((S.staff.supply || {}).pos || []), q = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  const rows = [["PO", "Wholesaler", "Status", "Created", "Expected", "Item", "Pack", "Quantity"]].concat(pos.flatMap(p => p.lines.map(l => [p.id, p.supplierName, p.status, p.createdAt.slice(0, 10), p.expected || "", l.name, l.pack, l.qty])));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = `synako-purchase-orders-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function posView(sp) {
  const st = S.staff, late = new Set(sp.overdue), f = st.pof || "";
  if (!sp.pos.length) return `<div class="panel empty-state">${icon("box", "ic big")}<p><b>No purchase orders yet</b></p><p class="muted small">Create one from the Shortages view.</p><button class="btn btn-primary btn-sm" type="button" data-sview="short">Go to shortages</button></div>`;
  const keep = p => !f || (f === "open" ? ["draft", "sent", "confirmed"].includes(p.status) : f === "late" ? late.has(p.id) : p.status === f);
  const list = sp.pos.filter(keep);
  const chips = [["", "All"], ["open", "Open"], ["late", "Late"], ["draft", "Draft"], ["sent", "Sent"], ["confirmed", "Confirmed"], ["received", "Received"], ["cancelled", "Cancelled"]];
  return `<div class="dt-tools"><div class="chips" role="group" aria-label="Filter purchase orders">${chips.map(([k, l]) => `<button type="button" class="chip" data-pof="${k}" aria-pressed="${f === k}">${l} <span class="count">${sp.pos.filter(p => !k || (k === "open" ? ["draft", "sent", "confirmed"].includes(p.status) : k === "late" ? late.has(p.id) : p.status === k)).length}</span></button>`).join("")}</div>
    <button class="btn btn-ghost btn-sm" type="button" data-pocsv>${icon("download", "ic sm")} Download (CSV)</button></div>
    <div class="po-list">${list.length ? list.map(po => {
    const sup = sp.suppliers.find(x => x.id === po.supplier) || {}, isOpen = st.openPo === po.id, closed = ["received", "cancelled"].includes(po.status);
    const units = po.lines.reduce((t, l) => t + l.qty, 0);
    return `<article class="panel po${late.has(po.id) ? " late" : ""}">
      <button type="button" class="po-top" data-poopen="${esc(po.id)}" aria-expanded="${isOpen}" aria-controls="po-${esc(po.id)}"><b class="mono">${esc(po.id)}</b><span class="po-sup">${esc(po.supplierName)}</span><span class="tag ${PO_TAG[po.status]}">${esc(po.status)}</span>${late.has(po.id) ? `<span class="tag bad">Late</span>` : ""}<span class="small muted po-meta">${po.lines.length} line${po.lines.length === 1 ? "" : "s"} · ${units} units · ${stamp(po.createdAt)}${po.expected ? ` · due ${esc(po.expected)}` : ""}</span><span class="po-caret" aria-hidden="true">${isOpen ? "−" : "+"}</span></button>
      ${isOpen ? `<div class="po-body" id="po-${esc(po.id)}">
        <table class="dtable compact"><caption class="sr">Lines on ${esc(po.id)}</caption><thead><tr><th scope="col">Item</th><th scope="col">Pack</th><th scope="col" class="c-num">Quantity</th></tr></thead>
          <tbody>${po.lines.map(l => `<tr><td data-label="Item">${esc(l.name)}</td><td data-label="Pack" class="muted">${esc(l.pack)}</td><td data-label="Quantity" class="c-num"><b>${l.qty}</b></td></tr>`).join("")}</tbody></table>
        ${po.note ? `<p class="small"><b>Note:</b> ${esc(po.note)}</p>` : ""}
        ${closed ? "" : `<div class="po-actions" role="group" aria-label="Send ${esc(po.id)}">
          ${sup.email ? `<button class="btn btn-sm btn-primary" type="button" data-posend="email">${icon("chat", "ic sm")} Email to ${esc(sup.name)}</button>` : ""}
          ${sup.whatsapp || sup.phone ? `<button class="btn btn-sm ${sup.email ? "btn-ghost" : "btn-primary"}" type="button" data-posend="whatsapp">${icon("chat", "ic sm")} Send on WhatsApp</button>` : ""}
          ${sup.phone ? `<a class="btn btn-sm btn-ghost" href="tel:${esc(sup.phone)}">${icon("phone", "ic sm")} Call</a>` : ""}
          <button class="btn btn-sm btn-ghost" type="button" data-posend="copy">Copy order text</button>
        </div>
        <div class="po-actions" role="group" aria-label="Update ${esc(po.id)}">
          ${["draft", "sent"].includes(po.status) ? `<button class="btn btn-sm btn-ghost" type="button" data-poact="confirmed">Wholesaler confirmed</button>` : ""}
          <button class="btn btn-sm btn-success" type="button" data-poact="received">${icon("check", "ic sm")} Received: back in stock</button>
          <button class="btn btn-sm btn-ghost" type="button" data-poact="cancel">Cancel order</button>
        </div>
        <div class="po-date"><label for="po-date">Expected delivery<input id="po-date" type="date" value="${esc(po.expected || "")}"></label><button class="btn btn-sm btn-ghost" type="button" data-podate>Save date</button></div>`}
        <details class="po-log"><summary>Order record (${po.history.length})</summary><div class="audit">${po.history.slice().reverse().map(h => `<div><span>${stamp(h.t)}</span><b style="font-weight:500">${esc(h.m)}</b></div>`).join("")}</div></details>
      </div>` : ""}
    </article>`; }).join("") : `<p class="muted small">No purchase orders match. <button class="linkbtn" type="button" data-pof="">Show all</button></p>`}</div>`;
}
function suppliersView(sp) {
  const st = S.staff, ed = st.editSup, cur = ed && ed !== "new" ? sp.suppliers.find(x => x.id === ed) || {} : {};
  const open = id => sp.pos.filter(p => p.supplier === id && ["draft", "sent", "confirmed"].includes(p.status)).length;
  const initials = n => String(n).replace(/[^A-Za-z& ]/g, "").split(/\s+/).filter(w => w && !/^(ltd|limited|pharmaceuticals?)$/i.test(w)).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "W";
  const form = ed ? `<form class="f panel sup-form" id="supform" novalidate><h3>${ed === "new" ? "Add a wholesaler" : `Edit ${esc(cur.name || "wholesaler")}`}</h3>
      <div class="row2"><label for="sup-name">Business name<input id="sup-name" required value="${esc(cur.name || "")}"></label><label for="sup-contact">Contact person<input id="sup-contact" value="${esc(cur.contact || "")}"></label></div>
      <div class="row2"><label for="sup-phone">Phone<input id="sup-phone" type="tel" value="${esc(cur.phone || "")}"></label><label for="sup-wa">WhatsApp<span class="hint">If different from the phone.</span><input id="sup-wa" type="tel" value="${esc(cur.whatsapp || "")}"></label></div>
      <div class="row2"><label for="sup-email">Email<span class="hint">Orders can be emailed once your order emails work.</span><input id="sup-email" type="email" value="${esc(cur.email || "")}"></label><label for="sup-lead">Usual delivery time (days)<input id="sup-lead" type="number" min="0" max="60" value="${esc(cur.leadDays || "")}"></label></div>
      <label for="sup-notes">Notes<span class="hint">What they stock, payment terms, minimum order…</span><textarea id="sup-notes" rows="2">${esc(cur.notes || "")}</textarea></label>
      <div class="actions"><button class="btn btn-primary" type="submit">Save wholesaler</button><button class="btn btn-ghost" type="button" data-supcancel>Cancel</button></div></form>` : "";
  return `${form}<div class="dt-tools"><p class="small muted">${sp.suppliers.length} wholesaler${sp.suppliers.length === 1 ? "" : "s"}. Purchase orders reach them by email or WhatsApp.</p>${ed ? "" : `<button class="btn btn-primary btn-sm" type="button" data-supedit="">${icon("plus", "ic sm")} Add a wholesaler</button>`}</div>
    ${sp.suppliers.length ? `<ul class="sup-cards">${sp.suppliers.map(x => { const wa = waTo(x.whatsapp || x.phone, `Hello ${x.contact || x.name}, this is ${B.name}.`); const n = open(x.id); return `<li class="panel sup-card">
      <div class="sup-card-top"><span class="sup-mark" aria-hidden="true">${esc(initials(x.name))}</span><div><h3>${esc(x.name)}</h3>${x.contact ? `<p class="small muted">${esc(x.contact)}</p>` : ""}</div></div>
      <dl class="sup-facts"><div><dt>Delivery</dt><dd>${x.leadDays ? `${x.leadDays} day${x.leadDays === 1 ? "" : "s"}` : "–"}</dd></div><div><dt>Open orders</dt><dd>${n}</dd></div><div><dt>Phone</dt><dd>${x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : "–"}</dd></div></dl>
      ${x.email ? `<p class="small sup-mail">${esc(x.email)}</p>` : `<p class="small muted sup-mail">No email yet</p>`}
      ${x.notes ? `<p class="small muted">${esc(x.notes)}</p>` : ""}
      <div class="sup-card-actions">
        <button class="btn btn-primary btn-sm" type="button" data-orderfrom="${esc(x.id)}">Order from</button>
        ${x.phone ? `<a class="btn btn-ghost btn-sm" href="tel:${esc(x.phone)}" aria-label="Call ${esc(x.name)}">${icon("phone", "ic sm")} Call</a>` : ""}
        ${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="WhatsApp ${esc(x.name)}">${icon("chat", "ic sm")} WhatsApp</a>` : ""}
        ${x.email ? `<a class="btn btn-ghost btn-sm" href="mailto:${esc(x.email)}" aria-label="Email ${esc(x.name)}">Email</a>` : ""}
      </div>
      <div class="sup-card-foot"><button class="linkbtn" type="button" data-supedit="${esc(x.id)}">Edit</button><button class="linkbtn" type="button" data-supdel="${esc(x.id)}">Remove</button></div>
    </li>`; }).join("")}</ul>` : `<div class="panel empty-state"><p><b>No wholesalers yet</b></p><button class="btn btn-primary btn-sm" type="button" data-supedit="">Add your first wholesaler</button></div>`}`;
}
/* Desk order list: search, delivery and status filters, and sorting (most urgent first by default) */
const SPEEDS = [["express", "30-minute"], ["sameday", "Same-day"], ["nextday", "Next-day"], ["states", "Other states"]];
const URGENCY = { express: 0, sameday: 1, nextday: 2, states: 3 };
function queueFilter(list) {
  const st = S.staff, q = norm(st.q || "");
  const out = list.filter(o => (!st.speed || o.speedId === st.speed) && (!st.status || o.status === st.status)
    && (!q || norm([o.id, o.customer, o.phone, o.city, o.state, o.items.join(" ")].join(" ")).includes(q)));
  const t = o => Date.parse(o.createdAt) || 0, sort = st.sort || "urgent";
  return out.sort(sort === "newest" ? (a, b) => t(b) - t(a) : sort === "oldest" ? (a, b) => t(a) - t(b) : sort === "total" ? (a, b) => (b.total || 0) - (a.total || 0)
    : (a, b) => ((URGENCY[a.speedId] ?? 9) - (URGENCY[b.speedId] ?? 9)) || t(a) - t(b));
}
function queueTools(list) {
  const st = S.staff, statuses = [...new Set(list.map(o => o.status))];
  const opt = (v, l, cur) => `<option value="${v}"${v === (cur || "") ? " selected" : ""}>${l}</option>`;
  return `<div class="queue-tools">
    <label for="deskq" class="sr">Search orders</label><input id="deskq" type="search" placeholder="Search order no., name, phone, item or town" value="${esc(st.q || "")}" autocomplete="off">
    <div class="queue-selects">
      <label><span class="sr">Sort orders</span><select id="desksort">${[["urgent", "Most urgent first"], ["newest", "Newest first"], ["oldest", "Oldest first"], ["total", "Highest total"]].map(([v, l]) => opt(v, l, st.sort || "urgent")).join("")}</select></label>
      <label><span class="sr">Delivery</span><select id="deskspeed">${opt("", "All delivery", st.speed)}${SPEEDS.map(([v, l]) => opt(v, l, st.speed)).join("")}</select></label>
      ${statuses.length > 1 || st.status ? `<label><span class="sr">Status</span><select id="deskstatus">${opt("", "All statuses", st.status)}${[...new Set(statuses.concat(st.status ? [st.status] : []))].map(v => opt(v, esc((list.find(o => o.status === v) || {}).statusLabel || v), st.status)).join("")}</select></label>` : ""}
    </div><p class="small muted" id="queue-count" role="status">${queueCount(list)}</p></div>`;
}
function queueCount(list) { const n = queueFilter(list).length; return n === list.length ? `${n} order${n === 1 ? "" : "s"}` : `Showing ${n} of ${list.length}`; }
function queueRows(list) {
  const st = S.staff, shown = queueFilter(list);
  if (!list.length) return `<p class="muted small" style="padding:1rem">Nothing here right now.</p>`;
  if (!shown.length) return `<p class="muted small" style="padding:1rem">No orders match. <button class="linkbtn" type="button" data-qclear>Clear filters</button></p>`;
  return shown.map(o => `<button type="button" class="q ${o.status}" data-sel="${o.id}" aria-current="${o.id === st.sel}">
        <span class="top"><b class="mono">${o.id}</b><span class="q-tags">${["pending_review", "paid"].includes(o.status) ? `<span class="wait ${waitMins(o) > 60 ? "late" : waitMins(o) > 30 ? "soon" : ""}" title="Waiting since ${stamp(waitFrom(o))}">${waitText(waitFrom(o))}</span>` : ""}${statusTag(o)}</span></span>
        <span class="small">${esc(o.rxRequest && !o.items.length ? "Prescription request" : o.items.join(", "))}</span>
        ${o.speedId ? `<span class="small"><span class="tag ${o.speedId === "express" ? "bad" : o.speedId === "sameday" ? "warn" : "gen"}">${esc((SPEEDS.find(x => x[0] === o.speedId) || [, ""])[1])}</span>${o.city ? ` ${esc(o.city)}${o.state ? ", " + esc(o.state) : ""}` : ""}</span>` : ""}
        <span class="small muted">${esc(o.customer)} · ${stamp(o.createdAt)} · ${o.priced ? NGN(o.total) : "to price"}${o.rider && o.status === "out_for_delivery" ? ` · with ${esc(o.rider)}` : ""}${o.reminded && /awaiting_payment/.test(o.status) ? " · reminder sent" : ""}</span></button>`).join("");
}
function deskGroup() { const g = deskGroups(S.staff.list); return g[S.staff.tab] || []; }
function refreshQueue() { const l = deskGroup(), q = $("#queue"), c = $("#queue-count"); if (q) q.innerHTML = queueRows(l); if (c) c.textContent = queueCount(l); }
function deskGroups(d) {
  return {
    review: d.orders.filter(o => ["pending_review", "info_needed"].includes(o.status)),
    pack: d.orders.filter(o => ["paid", "packed", "out_for_delivery"].includes(o.status)),
    pay: d.orders.filter(o => ["awaiting_payment", "approved_awaiting_payment"].includes(o.status)),
    done: d.orders.filter(o => ["delivered", "rejected", "cancelled"].includes(o.status))
  };
}
/* WhatsApp a customer from the desk or the rider page (opens WhatsApp with the message ready to send) */
function waTo(phone, text) {
  let n = String(phone || "").replace(/\D/g, "");
  if (n.startsWith("0") && n.length === 11) n = "234" + n.slice(1);
  return n.length >= 10 ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : "";
}
function waUpdate(o) {
  const hi = `Hello ${String(o.customer.name || "").split(" ")[0]}, this is ${B.name} about your order ${o.id}. `, url = `${SITE_URL}/track/${o.id}`;
  return hi + ({
    awaiting_payment: `It's waiting for payment (${NGN(o.total)}). You can pay here: ${url}`,
    approved_awaiting_payment: `Our pharmacist has approved it. Please pay ${NGN(o.total)} here: ${url}`,
    info_needed: o.rx && !o.hasFile ? `Please upload your prescription on your order page (you'll need the last 4 digits of your phone number): ${url} Please don't send it in this chat.` : `Our pharmacist needs a little more information. Could you reply here or call us?`,
    paid: `We've received your payment and we're preparing your order. Track it here: ${url}`,
    packed: `Your order is packed and will leave with a rider shortly.`,
    out_for_delivery: `Your order is on its way${o.rider ? ` with ${o.rider}` : ""}. Please have your delivery code ready.`,
    delivered: `Your order has been delivered. Thank you for choosing us!`
  }[o.status] || `Track it here: ${url}`);
}
async function sendReminders(btn) {
  btn.disabled = true;
  try { const r = await api.staffPost(S.staff.token, { action: "reminders" }); toast(r.reminded || r.cancelled ? `${r.reminded} reminder${r.reminded === 1 ? "" : "s"} sent${r.cancelled ? ` · ${r.cancelled} unpaid order${r.cancelled === 1 ? "" : "s"} cancelled` : ""}.` : "No unpaid orders need a reminder right now."); await loadDesk(true); }
  catch (e) { if (e.status === 401) signOut(); else toast(e.message); }
  btn.disabled = false;
}

/* ---------- Rider page: today's deliveries on a phone ---------- */
let riderTimer = null;
async function loadRider(silent) {
  const r = S.rider; if (!r.token) return;
  try {
    const was = r.list ? r.list.filter(d => d.status === "packed").length : null;
    const d = await api.riderList(r.token); r.list = d.deliveries; r.err = ""; r.at = Date.now();
    const now = r.list.filter(x => x.status === "packed").length;
    if (was !== null && now > was) { toast(`${now - was} new deliver${now - was === 1 ? "y" : "ies"} ready to collect`); chime(); }
  } catch (e) { if (e.status === 401) return riderSignOut(); r.err = e.message; }
  if (S.mode === "rider") render();
}
function riderSignOut() { S.rider = { token: "", name: S.rider.name, list: null, err: "" }; store.sset("synako.rider", ""); render.fresh = true; render(); }
async function riderTake(id, btn) {
  btn.disabled = true;
  try { const r = await api.riderAct(S.rider.token, { action: "rider-take", id, by: S.rider.name }); S.rider.list = r.deliveries; toast(`${id} is yours. The customer has been told you're on the way.`); render.fresh = true; render(); }
  catch (e) { if (e.status === 401) riderSignOut(); else { toast(e.message); loadRider(true); } btn.disabled = false; }
}
const mapLink = d => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([d.addr, d.landmark, d.city, d.state, "Nigeria"].filter(has).join(", "));
const hhmm = t => new Date(t).toLocaleTimeString(CFG.site.locale, { hour: "2-digit", minute: "2-digit", timeZone: CFG.site.timezone });
const mins = t => Math.max(0, Math.round((Date.now() - Date.parse(t)) / 6e4));
const dur = m => m < 1 ? "just now" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
/* When the customer expects it, in rider words */
const promise = d => d.speedId === "express" ? `Within ${D.expressMinutes} min of leaving` : d.speedId === "sameday" ? "Today" : d.speedId === "nextday" ? "By the next working day" : d.speedId === "states" ? "2–4 working days (courier)" : (d.speed || "");
function rideTime(d) {
  if (d.status === "packed") { const t = d.packedAt || d.paidAt || d.createdAt; return t ? `<span class="ride-time">${icon("clock", "ic sm")} Ready ${mins(t) < 1 ? "just now" : `for ${dur(mins(t))}`}</span>` : ""; }
  if (!d.outAt) return "";
  const m = mins(d.outAt), late = d.speedId === "express" && m > D.expressMinutes;
  return `<span class="ride-time${late ? " late" : ""}">${icon("clock", "ic sm")} ${m < 1 ? "Just left" : `Out ${dur(m)}`}${late ? " · running late" : ""}</span>`;
}
function rideCard(d, mine) {
  const first = String(d.name || "").split(" ")[0];
  const wa = waTo(d.phone, `Hello ${first}, this is ${S.rider.name || "your rider"} from ${B.name}. I'm ${d.status === "packed" ? "about to leave" : "on my way"} with your order ${d.id}.${d.hasCode ? " Please have your delivery code ready." : ""}`);
  const speedName = (SPEEDS.find(x => x[0] === d.speedId) || [, ""])[1];
  return `<article class="panel ride${d.speedId === "express" ? " urgent" : ""}" aria-label="Order ${esc(d.id)}">
    <header class="ride-top"><div class="ride-id"><b class="mono">${esc(d.id)}</b>${speedName ? `<span class="tag ${d.speedId === "express" ? "bad" : d.speedId === "sameday" ? "warn" : "gen"}">${esc(speedName)}</span>` : ""}</div>${rideTime(d)}</header>
    <dl class="ride-kv">
      <dt>Customer</dt><dd><b>${esc(d.name)}</b>${has(d.phone) ? `<a class="ride-tel" href="tel:${esc(d.phone)}">${esc(d.phone)}</a>` : ""}</dd>
      <dt>Address</dt><dd>${esc([d.addr, d.city, d.state].filter(has).join(", "))}${has(d.landmark) ? `<span class="muted">Near ${esc(d.landmark)}</span>` : ""}</dd>
      <dt>Parcel</dt><dd>${d.items} item${d.items === 1 ? "" : "s"} in a sealed bag · <b class="ok-ink">paid</b>, collect no money</dd>
      <dt>Expected</dt><dd>${esc(promise(d))}</dd>
      ${has(d.note) ? `<dt>Note</dt><dd class="ride-note">“${esc(d.note)}”</dd>` : ""}
    </dl>
    ${d.idCheck ? `<p class="ride-flag">${icon("shield", "ic sm")}<span><b>Check photo ID (18+).</b> Contains alcohol. Don't hand it over without ID.</span></p>` : ""}
    <div class="ride-links"><a class="btn btn-ghost btn-sm" href="tel:${esc(d.phone)}">${icon("phone", "ic sm")} Call</a>${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon("chat", "ic sm")} WhatsApp</a>` : ""}<a class="btn btn-ghost btn-sm" href="${esc(mapLink(d))}" target="_blank" rel="noopener">${icon("pin", "ic sm")} Directions</a></div>
    ${d.status === "packed" ? `<button class="btn btn-primary" type="button" data-rtake="${esc(d.id)}">${icon("truck", "ic sm")} Start this delivery</button><p class="small muted">The customer gets a message that you're on the way.</p>`
      : mine ? `<form class="ride-done" data-rdone="${esc(d.id)}" novalidate><label for="rcode-${esc(d.id)}">Customer's 4-digit delivery code</label><div class="row"><input id="rcode-${esc(d.id)}" class="rcode mono" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" placeholder="0000" required><button class="btn btn-success" type="submit">${icon("check", "ic sm")} Delivered</button></div><p class="small muted">${d.hasCode ? "It's in their SMS, email and order page. Hand over the bag only once the code is accepted." : "This order was paid before delivery codes started: enter 0000."}</p></form>`
      : `<p class="small muted">With ${esc(d.rider || "another rider")}.</p>`}
  </article>`;
}
const RIDE_STEPS = [
  ["Collect", "Tap <b>Start this delivery</b> when you pick up the sealed bag. The customer is told you're coming."],
  ["Reach the customer", "Use Directions, and Call or WhatsApp if you can't find the address."],
  ["Check", "Ask for the 4-digit delivery code. For 18+ orders, also check photo ID."],
  ["Confirm", "Enter the code and tap <b>Delivered</b>. Never open the bag or collect money: every order is paid."]
];
function vRider() {
  const r = S.rider;
  if (!r.token) return `<div class="wrap desk-login"><form class="f panel" id="riderform" novalidate>
      <h1 class="h2">Rider sign-in</h1><p class="muted small">For Synako delivery riders. See the deliveries that are ready, call or WhatsApp customers, get directions and confirm each delivery with the customer's code.</p>
      ${alertBox(r.err)}
      <label for="rname">Your username or name<span class="hint">Customers are told who is bringing their order.</span><input id="rname" name="rname" required autocomplete="username" autocapitalize="none" value="${esc(r.name)}"></label>
      <label for="rpw">Password<span class="hint">Your own password, or the shared rider password from the pharmacy.</span><input id="rpw" name="rpw" type="password" required autocomplete="current-password"></label>
      <button class="btn btn-primary" type="submit">Sign in</button></form></div>`;
  if (!r.list) return `<div class="wrap"><p class="muted" style="padding:2rem 0">Loading deliveries…</p></div>`;
  const by = (a, b) => ((URGENCY[a.speedId] ?? 9) - (URGENCY[b.speedId] ?? 9)) || (Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const mine = r.list.filter(d => d.status === "out_for_delivery" && d.rider === r.name).sort(by);
  const ready = r.list.filter(d => d.status === "packed").sort(by);
  const others = r.list.filter(d => d.status === "out_for_delivery" && d.rider !== r.name).sort(by);
  const done = r.list.filter(d => d.status === "delivered").sort((a, b) => Date.parse(b.deliveredAt) - Date.parse(a.deliveredAt));
  const myDone = done.filter(d => d.rider === r.name);
  const lateN = mine.filter(d => d.speedId === "express" && d.outAt && mins(d.outAt) > D.expressMinutes).length;
  const urgentReady = ready.filter(d => d.speedId === "express").length;
  const next = mine.length ? `You have ${mine.length} deliver${mine.length === 1 ? "y" : "ies"} on the road${lateN ? `, ${lateN} running late` : ""}.${ready.length ? ` ${ready.length} more ready to collect.` : ""}`
    : ready.length ? `${ready.length} order${ready.length === 1 ? " is" : "s are"} ready to collect${urgentReady ? `. Take the ${D.expressMinutes}-minute one${urgentReady === 1 ? "" : "s"} first` : ""}.`
    : "Nothing waiting right now. You'll hear a chime when an order is packed.";
  const fact = (label, n, note, hot) => `<li class="fact${hot ? " hot" : ""}"><span class="fact-label">${label}</span><b>${n}</b><span class="fact-note">${note}</span></li>`;
  const sec = (title, list, isMine, empty) => `<section class="ride-sec"><h2 class="h3">${title} <span class="count">${list.length}</span></h2>${list.length ? list.map(d => rideCard(d, isMine)).join("") : `<p class="muted small ride-empty">${empty}</p>`}</section>`;
  const today = new Date().toLocaleDateString(CFG.site.locale, { weekday: "long", day: "numeric", month: "long", timeZone: CFG.site.timezone });
  return `<div class="wrap rider">
    <header class="ride-head"><div><p class="fact-label">${esc(today)}</p><h1 class="h2">Hello, ${esc(String(r.name).split(" ")[0])}</h1><p class="ride-next" role="status">${esc(next)}</p></div>
      <button class="btn btn-ghost btn-sm" type="button" data-rrefresh title="Refresh now">${icon("clock", "ic sm")} ${r.at ? `Updated ${hhmm(r.at)}` : "Refresh"}</button></header>
    <ul class="ride-facts" aria-label="Today at a glance">
      ${fact("With you", mine.length, lateN ? `${lateN} running late` : "on the road", lateN > 0)}
      ${fact("Ready", ready.length, urgentReady ? `${urgentReady} × ${D.expressMinutes}-min` : "to collect", urgentReady > 0)}
      ${fact("Delivered", myDone.length, `by you today${done.length > myDone.length ? ` · ${done.length} in all` : ""}`)}
    </ul>
    ${r.err ? alertBox(r.err) : ""}
    ${sec("On the road with you", mine, true, ready.length ? "Nothing yet. Start one of the deliveries below." : "Nothing on the road with you.")}
    ${sec("Ready to collect", ready, false, "No packed orders waiting. This page checks every 20 seconds.")}
    ${others.length ? `<details class="ride-sec"><summary class="h4">Out with other riders (${others.length})</summary>${others.map(d => rideCard(d, false)).join("")}</details>` : ""}
    ${done.length ? `<details class="ride-sec"><summary class="h4">Delivered today (${done.length})</summary><ol class="ride-log">${done.map(d => `<li><span class="mono">${esc(d.id)}</span><span>${esc(d.name)}${has(d.city) ? `, ${esc(d.city)}` : ""}</span><span class="small muted">${d.deliveredAt ? hhmm(d.deliveredAt) : ""}${d.outAt && d.deliveredAt ? ` · ${dur(Math.max(1, Math.round((Date.parse(d.deliveredAt) - Date.parse(d.outAt)) / 6e4)))} on the road` : ""}${d.rider && d.rider !== r.name ? ` · ${esc(d.rider)}` : ""}</span></li>`).join("")}</ol></details>` : ""}
    <details class="ride-sec ride-help"${myDone.length || mine.length ? "" : " open"}><summary class="h4">How a delivery works</summary><ol class="ride-steps">${RIDE_STEPS.map(([h, t]) => `<li><b>${h}</b><span>${t}</span></li>`).join("")}</ol>
      <p class="small muted">Problem at the door (wrong address, customer not in, no ID)? Keep the bag and call the pharmacy${has(B.phone) ? ` on <a href="tel:${esc(B.phone)}">${esc(B.phone)}</a>` : ""}.</p></details>
  </div>`;
}
/* ---------- Till (/pos): counter sales, today's dashboard, sales, customers, stock & prices ---------- */
const TILL = window.SYNAKO_POS;
let posTimer = null;
const posBlank = () => ({ lines: [], customer: null, discount: "", method: "cash", tendered: "", reference: "" });
function posCartLoad() { try { const c = JSON.parse(store.sget("synako.posCart") || "null"); return c && Array.isArray(c.lines) ? c : posBlank(); } catch (e) { return posBlank(); } }
const posCartSave = () => store.sset("synako.posCart", JSON.stringify(S.pos.cart));
const POS_NAV = [
  ["Counter", [["sell", "Sell", "card"], ["dash", "Today", "pulse"]]],
  ["Records", [["sales", "Sales", "file"], ["customers", "Customers", "users"]]],
  ["Inventory", [["stock", "Stock & prices", "layers"]]]
];
const POS_TABS = POS_NAV.flatMap(([, items]) => items.map(i => i[0]));
const POS_TITLES = {
  sell: ["Counter", "Sell", "Scan a barcode or tap an item. Prices come from Stock & prices, and counts update as you sell."],
  dash: ["Counter", "Today at the counter", ""],
  sales: ["Records", "Sales", "Every counter sale with who sold it and how it was paid. A manager can void a sale and put the stock back."],
  customers: ["Records", "Customers", "Your regulars, their purchases and notes. Phone numbers link counter sales with online orders."],
  stock: ["Inventory", "Stock & prices", "Receive deliveries, count shelves, set shelf prices and add items sold only in store. At zero, a website product goes out of stock online."]
};
const posMethod = m => (TILL.METHODS[m] || m || "").replace(/ \(.*\)$/, "");
const posItems = () => (S.pos.data && S.pos.data.items) || [];
const posItem = id => posItems().find(i => i.id === id);
const sinceText = t => Date.now() - Date.parse(t) < 6e4 ? "just now" : `${waitText(Date.parse(t))} ago`;
const inCart = id => (S.pos.cart.lines.find(l => l.id === id) || { qty: 0 }).qty;

/* The design preview runs the same rules in memory, with a week of sample sales */
let demoTill = null;
async function demoPos() {
  if (demoTill) return demoTill;
  const ms = TILL.memoryStore("D"), t = TILL.engine(ms, P, CFG), real = ms.now;
  const counts = { para: 48, ibu: 30, ors: 22, zinc: 6, lorat: 3, cetiri: 15, mrdt: 12, antacid: 2, cough: 9, saline: 0, net: 4, amox: 14 };
  for (const [id, n] of Object.entries(counts)) if (prod(id)) await t.adjust({ id, mode: "count", n }, "Sample");
  await t.saveItem({ id: "ibu", price: 1450, cost: 950, reorder: 8 }, "Sample");
  await t.saveItem({ id: "antacid", price: prod("antacid").price, cost: 1100, reorder: 5 }, "Sample");
  const ada = await t.saveCustomer({ name: "Ada B. (sample)", phone: "08030000001", tags: "Regular", notes: "Asks for sugar-free syrups." }, "Sample");
  const tunde = await t.saveCustomer({ name: "Tunde O. (sample)", phone: "08030000002", tags: "BP check" }, "Sample");
  const plan = [[6, "para", 2, "cash", ada], [5, "ors", 3, "transfer"], [4, "mrdt", 1, "card", tunde], [3, "cetiri", 1, "cash"], [2, "para", 4, "transfer", ada], [1, "ibu", 2, "cash"], [1, "net", 1, "card"], [0, "cough", 1, "cash", ada], [0, "ors", 2, "transfer"], [0, "para", 1, "card", tunde]];
  for (const [d, id, qty, method, c] of plan) {
    if (!prod(id)) continue;
    const at = Math.min(real(), Date.now() - d * 864e5 - (d ? 0 : 3600e3) + (qty * 1.7e6) % 6e6);
    ms.now = () => at;
    try { await t.sell({ lines: [{ id, qty }], method, tendered: 0, customer: c ? { id: c.id } : null }, ["Pharm. Kemi (sample)", "Tolu (sample)"][qty % 2]); } catch (e) { /* sample skipped */ }
  }
  ms.now = real;
  return (demoTill = t);
}
async function demoPosAct(b) {
  const t = await demoPos(), by = b.by || "Staff";
  const r = b.action === "pos-sell" ? await t.sell(b, by) : b.action === "pos-void" ? await t.voidSale(b, by) : b.action === "pos-item" ? await t.saveItem(b, by)
    : b.action === "pos-item-remove" ? await t.archiveItem(b) : b.action === "pos-adjust" ? await t.adjust(b, by)
    : b.action === "pos-customer-save" ? { customer: await t.saveCustomer(b.customer || {}, by) } : b.action === "pos-customer" ? Object.assign(await t.customer(b.id), { online: [] }) : {};
  return b.action === "pos-customer" ? r : Object.assign(r, { view: await t.view() });
}

async function loadPos(silent) {
  const p = S.pos; if (!p.token) return;
  try { p.data = await api.posView(p.token); p.err = ""; p.at = Date.now(); }
  catch (e) { if (e.status === 401) return posSignOut(); p.err = e.message; }
  if (S.mode === "pos" && !(silent && p.receipt)) render();
}
function posSignOut() { Object.assign(S.pos, { token: "", role: "", data: null, err: "", receipt: null, sel: null, csel: null, cdetail: null, edit: null }); store.sset("synako.pos", ""); store.sset("synako.posRole", ""); render.fresh = true; render(); }
async function posAct(body, btn, done) {
  if (btn) btn.disabled = true;
  try {
    const r = await api.posAct(S.pos.token, Object.assign({ by: S.pos.name }, body));
    if (r.view) S.pos.data = r.view;
    if (r.shop && r.shop.out && r.shop.out.length) toast(`${r.shop.out.map(id => (posItem(id) || {}).name || id).join(", ")} sold out: now out of stock on the website.`);
    if (done) done(r);
    render.fresh = true; render();
    return r;
  } catch (e) { if (e.status === 401) return posSignOut(); toast(e.message); if (btn) btn.disabled = false; }
}
function posGo(tab, extra) {
  Object.assign(S.pos, { tab, edit: null }, extra || {}); render.fresh = true; render();
  const h = $("#dk-title"); if (h) h.focus({ preventScroll: true });
}

/* ----- Selling ----- */
function posAdd(id, n) {
  const i = posItem(id); if (!i) return;
  const c = S.pos.cart, l = c.lines.find(x => x.id === id), want = (l ? l.qty : 0) + (n || 1);
  if (i.qty != null && want > i.qty) { toast(i.qty > 0 ? `Only ${i.qty} × ${i.name} on the shelf. Update the count under Stock & prices if that's wrong.` : `${i.name}: none on the shelf by the count.`); return; }
  if (!(i.price > 0)) { toast(`${i.name} has no shelf price yet. Set one under Stock & prices.`); return; }
  if (l) l.qty = want; else c.lines.push({ id, qty: want });
  posCartSave(); render();
}
function posTotals() {
  const c = S.pos.cart, lines = c.lines.map(l => Object.assign({}, l, { item: posItem(l.id) })).filter(l => l.item);
  const subtotal = Math.round(lines.reduce((t, l) => t + l.item.price * l.qty, 0) * 100) / 100;
  const discount = Math.max(0, Math.min(subtotal, Number(c.discount) || 0)), total = Math.round((subtotal - discount) * 100) / 100;
  const tendered = c.method === "cash" ? (c.tendered === "" ? total : Number(c.tendered) || 0) : total;
  return { lines, subtotal, discount, total, tendered, change: Math.round((tendered - total) * 100) / 100, rx: lines.some(l => l.item.cls === "pom"), age: lines.some(l => l.item.age >= 18) };
}
/* Quick cash buttons: the exact amount, then the next round notes up */
function quickCash(total) {
  const out = [total];
  [500, 1000, 5000, 10000].forEach(step => { const v = Math.ceil(total / step) * step; if (v > total && !out.includes(v) && out.length < 4) out.push(v); });
  return out;
}
async function posSell(btn) {
  const c = S.pos.cart, tt = posTotals();
  if (!tt.lines.length) { toast("Add at least one item first."); return; }
  if (tt.rx && !($("#prx") || {}).checked) { toast("A pharmacist must check the prescription and tick the box."); const x = $("#prx"); if (x) x.focus(); return; }
  if (tt.age && !($("#pid") || {}).checked) { toast("Check the buyer's photo ID and tick the box."); const x = $("#pid"); if (x) x.focus(); return; }
  if (c.method === "cash" && tt.tendered < tt.total) { toast("The cash received is less than the total."); const x = $("#ptend"); if (x) x.focus(); return; }
  const cust = c.customer ? (c.customer.id ? { id: c.customer.id } : { name: c.customer.name, phone: c.customer.phone }) : null;
  await posAct({ action: "pos-sell", lines: tt.lines.map(l => ({ id: l.id, qty: l.qty })), discount: tt.discount, method: c.method, tendered: tt.tendered, reference: c.reference, customer: cust, rxChecked: tt.rx, idChecked: tt.age }, btn, r => {
    S.pos.receipt = r.sale; S.pos.cart = posBlank(); S.pos.cq = ""; S.pos.cnew = false; posCartSave();
  });
}
function posTiles() {
  const p = S.pos, q = norm(p.q || ""), top = ((p.data.stats || {}).top || []).map(t => t.id);
  const rank = i => { const k = top.indexOf(i.id); return k < 0 ? 99 : k; };
  const list = posItems().filter(i => (!p.dept || i.dept === p.dept) && (!q || norm([i.name, i.pack, i.barcode, i.id].join(" ")).includes(q)))
    .sort((a, b) => q ? (b.barcode === p.q) - (a.barcode === p.q) || a.name.localeCompare(b.name) : rank(a) - rank(b) || (b.qty != null) - (a.qty != null) || a.name.localeCompare(b.name)).slice(0, 48);
  if (!list.length) return `<p class="muted small till-empty">Nothing matches “${esc(p.q || "")}”. Add it under <button class="linkbtn" type="button" data-ptab="stock" data-pnew="1">Stock &amp; prices</button>.</p>`;
  return list.map(i => {
    const left = i.qty == null ? null : i.qty - inCart(i.id), out = left != null && left <= 0;
    const pill = i.qty == null ? `<span class="tl-stock">Not counted</span>` : out ? `<span class="tl-stock bad">${i.qty <= 0 ? "None on shelf" : "All in this sale"}</span>` : left <= Math.max(3, i.reorder) ? `<span class="tl-stock warn">Last ${left}</span>` : `<span class="tl-stock">${left} on shelf</span>`;
    return `<button type="button" class="tl${out ? " out" : ""}${inCart(i.id) ? " picked" : ""}" data-padd="${esc(i.id)}"${out || !(i.price > 0) ? " disabled" : ""}>
      <span class="tl-top">${i.cls === "pom" ? `<span class="tag rx">Rx</span>` : i.age ? `<span class="tag age">18+</span>` : `<span class="tl-dept">${esc((dept(i.dept) || { short: "In store" }).short)}</span>`}${inCart(i.id) ? `<span class="tl-n">${inCart(i.id)}</span>` : ""}</span>
      <b>${esc(i.name)}</b><span class="small muted">${esc(i.pack || "")}</span>
      <span class="tl-foot"><span class="tl-price">${i.price > 0 ? NGN(i.price) : "No price"}</span>${pill}</span></button>`;
  }).join("");
}
function posCustomerBox() {
  const p = S.pos, c = p.cart.customer;
  if (c) {
    const rec = c.id && (p.data.customers || []).find(x => x.id === c.id);
    return `<div class="till-cust is-set">${icon("users", "ic sm")}<span><b>${esc(c.name || c.phone)}</b><span class="small muted">${c.id ? `${esc(c.phone || "")}${rec ? ` · ${rec.visits} visit${rec.visits === 1 ? "" : "s"} · ${NGN(rec.spend)}` : ""}` : "New customer · saved with this sale"}</span></span><button class="linkbtn" type="button" data-pcclear>Change</button></div>`;
  }
  const q = norm(p.cq || ""), dq = String(p.cq || "").replace(/\D/g, "");
  const hits = q.length >= 2 ? (p.data.customers || []).filter(x => norm(x.name).includes(q) || (dq.length >= 3 && String(x.phone).replace(/\D/g, "").includes(dq))).slice(0, 5) : [];
  return `<div class="till-cust"><label for="pcq" class="sr">Customer</label><input id="pcq" type="search" placeholder="Customer: phone or name (optional)" autocomplete="off" value="${esc(p.cq || "")}">
    ${q.length >= 2 ? `<div class="till-cust-res">${hits.map(x => `<button type="button" data-pcpick="${esc(x.id)}"><b>${esc(x.name)}</b><span class="small muted">${esc(x.phone || "")} · ${x.visits} visit${x.visits === 1 ? "" : "s"}</span></button>`).join("")}
      <button type="button" class="new" data-pcnew>${icon("add", "ic sm")} Add “${esc(p.cq)}” as a new customer</button></div>` : ""}</div>`;
}
function posCartHTML() {
  const c = S.pos.cart, t = posTotals(), n = t.lines.reduce((s, l) => s + l.qty, 0);
  const lines = t.lines.length ? `<ol class="till-lines">${t.lines.map(l => `<li><div class="tln"><b>${esc(l.item.name)}</b><span class="small muted">${NGN(l.item.price)}${l.item.pack ? ` · ${esc(l.item.pack)}` : ""}</span></div>
      <div class="tlq" role="group" aria-label="Quantity of ${esc(l.item.name)}"><button type="button" class="iconbtn" data-pq="${esc(l.id)}" data-d="-1" aria-label="One fewer">${icon("minus", "ic sm")}</button><span class="mono" aria-live="polite">${l.qty}</span><button type="button" class="iconbtn" data-pq="${esc(l.id)}" data-d="1" aria-label="One more">${icon("add", "ic sm")}</button></div>
      <b class="tlt">${NGN(l.item.price * l.qty)}</b><button type="button" class="iconbtn tlx" data-prm="${esc(l.id)}" aria-label="Remove ${esc(l.item.name)}">${icon("close", "ic sm")}</button></li>`).join("")}</ol>`
    : `<div class="till-none">${icon("card", "ic big")}<p><b>Ready for the next customer</b></p><p class="small muted">Scan a barcode, type a name, or tap an item.</p></div>`;
  const methods = Object.keys(TILL.METHODS).map(m => `<button type="button" role="radio" aria-checked="${c.method === m}" data-pmethod="${m}">${icon(m === "cash" ? "card" : m === "transfer" ? "phone" : "card", "ic sm")}${posMethod(m)}</button>`).join("");
  return `<header class="till-cart-head"><h2 class="h3">Current sale${n ? ` <span class="count">${n}</span>` : ""}</h2>${t.lines.length || c.customer ? `<button class="linkbtn" type="button" data-pclear>Clear</button>` : ""}</header>
    ${posCustomerBox()}
    ${lines}
    ${t.lines.length ? `<div class="till-checks f">${t.rx ? `<label class="check"><input type="checkbox" id="prx"><span><b>Prescription checked by a pharmacist.</b> Prescription-only medicine in this sale.</span></label>` : ""}${t.age ? `<label class="check"><input type="checkbox" id="pid"><span><b>Photo ID checked: buyer is 18 or over.</b> Alcohol in this sale.</span></label>` : ""}</div>
    <dl class="till-sum"><dt>Subtotal</dt><dd>${NGN(t.subtotal)}</dd>
      <dt><label for="pdisc">Discount (₦)</label></dt><dd><input id="pdisc" class="till-in" inputmode="decimal" placeholder="0" value="${esc(c.discount)}" autocomplete="off"></dd>
      <dt class="till-total">Total</dt><dd class="till-total">${NGN(t.total)}</dd></dl>
    <div class="till-pay"><p class="fact-label" id="pmeth-l">Payment</p><div class="till-methods" role="radiogroup" aria-labelledby="pmeth-l">${methods}</div>
      ${c.method === "cash" ? `<div class="till-cash"><label for="ptend">Cash received (₦)</label><input id="ptend" class="till-in" inputmode="decimal" placeholder="${t.total}" value="${esc(c.tendered)}" autocomplete="off">
        <div class="till-quick">${quickCash(t.total).map(v => `<button type="button" data-ptend="${v}">${v === t.total ? "Exact" : NGN(v)}</button>`).join("")}</div>
        <p class="till-change${t.change < 0 ? " short" : ""}" role="status">${t.change < 0 ? `Short by <b>${NGN(-t.change)}</b>` : `Change to give: <b>${NGN(t.change)}</b>`}</p></div>`
        : `<div class="till-cash"><label for="pref">${c.method === "transfer" ? "Transfer reference or sender" : "Terminal slip number"} <span class="hint">optional</span></label><input id="pref" class="till-in" autocomplete="off" value="${esc(c.reference)}"></div>`}
    </div>
    <button class="btn btn-primary till-go" type="button" data-psell${S.busy ? " disabled" : ""}>${icon("check", "ic sm")} Complete sale · ${NGN(t.total)}<kbd>F9</kbd></button>` : ""}`;
}
function posSellView() {
  const p = S.pos, depts = DEPTS.filter(d => posItems().some(i => i.dept === d.id));
  return `<div class="till">
    <section class="till-pick" aria-label="Items">
      <div class="till-search">${icon("search", "ic sm")}<label for="posq" class="sr">Scan a barcode or search items</label><input id="posq" type="search" placeholder="Scan a barcode or type a name, then Enter" autocomplete="off" value="${esc(p.q || "")}"><kbd>/</kbd></div>
      <div class="till-depts" role="group" aria-label="Departments"><button type="button" data-pdept="" aria-pressed="${!p.dept}">All</button>${depts.map(d => `<button type="button" data-pdept="${d.id}" aria-pressed="${p.dept === d.id}">${esc(d.short)}</button>`).join("")}</div>
      <div class="till-grid" id="till-grid">${posTiles()}</div>
    </section>
    <aside class="till-cart panel" aria-label="Current sale">${posCartHTML()}</aside>
  </div>`;
}
function posReceipt(s) {
  const wa = s.customer && s.customer.phone ? waTo(s.customer.phone, `Hello ${String(s.customer.name || "").split(" ")[0]}, thank you for shopping at ${B.name}. Your receipt ${s.id}: ${s.lines.map(l => `${l.qty} × ${l.name}`).join(", ")}. Total ${NGN(s.total)} (${posMethod(s.method)}).`) : "";
  return `<div class="keys-help pos-receipt-wrap" role="dialog" aria-modal="true" aria-label="Receipt ${esc(s.id)}"><div class="panel pos-receipt">
    <div class="rc-paper" id="rc-paper">
      <p class="rc-shop">${esc(B.name)}</p><p class="rc-small">${esc(addressLine)}${has(B.phone) ? `<br>${esc(B.phone)}` : ""}</p>
      <p class="rc-small">${stamp(s.createdAt)} · <span class="mono">${esc(s.id)}</span><br>Served by ${esc(s.by)}${s.customer ? ` · ${esc(s.customer.name)}` : ""}</p>
      <table class="rc-lines"><tbody>${s.lines.map(l => `<tr><td>${l.qty} × ${esc(l.name)}<span>${NGN(l.price)} each</span></td><td>${NGN(l.total)}</td></tr>`).join("")}</tbody></table>
      <table class="rc-tot"><tbody>${s.discount ? `<tr><td>Subtotal</td><td>${NGN(s.subtotal)}</td></tr><tr><td>Discount</td><td>−${NGN(s.discount)}</td></tr>` : ""}
        <tr class="big"><td>Total</td><td>${NGN(s.total)}</td></tr><tr><td>${esc(posMethod(s.method))}${s.reference ? ` · ${esc(s.reference)}` : ""}</td><td>${NGN(s.tendered)}</td></tr>${s.method === "cash" ? `<tr><td>Change</td><td>${NGN(s.change)}</td></tr>` : ""}</tbody></table>
      ${s.status === "voided" ? `<p class="rc-void">VOIDED · ${esc(s.voidReason || "")}</p>` : ""}
      <p class="rc-small">Thank you. Keep this receipt for returns.${has(L.pcnPremises) ? `<br>PCN premises ${esc(L.pcnPremises)}` : ""}</p>
    </div>
    <div class="rc-actions"><button class="btn btn-ghost btn-sm" type="button" data-pprint>${icon("print", "ic sm")} Print</button>${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon("chat", "ic sm")} WhatsApp</a>` : ""}<button class="btn btn-primary btn-sm" type="button" data-pdone>${S.pos.tab === "sell" ? "Next customer" : "Close"}</button></div>
  </div></div>`;
}

/* ----- Today: the till dashboard ----- */
function posDash() {
  const d = S.pos.data, st = d.stats, t = st.today, y = st.yesterday;
  const delta = y.total ? Math.round((t.total - y.total) / y.total * 100) : null;
  const cols = { cash: "#1f8a70", transfer: "#074ce0", card: "#e8892b" };
  const mix = Object.keys(TILL.METHODS).map(k => [k, t.byMethod[k] || 0]);
  const mixBar = t.total ? `<div class="pd-mix" role="img" aria-label="${mix.map(([k, v]) => `${posMethod(k)} ${NGN(v)}`).join(", ")}">${mix.filter(([, v]) => v).map(([k, v]) => `<span style="flex:${v};background:${cols[k]}" title="${posMethod(k)}: ${NGN(v)}"></span>`).join("")}</div>` : `<div class="pd-mix empty"></div>`;
  const legend = `<ul class="pd-legend">${mix.map(([k, v]) => `<li><i style="background:${cols[k]}"></i><span>${posMethod(k)}</span><b>${NGN(v)}</b><small>${t.total ? Math.round(v / t.total * 100) : 0}%</small></li>`).join("")}</ul>`;
  const nowH = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: CFG.site.timezone })) % 24;
  const hours = [...Array(15)].map((_, i) => i + 7), hmax = Math.max(1, ...hours.map(h => t.byHour[h]));
  const pulse = `<div class="pd-hours" role="img" aria-label="Takings by hour today">${hours.map(h => { const v = t.byHour[h]; return `<span class="${h === nowH ? "now" : ""}${h > nowH ? " later" : ""}" title="${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00 · ${NGN(v)}"><i style="height:${v ? Math.max(6, v / hmax * 100) : 2}%"></i><small>${h % 3 === 1 ? (h > 12 ? h - 12 : h) + (h >= 12 ? "pm" : "am") : ""}</small></span>`; }).join("")}</div>`;
  const wmax = Math.max(1, ...st.week.map(w => w.total));
  const week = `<div class="pd-week" role="img" aria-label="Takings, last 7 days">${st.week.map((w, i) => `<span${i === 6 ? ' class="now"' : ""} title="${w.day}: ${NGN(w.total)} · ${w.count} sale${w.count === 1 ? "" : "s"}"><b>${w.total && (i === 6 || w.total === wmax) ? NGN(w.total).replace(/\.00$/, "") : ""}</b><i style="height:${w.total ? Math.max(4, w.total / wmax * 100) : 2}%"></i><small>${new Date(w.day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" })}</small></span>`).join("")}</div>`;
  const tmax = Math.max(1, ...st.top.map(x => x.qty));
  const low = posItems().filter(TILL.isLow).sort((a, b) => a.qty - b.qty).slice(0, 7);
  const recent = d.sales.filter(s => s.status === "completed").slice(0, 6);
  const tile = (label, value, note) => `<li><span class="fact-label">${label}</span><b>${value}</b><span class="fact-note">${note}</span></li>`;
  const regulars = (d.customers || []).filter(c => c.visits >= 3).length;
  return `<section class="pd-hero" aria-labelledby="pd-h">
      <div class="pd-take"><p class="pd-eyebrow" id="pd-h">Takings today</p><p class="pd-big">${NGN(t.total)}</p>
        <p class="pd-delta${delta == null ? "" : delta >= 0 ? " up" : " down"}">${delta == null ? (t.count ? "Nothing sold yesterday to compare with" : "No sales yet today. The first one shows here.") : `${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)}% on yesterday (${NGN(y.total)})`}</p>
        <ul class="pd-mini">${tile("Sales", t.count, t.voided ? `${t.voided} voided` : "completed")}${tile("Average basket", NGN(t.avg), `${t.items} item${t.items === 1 ? "" : "s"} sold`)}${tile("Est. profit", NGN(t.profit), "on items with a cost price")}${tile("Discounts", NGN(t.discounts), "given today")}</ul></div>
      <div class="pd-paid"><p class="pd-eyebrow">How customers paid</p>${mixBar}${legend}</div>
    </section>
    <div class="pd-grid">
      <section class="panel pd-card pd-wide"><div class="pd-card-head"><h2 class="h3">Pulse of the day</h2><p class="small muted">Takings by hour, 7am to 10pm. The bright bar is this hour.</p></div>${pulse}</section>
      <section class="panel pd-card"><div class="pd-card-head"><h2 class="h3">Last 7 days</h2><p class="small muted">${NGN(st.week.reduce((n, w) => n + w.total, 0))} from ${st.week.reduce((n, w) => n + w.count, 0)} sales</p></div>${week}</section>
      <section class="panel pd-card"><div class="pd-card-head"><h2 class="h3">Best sellers this week</h2></div>${st.top.length ? `<ol class="pd-top">${st.top.map((x, i) => `<li><span class="pd-rank">${i + 1}</span><span class="pd-top-name"><b>${esc(x.name)}</b><i style="width:${x.qty / tmax * 100}%"></i></span><span class="small"><b>${x.qty}</b> sold</span></li>`).join("")}</ol>` : `<p class="muted small">Sales show here as they happen.</p>`}</section>
      <section class="panel pd-card"><div class="pd-card-head"><h2 class="h3">Shelf alerts</h2><button class="linkbtn" type="button" data-ptab="stock" data-pf="low">See all</button></div>${low.length ? `<ul class="pd-alerts">${low.map(i => `<li><span><b>${esc(i.name)}</b><span class="small muted">${i.qty <= 0 ? "None left" : `${i.qty} left · reorder at ${i.reorder}`}</span></span><button class="btn btn-ghost btn-sm" type="button" data-pedit="${esc(i.id)}">Receive</button></li>`).join("")}</ul>` : `<p class="muted small">Nothing low on the counted shelves. Set reorder levels under Stock &amp; prices to get warnings here.</p>`}</section>
      <section class="panel pd-card"><div class="pd-card-head"><h2 class="h3">Team today</h2></div>${st.staff.length ? `<ul class="pd-team">${st.staff.map(x => `<li><span class="pd-av" aria-hidden="true">${esc(String(x.name).replace(/^(pharm|dr|mr|mrs|ms)\.?\s+/i, "").slice(0, 1).toUpperCase())}</span><span><b>${esc(x.name)}</b><span class="small muted">${x.count} sale${x.count === 1 ? "" : "s"}</span></span><b>${NGN(x.total)}</b></li>`).join("")}</ul>` : `<p class="muted small">No one has sold yet today.</p>`}</section>
      <section class="panel pd-card pd-full"><div class="pd-card-head"><h2 class="h3">Recent sales</h2><button class="linkbtn" type="button" data-ptab="sales">All sales</button></div>${recent.length ? `<ul class="pd-feed">${recent.map(s => `<li><button type="button" data-psale="${esc(s.id)}"><span class="mono small">${TILL.dayOf(s.createdAt, CFG.site.timezone) === TILL.dayOf(Date.now(), CFG.site.timezone) ? hhmm(s.createdAt) : new Date(s.createdAt).toLocaleDateString("en-GB", { weekday: "short", timeZone: CFG.site.timezone })}</span><span><b>${esc(s.customer ? s.customer.name : "Walk-in")}</b><span class="small muted">${s.lines.reduce((n, l) => n + l.qty, 0)} item${s.lines.reduce((n, l) => n + l.qty, 0) === 1 ? "" : "s"} · ${posMethod(s.method)}</span></span><b>${NGN(s.total)}</b></button></li>`).join("")}</ul>` : `<p class="muted small">No sales yet.</p>`}</section>
    </div>
    <ul class="dk-facts pd-facts" aria-label="Shelf and customers">${tile("Shelf value at cost", NGN(st.stock.value), `${st.stock.counted} items counted`)}${tile("Shelf value at price", NGN(st.stock.retail), "if every counted item sold")}${tile("Running low", st.stock.low, "at or under reorder level")}${tile("Out", st.stock.out, "counted at zero")}${tile("Customers", (d.customers || []).length, `${regulars} regular${regulars === 1 ? "" : "s"} (3+ visits)`)}${tile("Prices changed", d.items.filter(i => i.webPrice != null && i.price !== i.webPrice).length, "differ from the website")}</ul>`;
}

/* ----- Sales ----- */
function posSalesList() {
  const p = S.pos, q = norm(p.sq || ""), day = t => TILL.dayOf(t, CFG.site.timezone), today = day(Date.now());
  return p.data.sales.filter(s => (p.srange === "all" || (p.srange === "week" ? Date.parse(s.createdAt) > Date.now() - 7 * 864e5 : day(s.createdAt) === today))
    && (!q || norm([s.id, s.by, s.customer && s.customer.name, s.customer && s.customer.phone, s.lines.map(l => l.name).join(" ")].join(" ")).includes(q)));
}
function posSalesView() {
  const p = S.pos, list = posSalesList(), done = list.filter(s => s.status === "completed"), sel = p.sel && p.data.sales.find(s => s.id === p.sel);
  const rows = list.length ? list.map(s => `<button type="button" class="ps-row${s.status === "voided" ? " void" : ""}" data-psale="${esc(s.id)}"${p.sel === s.id ? ' aria-current="true"' : ""}><span><b class="mono">${esc(s.id)}</b><span class="small muted">${stamp(s.createdAt)} · ${esc(s.by)}</span></span><span>${esc(s.customer ? s.customer.name : "Walk-in")}<span class="small muted">${s.lines.length} line${s.lines.length === 1 ? "" : "s"} · ${posMethod(s.method)}</span></span><b>${s.status === "voided" ? `<span class="tag bad">Voided</span> ` : ""}${NGN(s.total)}</b></button>`).join("") : `<p class="muted small">No sales in this range.</p>`;
  const detail = !sel ? `<div class="empty-state">${icon("file", "ic big")}<p><b>Select a sale</b></p><p class="muted small">See what was sold, print the receipt again or void it.</p></div>`
    : `<div class="ps-detail"><div class="top"><h2 class="h3 mono">${esc(sel.id)}</h2>${sel.status === "voided" ? `<span class="tag bad">Voided</span>` : `<span class="tag ok">Completed</span>`}</div>
      <dl class="kv"><dt>When</dt><dd>${stamp(sel.createdAt)}</dd><dt>Sold by</dt><dd>${esc(sel.by)}</dd><dt>Customer</dt><dd>${sel.customer ? `<button class="linkbtn" type="button" data-pcopen="${esc(sel.customer.id)}">${esc(sel.customer.name)}</button>` : "Walk-in"}</dd><dt>Paid</dt><dd>${esc(TILL.METHODS[sel.method] || sel.method)}${sel.reference ? ` · ${esc(sel.reference)}` : ""}</dd>${sel.rxChecked ? `<dt>Prescription</dt><dd>Checked by ${esc(sel.rxChecked)}</dd>` : ""}${sel.idChecked ? `<dt>ID (18+)</dt><dd>Checked by ${esc(sel.idChecked)}</dd>` : ""}${sel.status === "voided" ? `<dt>Voided</dt><dd>${stamp(sel.voidedAt)} by ${esc(sel.voidedBy)} · “${esc(sel.voidReason)}”</dd>` : ""}</dl>
      <table class="ps-lines"><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead><tbody>${sel.lines.map(l => `<tr><td>${esc(l.name)}</td><td>${l.qty}</td><td>${NGN(l.price)}</td><td>${NGN(l.total)}</td></tr>`).join("")}</tbody>
        <tfoot>${sel.discount ? `<tr><td colspan="3">Discount</td><td>−${NGN(sel.discount)}</td></tr>` : ""}<tr><th colspan="3">Total</th><th>${NGN(sel.total)}</th></tr></tfoot></table>
      <div class="ps-actions"><button class="btn btn-ghost btn-sm" type="button" data-preceipt="${esc(sel.id)}">${icon("print", "ic sm")} Receipt</button></div>
      ${sel.status === "completed" ? `<form class="f ps-void" data-pvoid="${esc(sel.id)}" novalidate><label for="pvr">Void this sale<span class="hint">${p.role === "staff" ? "Puts the stock back and takes it off today's takings. Give the money back first." : "Only a manager can void a sale. Sign in to the till with the desk password."}</span><input id="pvr" required placeholder="Reason, e.g. wrong item scanned"${p.role === "staff" ? "" : " disabled"}></label><button class="btn btn-ghost btn-sm" type="submit"${p.role === "staff" ? "" : " disabled"}>Void sale</button></form>` : ""}</div>`;
  const seg = [["today", "Today"], ["week", "7 days"], ["all", "All"]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${(p.srange || "today") === k}" data-psrange="${k}">${l}</button>`).join("");
  return `<div class="ps-tools"><div class="seg" role="tablist" aria-label="Date range">${seg}</div><label for="psq" class="sr">Search sales</label><input id="psq" type="search" placeholder="Search by receipt, customer, item or staff" value="${esc(p.sq || "")}" autocomplete="off">
      <p class="small muted" role="status">${done.length} sale${done.length === 1 ? "" : "s"} · <b>${NGN(done.reduce((n, s) => n + s.total, 0))}</b>${list.length > done.length ? ` · ${list.length - done.length} voided` : ""}</p><button class="btn btn-ghost btn-sm" type="button" data-pcsv>${icon("download", "ic sm")} CSV</button></div>
    <div class="ps${sel ? " has-sel" : ""}"><nav class="ps-list" aria-label="Sales">${rows}</nav><section class="panel" aria-live="polite">${sel ? `<button class="linkbtn ps-back" type="button" data-psale="">← All sales</button>` : ""}${detail}</section></div>`;
}
function posCsv() {
  const rows = [["Receipt", "Date", "Status", "Sold by", "Customer", "Phone", "Items", "Subtotal", "Discount", "Total", "Paid by", "Reference"]].concat(posSalesList().map(s =>
    [s.id, s.createdAt, s.status, s.by, s.customer ? s.customer.name : "", s.customer ? s.customer.phone : "", s.lines.map(l => `${l.qty} x ${l.name}`).join("; "), s.subtotal, s.discount, s.total, posMethod(s.method), s.reference || ""]));
  const csv = rows.map(r => r.map(v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })); a.download = `synako-counter-sales-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ----- Customers (CRM) ----- */
const CSEG = {
  all: ["Everyone", () => true],
  regular: ["Regulars", c => c.visits >= 3],
  new: ["New this month", c => Date.parse(c.createdAt) > Date.now() - 30 * 864e5],
  lapsed: ["Not seen in 60 days", c => c.lastVisit && Date.parse(c.lastVisit) < Date.now() - 60 * 864e5],
  birthday: ["Birthdays this week", c => { if (!c.birthday) return false; for (let i = 0; i < 7; i++) { const d = new Date(Date.now() + i * 864e5); if (`${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` === c.birthday) return true; } return false; }],
  vip: ["Top spenders", (c, all) => { const s = all.map(x => x.spend).filter(Boolean).sort((a, b) => b - a); return c.spend > 0 && c.spend >= (s[Math.max(0, Math.ceil(s.length / 10) - 1)] || Infinity); }]
};
function posCustomersView() {
  const p = S.pos, all = p.data.customers || [], q = norm(p.cq2 || ""), dq = String(p.cq2 || "").replace(/\D/g, ""), seg = CSEG[p.cseg] ? p.cseg : "all";
  const list = all.filter(c => CSEG[seg][1](c, all) && (!q || norm([c.name, c.email, (c.tags || []).join(" ")].join(" ")).includes(q) || (dq.length >= 3 && String(c.phone).replace(/\D/g, "").includes(dq))))
    .sort((a, b) => (Date.parse(b.lastVisit || b.createdAt) || 0) - (Date.parse(a.lastVisit || a.createdAt) || 0));
  const segs = Object.entries(CSEG).map(([k, [l, f]]) => `<button type="button" role="tab" aria-selected="${seg === k}" data-pcseg="${k}">${l} <span class="count">${all.filter(c => f(c, all)).length}</span></button>`).join("");
  const rows = list.length ? list.map(c => `<button type="button" class="pc-row" data-pcopen="${esc(c.id)}"${p.csel === c.id ? ' aria-current="true"' : ""}><span class="pd-av" aria-hidden="true">${esc(String(c.name).slice(0, 1).toUpperCase())}</span><span><b>${esc(c.name)}</b><span class="small muted">${esc(c.phone || "no phone")}${(c.tags || []).length ? ` · ${c.tags.map(esc).join(", ")}` : ""}</span></span><span class="pc-num"><b>${NGN(c.spend || 0)}</b><span class="small muted">${c.visits || 0} visit${c.visits === 1 ? "" : "s"}${c.lastVisit ? ` · ${sinceText(c.lastVisit)}` : ""}</span></span></button>`).join("")
    : `<p class="muted small">${all.length ? "No customers match." : "No customers yet. Add one here, or attach a customer to a sale at the till."}</p>`;
  return `<div class="ps-tools"><div class="seg" role="tablist" aria-label="Customer groups">${segs}</div></div>
    <div class="ps-tools"><label for="pcq2" class="sr">Search customers</label><input id="pcq2" type="search" placeholder="Search by name, phone, email or tag" value="${esc(p.cq2 || "")}" autocomplete="off"><button class="btn btn-primary btn-sm" type="button" data-pcedit="">${icon("add", "ic sm")} Add a customer</button></div>
    <div class="ps${p.csel || p.cedit != null ? " has-sel" : ""}"><nav class="ps-list" aria-label="Customers">${rows}</nav><section class="panel" aria-live="polite">${p.csel || p.cedit != null ? `<button class="linkbtn ps-back" type="button" data-pcopen="">← All customers</button>` : ""}${p.cedit != null ? posCustomerForm() : posCustomerDetail()}</section></div>`;
}
function posCustomerForm() {
  const p = S.pos, c = (p.cedit && (p.data.customers || []).find(x => x.id === p.cedit)) || {};
  return `<form class="f pc-form" id="pcform" novalidate><h2 class="h3">${c.id ? "Edit customer" : "New customer"}</h2>
    <div class="row2"><label for="pc-name">Name<input id="pc-name" required autocomplete="off" value="${esc(c.name || "")}"></label><label for="pc-phone">Phone<span class="hint">Links counter sales and online orders.</span><input id="pc-phone" inputmode="tel" autocomplete="off" value="${esc(c.phone || "")}"></label></div>
    <div class="row2"><label for="pc-email">Email<input id="pc-email" type="email" autocomplete="off" value="${esc(c.email || "")}"></label><label for="pc-bday">Birthday<span class="hint">Month and day, e.g. 04-23</span><input id="pc-bday" pattern="\\d{2}-\\d{2}" placeholder="MM-DD" autocomplete="off" value="${esc(c.birthday || "")}"></label></div>
    <label for="pc-tags">Tags<span class="hint">Comma separated, e.g. Regular, BP check, Diabetes club</span><input id="pc-tags" autocomplete="off" value="${esc((c.tags || []).join(", "))}"></label>
    <label for="pc-notes">Notes<span class="hint">Preferences and reminders. No diagnoses: clinical notes belong in the patient record.</span><textarea id="pc-notes" maxlength="600">${esc(c.notes || "")}</textarea></label>
    <label class="check"><input type="checkbox" id="pc-consent"${c.consent ? " checked" : ""}><span>Happy to hear about offers and refill reminders by SMS or WhatsApp.</span></label>
    <div class="row-actions"><button class="btn btn-primary" type="submit">Save customer</button><button class="btn btn-ghost" type="button" data-pcopen="${esc(c.id || "")}">Cancel</button></div></form>`;
}
function posCustomerDetail() {
  const p = S.pos, d = p.cdetail;
  if (!p.csel) return `<div class="empty-state">${icon("users", "ic big")}<p><b>Select a customer</b></p><p class="muted small">See what they buy, when they last came in, and your notes.</p></div>`;
  if (!d || d.customer.id !== p.csel) return `<p class="muted">Loading…</p>`;
  const c = d.customer, wa = c.phone ? waTo(c.phone, `Hello ${String(c.name).split(" ")[0]}, this is ${S.pos.name} from ${B.name}.`) : "";
  const fav = {}; d.sales.filter(s => s.status === "completed").forEach(s => s.lines.forEach(l => { fav[l.name] = (fav[l.name] || 0) + l.qty; }));
  const favs = Object.entries(fav).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const tile = (label, value) => `<li><span class="fact-label">${label}</span><b>${value}</b></li>`;
  return `<div class="pc-detail"><div class="pc-head"><span class="pd-av big" aria-hidden="true">${esc(String(c.name).slice(0, 1).toUpperCase())}</span><div><h2 class="h3">${esc(c.name)}</h2><p class="small muted">${[c.phone, c.email].filter(has).map(esc).join(" · ") || "No contact details"}${c.consent ? " · happy to hear from us" : ""}</p>${(c.tags || []).length ? `<p class="pc-tags">${c.tags.map(t => `<span class="tag gen">${esc(t)}</span>`).join(" ")}</p>` : ""}</div></div>
    <div class="ride-links">${c.phone ? `<a class="btn btn-ghost btn-sm" href="tel:${esc(c.phone)}">${icon("phone", "ic sm")} Call</a>` : ""}${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon("chat", "ic sm")} WhatsApp</a>` : ""}<button class="btn btn-primary btn-sm" type="button" data-pcsell="${esc(c.id)}">${icon("card", "ic sm")} Start a sale</button><button class="btn btn-ghost btn-sm" type="button" data-pcedit="${esc(c.id)}">${icon("pen", "ic sm")} Edit</button></div>
    <ul class="dk-facts pc-facts">${tile("Spent", NGN(c.spend || 0))}${tile("Visits", c.visits || 0)}${tile("Average", NGN(c.visits ? c.spend / c.visits : 0))}${tile("Last visit", c.lastVisit ? new Date(c.lastVisit).toLocaleDateString(CFG.site.locale, { day: "numeric", month: "short", timeZone: CFG.site.timezone }) : "–")}</ul>
    ${c.notes ? `<p class="pc-notes">${esc(c.notes)}</p>` : ""}${c.birthday ? `<p class="small muted">Birthday: ${esc(new Date(`2000-${c.birthday}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" }))}</p>` : ""}
    ${favs.length ? `<div><h3 class="h4">Usually buys</h3><p class="pc-favs">${favs.map(([n, q]) => `<span>${esc(n)} <b>×${q}</b></span>`).join("")}</p></div>` : ""}
    <div><h3 class="h4">At the counter</h3>${d.sales.length ? `<ul class="pd-feed">${d.sales.map(s => `<li><button type="button" data-psale="${esc(s.id)}" data-pgo="sales"><span class="mono small">${new Date(s.createdAt).toLocaleDateString(CFG.site.locale, { day: "numeric", month: "short", timeZone: CFG.site.timezone })}</span><span><b>${esc(s.lines.map(l => `${l.qty} × ${l.name}`).join(", "))}</b><span class="small muted">${posMethod(s.method)} · ${esc(s.by)}</span></span><b>${s.status === "voided" ? `<span class="tag bad">Voided</span>` : NGN(s.total)}</b></button></li>`).join("")}</ul>` : `<p class="muted small">No counter purchases yet.</p>`}</div>
    <div><h3 class="h4">Online orders</h3>${(d.online || []).length ? `<ul class="pd-feed">${d.online.map(o => `<li><span class="pc-online"><span class="mono small">${esc(o.id)}</span><span><b>${esc(o.items.join(", "))}</b><span class="small muted">${stamp(o.createdAt)} · ${esc(o.statusLabel)}</span></span><b>${NGN(o.total)}</b></span></li>`).join("")}</ul>` : `<p class="muted small">${DEMO ? "Online orders show here on the live site." : "None from this phone number in the latest 200 online orders."}</p>`}</div>
    <p class="small muted">Customer since ${stamp(c.createdAt)}${c.createdBy ? ` · added by ${esc(c.createdBy)}` : ""}.</p></div>`;
}
async function posOpenCustomer(id) {
  const p = S.pos; p.csel = id || null; p.cedit = null; p.tab = "customers";
  if (!id) { p.cdetail = null; render.fresh = true; render(); return; }
  if (!p.cdetail || p.cdetail.customer.id !== id) p.cdetail = null;
  render();
  try { p.cdetail = await api.posAct(p.token, { action: "pos-customer", id, by: p.name }); } catch (e) { if (e.status === 401) return posSignOut(); toast(e.message); }
  render();
}

/* ----- Stock & prices ----- */
const PFILTERS = [["all", "All items"], ["low", "Low or out"], ["uncounted", "Not counted"], ["changed", "Price differs from website"], ["instore", "In store only"]];
function posStockRows() {
  const p = S.pos, q = norm(p.iq || ""), f = p.pf || "all";
  const test = { all: () => true, low: TILL.isLow, uncounted: i => i.qty == null, changed: i => i.webPrice != null && i.price !== i.webPrice, instore: i => i.custom }[f] || (() => true);
  const list = posItems().filter(i => test(i) && (!q || norm([i.name, i.pack, i.barcode, i.id].join(" ")).includes(q)))
    .sort((a, b) => (f === "low" ? (a.qty - b.qty) : 0) || TILL.isLow(b) - TILL.isLow(a) || a.name.localeCompare(b.name)).slice(0, 120);
  if (!list.length) return `<p class="muted small">No items match.</p>`;
  return `<table class="inv"><thead><tr><th>Item</th><th class="num">Shelf price</th><th class="num">Cost · margin</th><th class="num">On shelf</th><th><span class="sr">Edit</span></th></tr></thead><tbody>${list.map(i => {
    const margin = i.cost != null && i.price > 0 ? Math.round((i.price - i.cost) / i.price * 100) : null;
    const shelf = i.qty == null ? `<span class="tl-stock">Not counted</span>` : i.qty <= 0 ? `<span class="tl-stock bad">0</span>` : TILL.isLow(i) ? `<span class="tl-stock warn">${i.qty}</span>` : `<span class="tl-stock">${i.qty}</span>`;
    return `<tr${p.edit === i.id ? ' class="editing"' : ""}><td><b>${esc(i.name)}</b><span class="small muted">${esc(i.pack || "")}${i.custom ? " · in store only" : ""}${i.barcode ? ` · <span class="mono">${esc(i.barcode)}</span>` : ""}</span></td>
      <td class="num"><b>${i.price > 0 ? NGN(i.price) : "–"}</b>${i.webPrice != null && i.price !== i.webPrice ? `<span class="small muted">Website ${NGN(i.webPrice)}</span>` : ""}</td>
      <td class="num">${i.cost != null ? NGN(i.cost) : "–"}${margin != null ? `<span class="small ${margin < 10 ? "bad-ink" : "muted"}">${margin}% margin</span>` : ""}</td>
      <td class="num">${shelf}${i.reorder ? `<span class="small muted">reorder at ${i.reorder}</span>` : ""}</td>
      <td><button class="btn btn-ghost btn-sm" type="button" data-pedit="${esc(i.id)}">${p.edit === i.id ? "Editing" : "Update"}</button></td></tr>`;
  }).join("")}</tbody></table>`;
}
function posItemForm() {
  const p = S.pos, i = p.edit === "new" ? { custom: true, dept: "otc", qty: null, reorder: 0 } : posItem(p.edit);
  if (!i) return "";
  return `<form class="f panel inv-form" id="piform" novalidate><div class="top"><h2 class="h3">${i.id ? esc(i.name) : "Add an item sold in store"}</h2><button class="iconbtn" type="button" data-pedit="" aria-label="Close">${icon("close", "ic sm")}</button></div>
    ${i.id ? `<p class="small muted">${esc(i.pack || "")}${i.custom ? " · sold in store only" : ` · on the website at ${NGN(i.webPrice)}`}${i.updatedBy ? ` · last changed by ${esc(i.updatedBy)} ${sinceText(i.updatedAt)}` : ""}</p>` : ""}
    ${i.custom ? `<div class="row2"><label for="pi-name">Name<input id="pi-name" required autocomplete="off" value="${esc(i.name || "")}"></label><label for="pi-pack">Pack size<span class="hint">e.g. 100 ml, 30 tablets</span><input id="pi-pack" autocomplete="off" value="${esc(i.pack || "")}"></label></div>
      <div class="row2"><label for="pi-dept">Department<select id="pi-dept">${DEPTS.filter(d => d.id !== "pom").map(d => `<option value="${d.id}"${i.dept === d.id ? " selected" : ""}>${esc(d.name)}</option>`).join("")}</select></label><label class="check" style="align-self:end"><input type="checkbox" id="pi-age"${i.age ? " checked" : ""}><span>Alcohol: check ID (18+)</span></label></div>` : ""}
    <div class="row3"><label for="pi-price">Shelf price (₦)${i.custom ? "" : `<span class="hint">Blank: website price</span>`}<input id="pi-price" inputmode="decimal" autocomplete="off" ${i.custom ? "required " : ""}value="${i.id && (i.custom || i.price !== i.webPrice) ? i.price : ""}" placeholder="${i.webPrice || ""}"></label>
      <label for="pi-cost">Cost price (₦)<span class="hint">What you paid; for margins</span><input id="pi-cost" inputmode="decimal" autocomplete="off" value="${i.cost != null ? i.cost : ""}"></label>
      <label for="pi-reorder">Reorder at<span class="hint">Warn when this few are left</span><input id="pi-reorder" inputmode="numeric" autocomplete="off" value="${i.reorder || ""}" placeholder="0"></label></div>
    <label for="pi-barcode">Barcode<span class="hint">Click here and scan the pack, or type the number</span><input id="pi-barcode" autocomplete="off" class="mono" value="${esc(i.barcode || "")}"></label>
    <fieldset><legend>Stock on the shelf: ${i.qty == null ? "not counted yet" : `<b>${i.qty}</b>`}</legend>
      <div class="row3"><label for="pi-mode">What happened<select id="pi-mode">${[["received", "Delivery received (add)"], ["count", "Shelf counted (set to)"], ["damaged", "Damaged or expired (remove)"], ["returned", "Returned by a customer (add)"]].map(([k, l]) => `<option value="${k}"${(i.qty == null ? "count" : "received") === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <label for="pi-n">How many<input id="pi-n" inputmode="numeric" autocomplete="off" placeholder="${i.qty == null ? "e.g. 24" : "0"}"></label>
        <label for="pi-note">Note<span class="hint">Optional: supplier, batch, expiry</span><input id="pi-note" autocomplete="off"></label></div>
      ${i.custom ? "" : `<p class="small muted">At zero this product goes out of stock on the website, and comes back when you receive more. Online orders come off this count when they're packed.</p>`}</fieldset>
    <div class="row-actions"><button class="btn btn-primary" type="submit">Save</button><button class="btn btn-ghost" type="button" data-pedit="">Cancel</button>${i.custom && i.id ? `<button class="btn btn-ghost" type="button" data-prmitem="${esc(i.id)}">Remove item</button>` : ""}</div></form>`;
}
function posStockView() {
  const p = S.pos, f = p.pf || "all", moves = (p.data.moves || []).slice(0, 25);
  const why = m => m.why === "price" ? m.note : `${TILL.MOVES[m.why] || m.why}${m.note ? ` · ${m.note}` : ""}`;
  return `${p.edit ? posItemForm() : ""}
    <div class="ps-tools"><div class="seg" role="tablist" aria-label="Show">${PFILTERS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${f === k}" data-pf="${k}">${l}</button>`).join("")}</div></div>
    <div class="ps-tools"><label for="piq" class="sr">Search stock</label><input id="piq" type="search" placeholder="Search by name, pack or barcode" value="${esc(p.iq || "")}" autocomplete="off"><button class="btn btn-primary btn-sm" type="button" data-pedit="new">${icon("add", "ic sm")} Add an item</button></div>
    <section class="panel inv-wrap" id="invlist">${posStockRows()}</section>
    <section class="panel inv-log"><h2 class="h3">Recent stock changes</h2>${moves.length ? `<ol>${moves.map(m => `<li><span class="mono small">${stamp(m.t)}</span><span><b>${esc(m.name)}</b><span class="small muted">${esc(why(m))} · ${esc(m.by || "")}${m.ref ? ` · <span class="mono">${esc(m.ref)}</span>` : ""}</span></span>${m.why === "price" ? "" : `<b class="${m.change < 0 ? "bad-ink" : "ok-ink"}">${m.change > 0 ? "+" : ""}${m.change}</b><span class="small muted">→ ${m.qty}</span>`}</li>`).join("")}</ol>` : `<p class="muted small">Deliveries, counts, sales and price changes show here.</p>`}</section>`;
}
async function posSaveItem(f) {
  const v = id => ((f.querySelector("#" + id) || {}).value || "").trim(), p = S.pos, isNew = p.edit === "new";
  const n = v("pi-n");
  if (n !== "" && !/^\d+$/.test(n)) { toast("Enter a whole number of packs."); f.querySelector("#pi-n").focus(); return; }
  const body = { action: "pos-item", id: isNew ? "" : p.edit, price: v("pi-price"), cost: v("pi-cost"), reorder: v("pi-reorder"), barcode: v("pi-barcode"), adjust: n === "" ? null : { mode: v("pi-mode"), n, note: v("pi-note") } };
  if (isNew || (posItem(p.edit) || {}).custom) Object.assign(body, { name: v("pi-name"), pack: v("pi-pack"), dept: v("pi-dept"), age18: !!(f.querySelector("#pi-age") || {}).checked });
  await posAct(body, f.querySelector("[type=submit]"), r => { p.edit = null; toast(`${(posItem(r.id) || { name: "Item" }).name} saved${r.changes && r.changes.length ? ` · ${r.changes[0].qty} on the shelf` : ""}.`); });
}

function vPos() {
  const p = S.pos;
  if (!p.token) return `<div class="wrap desk-login"><form class="f panel" id="posform" novalidate>
      <h1 class="h2">Till sign-in</h1><p class="muted small">For Synako counter staff. Sell at the counter, receive stock, update shelf prices and look after customer records.</p>
      ${alertBox(p.err)}
      <label for="pname">Your username or name<span class="hint">Printed on receipts and recorded against every sale.</span><input id="pname" name="pname" required autocomplete="username" autocapitalize="none" value="${esc(p.name)}"></label>
      <label for="ppw">Password<span class="hint">Your own password, or the shared till password. Admins and pharmacists can void sales.</span><input id="ppw" name="ppw" type="password" required autocomplete="current-password"></label>
      <button class="btn btn-primary" type="submit">Open the till</button>
      ${DEMO ? `<p class="small muted">Design preview: any password works, with sample sales.</p>` : ""}</form></div>`;
  if (!p.data) return `<div class="wrap"><p class="muted" style="padding:2rem 0">${p.err ? esc(p.err) : "Opening the till…"}</p></div>`;
  const tab = POS_TABS.includes(p.tab) ? p.tab : "sell", st = p.data.stats.today;
  const lowN = posItems().filter(TILL.isLow).length, cartN = p.cart.lines.reduce((n, l) => n + l.qty, 0);
  const count = { sell: cartN, dash: "", sales: st.count, customers: (p.data.customers || []).length, stock: lowN };
  let n = 0;
  const nav = POS_NAV.map(([label, items]) => `<p class="dk-nav-label">${label}</p>${items.map(([k, l, ic]) => { n++; return `<button type="button" class="dk-link" data-ptab="${k}"${tab === k ? ' aria-current="page"' : ""}>${icon(ic, "ic sm")}<span>${l}</span>${count[k] ? `<span class="count${k === "stock" ? " warn" : ""}">${count[k]}${k === "stock" ? " low" : ""}</span>` : ""}<kbd aria-hidden="true">${n}</kbd></button>`; }).join("")}`).join("");
  let [group, title, sub] = POS_TITLES[tab];
  if (tab === "dash") { title = `${greeting()}, ${esc(String(p.name).split(/\s+/).filter(w => !/^(pharm|dr|mr|mrs|ms)\.?$/i.test(w))[0] || "team")}.`; sub = st.count ? `${st.count} sale${st.count === 1 ? "" : "s"} so far today${lowN ? `, and ${lowN} item${lowN === 1 ? " is" : "s are"} running low.` : "."}` : `The till is open. ${lowN ? `${lowN} item${lowN === 1 ? " is" : "s are"} running low.` : "Shelves look fine."}`; }
  const body = tab === "sell" ? posSellView() : tab === "dash" ? posDash() : tab === "sales" ? posSalesView() : tab === "customers" ? posCustomersView() : posStockView();
  $("#staff-stats").innerHTML = `<div class="pos-ticker" aria-label="Today"><span><small>Today</small><b>${NGN(st.total)}</b></span><span><small>Sales</small><b>${st.count}</b></span><span><small>Signed in</small><b>${esc(p.name)}${p.role === "staff" ? " · manager" : ""}</b></span></div>`;
  return `<div class="dk pos">
    <nav class="dk-nav" aria-label="Till sections">${nav}
      <div class="dk-tools" aria-label="Tools"><p class="dk-nav-label">Tools</p>
        <button class="dk-tool" type="button" data-pnewsale>${icon("add", "ic sm")} New sale</button>
        <button class="dk-tool" type="button" data-ptab="sales" data-pcsvgo>${icon("download", "ic sm")} Sales (CSV)</button>
        ${p.role === "staff" ? `<a class="dk-tool" href="/desk" data-link>${icon("rx", "ic sm")} Pharmacist Desk</a>` : ""}
        <a class="dk-tool" href="/" data-link>${icon("store", "ic sm")} The shop</a>
      </div>
      <p class="dk-sync" role="status"><span class="dot" aria-hidden="true"></span>Live · ${p.at ? `updated ${new Date(p.at).toLocaleTimeString("en-GB")}` : "connecting"}</p>
    </nav>
    <div class="dk-main">
      <header class="dk-head${tab === "dash" ? " is-dash" : ""}"><div><p class="dk-eyebrow">${group}</p><h1 tabindex="-1" id="dk-title">${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>${tab === "dash" ? `<div class="dk-head-actions"><button class="btn btn-primary" type="button" data-ptab="sell">${icon("card", "ic sm")} Go to the till</button><button class="btn btn-ghost" type="button" data-ptab="stock" data-pf="low">Receive stock</button></div>` : ""}</header>
      ${p.err ? alertBox(p.err) : ""}
      ${body}
    </div>
  </div>
  ${p.receipt ? posReceipt(p.receipt) : ""}`;
}

/* Till clicks; returns true when handled */
function posClick(t, d) {
  const p = S.pos;
  if (d.ptab) { const extra = {}; if ("pf" in d) extra.pf = d.pf; if (d.pnew) extra.edit = "new"; posGo(d.ptab, extra); if ("pcsvgo" in d) posCsv(); return true; }
  if ("pf" in d) { p.pf = d.pf; render(); return true; }
  if (d.padd) { posAdd(d.padd); const q = $("#posq"); if (q && q.value && matchMedia("(pointer: fine)").matches) q.select(); return true; }
  if (d.pq) { const l = p.cart.lines.find(x => x.id === d.pq); if (l) { if (Number(d.d) > 0) { posAdd(l.id); return true; } l.qty -= 1; if (l.qty <= 0) p.cart.lines = p.cart.lines.filter(x => x !== l); posCartSave(); render(); } return true; }
  if (d.prm) { p.cart.lines = p.cart.lines.filter(x => x.id !== d.prm); posCartSave(); render(); return true; }
  if ("pclear" in d || "pnewsale" in d) { p.cart = posBlank(); p.cq = ""; posCartSave(); if (p.tab !== "sell") posGo("sell"); else { render.fresh = true; render(); } const q = $("#posq"); if (q) q.focus(); return true; }
  if ("pdept" in d) { p.dept = d.pdept; render(); return true; }
  if (d.pmethod) { p.cart.method = d.pmethod; posCartSave(); render(); const b = document.querySelector(`[data-pmethod="${d.pmethod}"]`); if (b) b.focus(); return true; }
  if (d.ptend) { p.cart.tendered = d.ptend; posCartSave(); render.fresh = true; render(); return true; }
  if ("psell" in d) { posSell(t); return true; }
  if ("pdone" in d) { p.receipt = null; render.fresh = true; render(); const q = $("#posq"); if (q && p.tab === "sell") q.focus(); return true; }
  if ("pprint" in d) { document.body.classList.add("printing-receipt"); window.print(); return true; }
  if (d.preceipt) { p.receipt = p.data.sales.find(s => s.id === d.preceipt) || null; render(); return true; }
  if (d.pcpick) { const c = (p.data.customers || []).find(x => x.id === d.pcpick); if (c) { p.cart.customer = { id: c.id, name: c.name, phone: c.phone }; p.cq = ""; posCartSave(); render.fresh = true; render(); } return true; }
  if ("pcnew" in d) { const v = String(p.cq || "").trim(), phone = /\d{7,}/.test(v.replace(/\D/g, "")) && !/[a-z]{2,}/i.test(v); p.cart.customer = phone ? { phone: v, name: "" } : { name: v, phone: "" }; if (phone) { const nm = prompt("Customer's name (for the receipt and their record):", ""); if (!nm) { p.cart.customer = null; return true; } p.cart.customer.name = nm.trim().slice(0, 80); } p.cq = ""; posCartSave(); render.fresh = true; render(); return true; }
  if ("pcclear" in d) { p.cart.customer = null; posCartSave(); render(); const q = $("#pcq"); if (q) q.focus(); return true; }
  if ("psale" in d) { p.sel = d.psale || null; if (d.pgo || p.tab !== "sales") { p.tab = "sales"; if (p.sel && !posSalesList().some(s => s.id === p.sel)) p.srange = "all"; } render.fresh = true; render(); return true; }
  if (d.psrange) { p.srange = d.psrange; render(); return true; }
  if ("pcsv" in d) { posCsv(); return true; }
  if (d.pcseg) { p.cseg = d.pcseg; render(); return true; }
  if ("pcopen" in d) { posOpenCustomer(d.pcopen); return true; }
  if ("pcedit" in d) { p.tab = "customers"; p.cedit = d.pcedit; render.fresh = true; render(); const f = $("#pc-name"); if (f) f.focus(); return true; }
  if (d.pcsell) { const c = (p.data.customers || []).find(x => x.id === d.pcsell); if (c) { p.cart.customer = { id: c.id, name: c.name, phone: c.phone }; posCartSave(); posGo("sell"); toast(`Selling to ${c.name}.`); } return true; }
  if ("pedit" in d) { p.tab = "stock"; p.edit = d.pedit || null; render.fresh = true; render(); const f = $(d.pedit === "new" ? "#pi-name" : "#pi-n"); if (f) { f.focus(); f.scrollIntoView({ block: "center" }); } return true; }
  if (d.prmitem) { if (confirm("Remove this item from the till? Past sales keep it.")) posAct({ action: "pos-item-remove", id: d.prmitem }, t, () => { p.edit = null; toast("Item removed."); }); return true; }
  return false;
}
window.addEventListener("afterprint", () => document.body.classList.remove("printing-receipt"));
/* Till keyboard: / to search, Enter adds the scanned or first item, F9 completes the sale, 1–5 switch sections */
document.addEventListener("keydown", e => {
  if (S.mode !== "pos" || !S.pos.token || !S.pos.data) return;
  const p = S.pos, typing = /^(TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === "INPUT" && !/^(checkbox|radio|button|submit)$/.test(e.target.type));
  if (e.key === "Escape" && p.receipt) { e.preventDefault(); p.receipt = null; render.fresh = true; render(); return; }
  if (e.key === "F9" && p.tab === "sell") { e.preventDefault(); const b = document.querySelector("[data-psell]"); if (b && !b.disabled) posSell(b); return; }
  if (e.target.id === "posq" && e.key === "Enter") {
    e.preventDefault();
    const v = e.target.value.trim(), hit = posItems().find(i => i.barcode && i.barcode === v.replace(/\s+/g, "")) || null;
    const first = document.querySelector("#till-grid [data-padd]:not(:disabled)");
    if (hit || first) { posAdd(hit ? hit.id : first.dataset.padd); p.q = ""; render.fresh = true; render(); const q = $("#posq"); if (q) q.focus(); }
    else if (v) toast(`Nothing found for “${v}”.`);
    return;
  }
  if (e.target.id === "posq" && e.key === "Escape") { p.q = ""; e.target.value = ""; render(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || p.receipt) return;
  if (e.key === "/" || e.key === "F2") { const q = $("#posq") || $("#piq") || $("#psq") || $("#pcq2"); if (q) { e.preventDefault(); q.focus(); } return; }
  if (/^[1-5]$/.test(e.key)) { e.preventDefault(); posGo(POS_TABS[Number(e.key) - 1]); }
});
function deskDetail() {
  const st = S.staff, o = st.detail;
  if (!st.sel) return `<div class="empty-state">${icon("file", "ic big")}<p><b>Select an order</b></p><p class="muted small">Prescriptions waiting for review are under “To review”.</p></div>`;
  if (!o) return `<p class="muted">Loading…</p>`;
  const p = o.prescriber;
  const months = p && p.issued ? (Date.now() - new Date(p.issued)) / (30.44 * 864e5) : 99;
  const auto = p ? [
    { l: "Prescriber registration number given", ok: has(p.reg) },
    { l: "Clinic address looks Nigerian", ok: /nigeria|lagos|abuja|port harcourt|ikeja|wuse|kano|ibadan|enugu|benin|kaduna|jos|owerri|calabar|abeokuta|yaba|lekki|ilorin|akure/i.test(p.clinic || p.pclinic || "") },
    { l: "Issued within the last 6 months", ok: months <= 6 && months >= 0 }
  ] : [];
  const f = st.file, rxUrl = f && rxFileUrl(f), rxDl = f && `href="${rxUrl}" download="${esc(rxFileName(f, o))}"`;
  // Opened from a blob: address: browsers refuse to open data: addresses in a new tab, so a click on them did nothing
  const fileView = !f ? (o.rx ? `<p class="muted small">No prescription file.</p>` : "")
    : rxIsPdf(f) ? `<p class="rx-actions"><a class="btn btn-primary btn-sm" href="${rxUrl}" target="_blank" rel="noopener">Open prescription PDF</a><a class="btn btn-ghost btn-sm" ${rxDl}>${icon("download", "ic sm")} Download</a></p>`
    : `<button type="button" class="rx-thumb" data-rxview aria-label="Open the prescription full size to zoom and rotate"><img class="rx-img" src="${rxUrl}" alt="Uploaded prescription for order ${esc(o.id)}"><span class="rx-hint">${icon("search", "ic sm")} Open full size</span></button>
      <p class="rx-actions"><button class="btn btn-primary btn-sm" type="button" data-rxview>Zoom and rotate</button><a class="btn btn-ghost btn-sm" href="${rxUrl}" target="_blank" rel="noopener">Open in new tab</a><a class="btn btn-ghost btn-sm" ${rxDl}>${icon("download", "ic sm")} Download</a></p>`;
  const A = o.actions || [];
  const reviewing = A.includes("approve");
  const packing = A.includes("packed"), ticks = (st.packed && st.packed[o.id]) || [];
  const allTicked = o.items.every((_, i) => ticks.includes(i));
  return `<button class="linkbtn desk-back" type="button" data-deskback>← All orders</button>
    <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap"><div><div class="muted small">Order</div><h2 class="mono" style="font-size:1.35rem">${esc(o.id)}</h2><div class="muted small">${stamp(o.createdAt)} · ${esc(o.delivery.label)}</div></div>${statusTag(o)}</div>
    ${progressSteps(o)}
    <div class="desk-print"><button class="btn btn-ghost btn-sm" type="button" data-dreceipt>${icon("download", "ic sm")} ${PAID(o.status) ? "Receipt (PDF)" : "Order summary (PDF)"}</button><button class="btn btn-ghost btn-sm" type="button" data-print>${icon("print", "ic sm")} Print delivery note</button>${waTo(o.customer.phone, waUpdate(o)) ? `<a class="btn btn-ghost btn-sm" href="${esc(waTo(o.customer.phone, waUpdate(o)))}" target="_blank" rel="noopener">${icon("chat", "ic sm")} WhatsApp the customer</a>` : ""}</div>
    ${updatesPanel(o)}
    <div class="review">
      <div style="display:grid;gap:.8rem;align-content:start">
        <dl class="kv"><dt>Customer</dt><dd>${esc(o.customer.name)}</dd><dt>Phone</dt><dd><a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a></dd><dt>Email</dt><dd>${esc(o.customer.email)}</dd>${o.customer.dob ? `<dt>Date of birth</dt><dd>${esc(o.customer.dob)}</dd>` : ""}
          <dt>Deliver to</dt><dd>${esc([o.delivery.addr, o.delivery.landmark, o.delivery.city, o.delivery.state].filter(has).join(", "))}</dd>${o.rider ? `<dt>Rider</dt><dd>${esc(o.rider)}</dd>` : ""}${has(o.delivery.note) ? `<dt>Customer note</dt><dd><b>${esc(o.delivery.note)}</b></dd>` : ""}</dl>
        ${packing ? `<fieldset class="packlist"><legend>Packing checklist <span class="small muted">${ticks.length} of ${o.items.length} ticked</span></legend>${o.items.map((i, n) => `<label class="check"><input type="checkbox" data-pack="${esc(o.id)}" data-n="${n}" ${ticks.includes(n) ? "checked" : ""}><span>${i.qty} × ${esc(i.name)}${i.n > 1 ? ` <span class="muted">(${i.qty * i.n} packs)</span>` : ""} · check batch and expiry</span></label>`).join("")}</fieldset>` : ""}
        <div class="small" style="display:grid;gap:.3rem">${o.items.map(i => `<div class="r"><span>${i.qty} × ${esc(i.name)} ${i.cls === "pom" ? `<span class="tag rx">POM</span>` : ""}${i.age ? `<span class="tag age">18+ ID</span>` : ""}${i.n > 1 ? `<span class="muted"> (${i.qty * i.n} packs)</span>` : ""}</span><span class="num">${NGN(i.total)}</span></div>`).join("")}
          ${o.discount ? `<div class="r"><span>Discount${o.promo ? ` (${esc(o.promo.code)})` : ""}</span><span class="num">−${NGN(o.discount)}</span></div>` : ""}<div class="r"><span>Delivery</span><span class="num">${NGN(o.deliveryFee)}</span></div><div class="r"><b>Total</b><b class="num">${o.priced === false ? "to price" : NGN(o.total)}</b></div></div>
      </div>
      ${o.rx ? `<div style="display:grid;gap:.8rem;align-content:start">
        <h3 class="h4">Prescription</h3>${fileView}
        ${p ? `<dl class="kv"><dt>Prescriber</dt><dd>${esc(p.name || p.pname)}</dd><dt>Reg. no.</dt><dd>${esc(p.reg || p.preg || "Not given")}</dd><dt>Phone</dt><dd>${esc(p.phone || p.pphone)}</dd><dt>Clinic</dt><dd>${esc(p.clinic || p.pclinic)}</dd><dt>Issued</dt><dd>${esc(p.issued || p.pdate)}</dd>${(p.allergies) ? `<dt>Allergies / other meds</dt><dd>${esc(p.allergies)}</dd>` : ""}</dl>` : ""}
        <div class="checks">${auto.map(c => `<div class="small" style="display:flex;gap:.5rem;align-items:center">${c.ok ? `<span class="tag ok">Pass</span>` : `<span class="tag bad">Check</span>`}<span>${c.l}</span></div>`).join("")}</div>
      </div>` : ""}
    </div>
    ${o.status === "pending_review" && !A.includes("approve") ? `<div class="notice info small"><span>A pharmacist needs to review this prescription. It will move to packing once it's approved and paid.</span></div>` : ""}
    ${A.length ? `<form class="f" id="actform" novalidate>
      ${reviewing ? `<fieldset><legend>Pharmacist confirms</legend>
        <label class="check"><input type="checkbox" id="c1" required><span>Prescriber verified against the MDCN or relevant council register</span></label>
        <label class="check"><input type="checkbox" id="c2" required><span>Prescription is signed, legible and unaltered</span></label>
        <label class="check"><input type="checkbox" id="c3" required><span>Medicine, strength and quantity are appropriate for this patient</span></label>
        <label class="check"><input type="checkbox" id="c4" required><span>No item is a controlled medicine (controlled items go to in-store collection)</span></label>
        ${o.rxRequest && o.priced === false ? `<div class="row2"><label for="aitems">Items you'll supply<input id="aitems" placeholder="e.g. Amlodipine 5mg × 28"></label><label for="aprice">Price for these items (₦)<input id="aprice" type="number" min="1" step="0.01" inputmode="decimal"></label></div>` : ""}
      </fieldset>` : ""}
      ${A.includes("dispatched") ? `<label for="arider">Rider taking it<span class="hint">Optional. The customer is told who is coming. Riders can also start deliveries themselves on the rider page.</span><input id="arider" autocomplete="off"></label>` : ""}
      ${A.includes("delivered") && o.deliveryCode ? `<label for="acode">Customer's delivery code<span class="hint">The 4-digit code the customer gives at the door.</span><input id="acode" inputmode="numeric" maxlength="4" autocomplete="off" class="mono"></label>` : ""}
      ${A.some(a => ["info", "reject", "cancel", "delivered"].includes(a)) ? `<label for="anote">${A.includes("delivered") ? "Note" : "Note to the customer"}<span class="hint">${A.includes("delivered") ? (o.deliveryCode ? "Only if there's no code, say why (for example, collected in store)." : "Optional.") : "Required if you ask for information or don't approve."}</span><textarea id="anote" rows="2"></textarea></label>` : ""}
      <div class="actions">${A.map(a => {
        const L2 = { approve: ["Approve and request payment", "btn-success"], info: ["Ask for more information", "btn-ghost"], reject: ["Don't approve", "btn-danger"], resume: ["Back to review", "btn-ghost"], cancel: ["Cancel order", "btn-danger"], packed: ["Mark as packed", "btn-primary"], dispatched: ["Mark out for delivery", "btn-primary"], delivered: ["Mark as delivered", "btn-success"] }[a];
        return `<button class="btn ${L2[1]}" type="button" data-act="${a}" ${S.busy || (a === "packed" && !allTicked) ? "disabled" : ""}>${L2[0]}</button>`; }).join("")}${packing && !allTicked ? `<span class="small muted">Tick every item to mark it packed.</span>` : ""}</div>
    </form>` : ""}
    <div><h3 class="h4" style="margin-bottom:.5rem">Order record</h3><div class="audit">${o.history.slice().reverse().map(l => `<div><span>${stamp(l.t)}</span><b style="font-weight:500">${esc(l.m)}</b></div>`).join("")}</div></div>`;
}

/* Desk: what the customer has been told about this order, and "send the update again" by email and/or SMS */
const UPDATE_LABEL = { pending_review: "Order received", info_needed: "More information needed", rejected: "Prescription not approved", awaiting_payment: "Waiting for payment",
  approved_awaiting_payment: "Approved, ready to pay", paid: "Payment received (with receipt)", packed: "Packed and sealed", out_for_delivery: "On its way", delivered: "Delivered" };
const SMS_LABEL = { paid: "Payment received, with delivery code", approve: "Prescription approved, ready to pay", info: "More information needed", reject: "Prescription not approved",
  packed: "Your order is packed", dispatched: "Your order is on its way", delivered: "Your order has been delivered", reminder: "Waiting for payment" };
function updatesPanel(o) {
  const sent = o.history.filter(h => h.internal && /^(Email|SMS) to customer /.test(h.m)).slice(-6).reverse();
  const smsOn = DEMO || !!(S.staff.list && S.staff.list.sms), label = UPDATE_LABEL[o.status];
  const row = h => { const m = h.m.match(/^(Email|SMS) to customer "(.*)": (sent|NOT sent · (.*))$/) || []; const ok = m[3] === "sent";
    const what = m[2] ? (m[1] === "SMS" ? SMS_LABEL[m[2]] || m[2] : m[2].replace(/ · SYN-\w+$/, "")) : h.m;
    return `<li><span class="tag ${ok ? "ok" : "bad"}">${m[1] || "Message"} ${ok ? "sent" : "not sent"}</span><span>${esc(what)}${ok ? "" : ` <span class="muted">· ${esc(m[4] || "")}</span>`}</span><span class="small muted">${stamp(h.t)}</span></li>`; };
  return `<section class="updates" aria-labelledby="upd-h"><div class="updates-head"><div><h3 class="h4" id="upd-h">Customer updates</h3>
      <p class="small muted">${esc(o.customer.email || "No email")} · ${esc(o.customer.phone || "No phone")}. They're emailed${smsOn ? " and texted" : ""} at every step automatically.</p></div>
    ${label ? `<div class="updates-btns" role="group" aria-label="Send the update again"><span class="small"><b>Send again:</b> ${esc(label)}</span>
      <button class="btn btn-ghost btn-sm" type="button" data-notify="email">${icon("chat", "ic sm")} Email</button>
      <button class="btn btn-ghost btn-sm" type="button" data-notify="sms" ${smsOn ? "" : "disabled title=\"Add TERMII_API_KEY in the hosting settings to send texts\""}>${icon("phone", "ic sm")} SMS</button>
      ${smsOn ? `<button class="btn btn-secondary btn-sm" type="button" data-notify="both">Both</button>` : ""}</div>` : ""}</div>
    ${sent.length ? `<ul class="updates-log">${sent.map(row).join("")}</ul>` : `<p class="small muted">${DEMO ? "In the design preview nothing is sent." : "Nothing sent yet."}</p>`}
    ${smsOn ? "" : `<p class="small muted">Texts switch on when TERMII_API_KEY is added in the hosting settings.</p>`}</section>`;
}
async function notifyAgain(via, btn) {
  const st = S.staff, o = st.detail; if (!o) return;
  btn.disabled = true;
  try {
    const r = await api.staffAct(st.token, { id: o.id, action: "notify", via, by: st.name });
    st.detail = r.order;
    const say = (k, res) => res ? (res.ok ? `${k} sent` : `${k} NOT sent (${res.why})`) : "";
    toast([say("Email", r.sent.email), say("SMS", r.sent.sms)].filter(Boolean).join(" · ") || "Nothing to send.");
  } catch (e) { if (e.status === 401) return signOut(); toast(e.message); }
  render.fresh = true; render();
}

/* ---------- Shell: top bar, footer details, directory, drawer ---------- */
function renderShell() {
  document.documentElement.lang = CFG.site.locale || "en";
  const yr = $("#year"); if (yr) yr.textContent = new Date().getFullYear();
  const syr = $("#staff-year"); if (syr) syr.textContent = new Date().getFullYear();
  orgLd();
  const hours = () => { const el = $("#topbar-hours"); if (el) el.innerHTML = openStatus(); };
  hours(); clearInterval(renderShell.t); renderShell.t = setInterval(hours, 60000);
  $("#topbar-mid").innerHTML = addressLine ? `Visit our pharmacy at ${esc(addressLine)} ${link("/contact", "Contact Us")}` : `Genuine medicines, checked by our pharmacists ${link("/contact", "Contact Us")}`;
  $("#topbar-right").innerHTML = (has(B.phone) ? `<span class="callus">Call Us: ${phoneText()}</span>` : "") +
    `<span class="social">${has(B.facebook) ? `<a href="${esc(B.facebook)}" target="_blank" rel="noopener" aria-label="Synako on Facebook"><svg viewBox="0 0 24 24"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.3v7A10 10 0 0 0 22 12z"/></svg></a>` : ""}${has(B.instagram) ? `<a href="${esc(B.instagram)}" target="_blank" rel="noopener" aria-label="Synako on Instagram"><svg viewBox="0 0 24 24"><path d="M12 7.3a4.7 4.7 0 1 0 0 9.4 4.7 4.7 0 0 0 0-9.4zm0 7.7a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm6-7.9a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0zM21.9 8c0-1.7-.4-3.2-1.6-4.4S17.7 2.1 16 2c-1.7-.1-6.4-.1-8.1 0-1.7.1-3.2.5-4.4 1.6S2 6.3 2 8c-.1 1.7-.1 6.4 0 8.1.1 1.7.5 3.2 1.6 4.4s2.7 1.6 4.4 1.6c1.7.1 6.4.1 8.1 0 1.7-.1 3.2-.5 4.4-1.6s1.6-2.7 1.6-4.4c.1-1.7.1-6.4-.2-8.1z"/></svg></a>` : ""}</span>`;
  const rows = [["Premises", L.pcnPremises], ["E-pharmacy licence", L.pcnEPharmacy], ["Superintendent", [L.superintendentName, L.superintendentPcnReg && "PCN " + L.superintendentPcnReg].filter(has).join(", ")], ["Address", addressLine], ["Phone", [B.phone, B.phone2].filter(has).join(" · ")]].filter(([, v]) => has(v));
  $("#reg").innerHTML = `${has(L.ropseImage) ? `<a href="${esc(L.ropseLink || "/licences")}" ${has(L.ropseLink) ? 'target="_blank" rel="noopener"' : "data-link"}><img class="ropse-img" src="${esc(L.ropseImage)}" alt="PCN Registered Online Pharmacy Sites Emblem" width="72" height="72"></a>` : ""}
    <div><p class="reg-title">Registered with the Pharmacy Council of Nigeria</p>${rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}<p class="small">Open ${esc(H.label)}</p></div>`;
  const wa = waLink("Hello Synako, I'd like to order."), comm = communityLink(), fw = $("#footer-wa");
  if (fw) fw.innerHTML = (wa ? `<li><a href="${esc(wa)}" target="_blank" rel="noopener">Order on WhatsApp</a></li>` : "") + (comm ? `<li><a href="${esc(comm)}" target="_blank" rel="noopener">WhatsApp community</a></li>` : "");
  $("#drawer-foot").innerHTML = `${has(B.phone) ? `<span>Pharmacist line: ${phoneText()}</span>` : ""}<span>Open ${esc(H.label)}</span>`;
  const col = cats => cats.map(c => `<li><a href="/products/${c.id}" data-link>${c.name} <span>${P.filter(p => p.cat === c.id).length}</span></a></li>`).join("");
  const dcol = (id, extra) => { const d = dept(id); return `<div><h2>${icon(d.icon, "ic sm")} ${esc(d.name)}</h2><ul>${col(deptCats(id))}</ul>${link(fpath(id), `All ${esc(d.short.toLowerCase())} <span aria-hidden="true">→</span>`, "dir-all")}${extra || ""}</div>`; };
  $("#directory").innerHTML = dcol("otc") + dcol("pom", link("/prescriptions", "Send a prescription <span aria-hidden=\"true\">→</span>", "dir-all") + link("/controlled-medicines", "Controlled medicines: in store only <span aria-hidden=\"true\">→</span>", "dir-all"))
    + `<div>${["equipment", "surgical"].map(id => `<h2>${icon(dept(id).icon, "ic sm")} ${esc(dept(id).name)}</h2><ul>${col(deptCats(id))}</ul>`).join("")}${link("/wholesale", "Wholesale &amp; trade quotes <span aria-hidden=\"true\">→</span>", "dir-all")}</div>`
    + `<div>${["personal-care", "provisions", "wines"].map(id => `<h2>${icon(dept(id).icon, "ic sm")} ${esc(dept(id).name)}</h2><ul>${col(deptCats(id))}</ul>`).join("")}</div>`;
}
const drawer = () => $("#drawer");
let lastFocus = null;
function openDrawer() {
  lastFocus = document.activeElement;
  drawer().hidden = false;
  requestAnimationFrame(() => drawer().classList.add("open"));
  $("#menu-toggle").setAttribute("aria-expanded", "true");
  document.body.classList.add("lock-scroll");
  const first = drawer().querySelector(".drawer-close"); if (first) first.focus();
}
function closeDrawer(silent) {
  const d = drawer(); if (!d || d.hidden) return;
  d.classList.remove("open");
  $("#menu-toggle").setAttribute("aria-expanded", "false");
  document.body.classList.remove("lock-scroll");
  if (silent) d.hidden = true; else setTimeout(() => { d.hidden = true; }, 200);
  if (!silent && lastFocus) lastFocus.focus();
}

/* ---------- Search engines and link previews ---------- */
/* Canonical address: site.url from config, unless the visitor is already on a custom domain (so links stay right
   even before site.url is updated after connecting one) */
const SITE_URL = (() => {
  const conf = String(CFG.site.url || location.origin).replace(/\/$/, "");
  try { const h = location.hostname; if (location.protocol === "https:" && h && !/(\.vercel\.app|localhost)$/.test(h) && new URL(conf).hostname !== h) return location.origin; } catch (e) { /* keep config */ }
  return conf;
})();
const DEFAULT_DESC = "Retail and wholesale pharmacy in Nigeria: genuine NAFDAC-registered medicines, medical equipment, surgical supplies, provisions and drinks. Buy single packs or in bulk, send a prescription and get delivery nationwide.";
function metaTag(attr, key) {
  let m = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!m) { m = document.createElement("meta"); m.setAttribute(attr, key); document.head.appendChild(m); }
  return m;
}
function setLd(id, data) {
  let el = document.getElementById(id);
  if (!data) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("script"); el.type = "application/ld+json"; el.id = id; document.head.appendChild(el); }
  el.textContent = JSON.stringify(data);
}
function pageMeta() {
  const strip = t => String(t).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&[^;]+;/g, "");
  if (S.mode === "staff") return { title: "Pharmacist Desk", noindex: true };
  if (S.mode === "rider") return { title: "Rider deliveries", noindex: true };
  if (S.mode === "pos") return { title: "Till", noindex: true };
  switch (S.view) {
    case "home": return { title: "", desc: DEFAULT_DESC };
    case "shop": {
      const t = strip(filterTitle());
      return { title: t, desc: S.filter === "pom" || (cat(S.filter) && cat(S.filter).cls === "pom")
        ? `${t} from Synako Pharmacy. Upload a valid prescription; our pharmacist checks it before you pay.`
        : `Shop ${t.toLowerCase()} from Synako Pharmacy, a registered Nigerian retail and wholesale pharmacy. Buy single packs or in bulk, with delivery across Nigeria.`, noindex: !!S.q };
    }
    case "product": {
      const p = prod(S.product), rx = p.cls === "pom";
      return { title: p.name, desc: `${p.name} (${p.pack}). ${p.use}${rx ? " Prescription only." : ""}`, type: "product",
        ld: rx || p.age ? null : { "@context": "https://schema.org", "@type": "Product", name: p.name, description: p.use, sku: p.id, category: cat(p.cat).name,
          brand: { "@type": "Brand", name: p.brand === "Generic" ? "Synako Pharmacy" : p.brand },
          image: p.photo ? `${SITE_URL}/${p.photo}` : undefined,
          offers: { "@type": "Offer", price: String(nowPrice(p)), priceCurrency: CFG.site.currency, availability: "https://schema.org/InStock", url: `${SITE_URL}/product/${p.id}`, seller: { "@type": "Organization", name: B.name } } } };
    }
    case "controlled": return { title: "Controlled medicines", desc: "Controlled medicines are not sold online. How to collect one from Synako Pharmacy in store with your original prescription and photo ID." };
    case "rx": return { title: "Send a prescription", desc: "Upload a valid prescription online. Synako's pharmacist checks it, and you pay only once it's approved." };
    case "page": { const c = (CONTENT[S.page] || CONTENT.about)(); return { title: c.title, desc: strip(c.lead || "") || DEFAULT_DESC }; }
    case "basket": return { title: "Your basket", noindex: true };
    case "checkout": return { title: "Checkout", noindex: true };
    case "track": return { title: "Track your order", noindex: true };
    case "journal": {
      const p = S.post && jPosts().find(x => x.id === S.post);
      if (!p) return S.post ? { title: "Journal", noindex: true } : { title: "Journal", desc: "News from Synako Pharmacy: a note from the counter every day, the week's orders and deliveries, customer stories and health tips from our pharmacists." };
      return { title: p.title, desc: jExcerpt(p, 155), type: "article", ld: { "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, datePublished: p.date, articleSection: jKind(p).name,
        author: { "@type": "Organization", name: p.author || B.name }, publisher: { "@type": "Organization", name: B.name, logo: { "@type": "ImageObject", url: SITE_URL + "/assets/logo@2x.png" } }, url: `${SITE_URL}/journal/${p.id}`, image: SITE_URL + "/assets/og-image.jpg" } };
    }
    default: return { title: "Page not found", noindex: true };
  }
}
function applyMeta() {
  const m = pageMeta(), brand = B.name || "Synako Pharmacy";
  const title = m.title ? `${m.title} | ${brand}` : `${brand} · Your Pathway to Health and Wellness`;
  const url = SITE_URL + (S.mode !== "shop" ? pathFor() : pathFor());
  document.title = title;
  metaTag("name", "description").setAttribute("content", m.desc || DEFAULT_DESC);
  metaTag("name", "robots").setAttribute("content", m.noindex ? "noindex, nofollow" : "index, follow");
  metaTag("property", "og:title").setAttribute("content", title);
  metaTag("property", "og:description").setAttribute("content", m.desc || DEFAULT_DESC);
  metaTag("property", "og:url").setAttribute("content", url);
  metaTag("property", "og:type").setAttribute("content", m.type === "product" || m.type === "article" ? m.type : "website");
  let c = document.head.querySelector('link[rel="canonical"]');
  if (!c) { c = document.createElement("link"); c.rel = "canonical"; document.head.appendChild(c); }
  c.href = url;
  setLd("ld-page", m.ld || null);
}
function orgLd() {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const hours = Object.keys(H.open).map(d => ({ "@type": "OpeningHoursSpecification", dayOfWeek: days[d], opens: H.open[d][0], closes: H.open[d][1] }));
  const ld = { "@context": "https://schema.org", "@type": "Pharmacy", name: B.name, url: SITE_URL + "/", logo: SITE_URL + "/assets/logo@2x.png", image: SITE_URL + "/assets/og-image.jpg",
    slogan: "Your Pathway to Health and Wellness", areaServed: CFG.site.country, currenciesAccepted: CFG.site.currency, paymentAccepted: "Card, Bank transfer, USSD", openingHoursSpecification: hours };
  if (has(B.phone)) ld.telephone = B.phone;
  if (has(B.email)) ld.email = B.email;
  if (has(B.companyName)) ld.legalName = B.companyName;
  if (addressLine) ld.address = { "@type": "PostalAddress", streetAddress: B.address, addressLocality: B.city, addressRegion: B.state, addressCountry: CFG.site.country };
  const same = [B.facebook, B.instagram].filter(has); if (same.length) ld.sameAs = same;
  setLd("ld-org", ld);
  setLd("ld-site", { "@context": "https://schema.org", "@type": "WebSite", name: B.name, url: SITE_URL + "/",
    potentialAction: { "@type": "SearchAction", target: SITE_URL + "/products?q={search_term_string}", "query-input": "required name=search_term_string" } });
}

/* ---------- Render ---------- */
function renderCount() { const n = S.cart.reduce((s, l) => s + l.q, 0) + (S.rxRequest ? 1 : 0); document.querySelectorAll("[data-count]").forEach(b => { b.textContent = n; b.hidden = !n; }); const bl = $("#basket-link"); if (bl) bl.setAttribute("aria-label", `Basket, ${n} item${n === 1 ? "" : "s"}`); }
function render(scroll) {
  const staff = S.mode !== "shop", rider = S.mode === "rider", till = S.mode === "pos";
  $("#shell-customer").hidden = staff; $("#shell-staff").hidden = !staff;
  clearInterval(deskTimer); clearInterval(trackTimer); clearInterval(riderTimer); clearInterval(posTimer);
  let title;
  if (staff) {
    deskFonts();
    // The desk and rider page refresh themselves; keep whatever staff were typing (notes, codes, searches) and where the cursor was
    const view = $("#staff-view"), a = document.activeElement;
    const typed = render.fresh ? [] : [...view.querySelectorAll("input[id], textarea[id], select[id]")].map(el => [el.id, el.type === "checkbox" ? el.checked : el.value]);
    const keep = a && a.id && view.contains(a) ? [a.id, a.selectionStart, a.selectionEnd] : null;
    render.fresh = false;
    if (till && !S.pos.cart) S.pos.cart = posCartLoad();
    view.innerHTML = till ? vPos() : rider ? vRider() : vStaff(); title = till ? "Till" : rider ? "Rider deliveries" : "Pharmacist Desk";
    typed.forEach(([id, v]) => { const el = document.getElementById(id); if (el && view.contains(el)) { if (el.type === "checkbox") el.checked = v; else if (el.type !== "password" || v) el.value = v; } });
    if (keep) { const el = document.getElementById(keep[0]); if (el) { el.focus(); try { el.setSelectionRange(keep[1], keep[2]); } catch (e) { /* not a text box */ } } }
    $(".staff-title").textContent = till ? "Till · Point of sale" : rider ? "Rider deliveries" : "Pharmacist Desk";
    $(".staff-head .eyebrow").textContent = till ? "Synako Pharmaceutical LTD · Counter" : rider ? "Synako Pharmaceutical LTD · Riders" : "Synako Pharmaceutical LTD";
    if (rider || (till && !(S.pos.token && S.pos.data))) $("#staff-stats").innerHTML = "";
    $("#shell-staff").classList.toggle("is-pos", till);
    $("#staff-signout").hidden = !(till ? S.pos.token : rider ? S.rider.token : S.staff.token);
    if (till && S.pos.token) posTimer = setInterval(() => { if (!document.hidden) loadPos(true); }, 30000);
    if (!rider && S.staff.token) deskTimer = setInterval(() => loadDesk(true), 10000);
    if (rider && S.rider.token) riderTimer = setInterval(() => loadRider(true), 20000);
    const waiting = till ? 0 : !rider && S.staff.list ? (c => c.pack + c.review)(deskCounts(S.staff.list)) : rider && S.rider.list ? S.rider.list.filter(d => d.status === "packed").length : 0;
    if (waiting) title = `(${waiting}) ${title}`;
  } else {
    const V = { home: vHome, shop: vShop, product: vProduct, controlled: vControlled, basket: vBasket, checkout: vCheckout, rx: vRx, track: vTrack, page: vPage, journal: vJournal, notfound: vNotFound }[S.view] || vHome;
    $("#view").innerHTML = V();
    renderCount();
    waFab();
    $("#desk-link").hidden = !S.staff.token; // staff signed in on this device get a shortcut back to the desk
    if (S.view === "track" && S.track && !S.track.needsRx && !["delivered", "rejected", "cancelled"].includes(S.track.status)) trackTimer = setInterval(() => loadTrack(), 15000);
    const here = pathFor();
    document.querySelectorAll(".nav a[data-link], .drawer a[data-link]").forEach(a => {
      const h = a.getAttribute("href");
      const cur = h === here || (h === "/products" && S.view === "shop" && S.filter === "all") || (h === "/track" && S.view === "track") || (h === "/journal" && S.view === "journal");
      if (cur) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }
  applyMeta();
  if (staff && /^\(\d+\)/.test(title)) document.title = `${title} | ${B.name}`;
  if (scroll) window.scrollTo(0, 0);
  const err = $("#form-error"); if (err && S.error) err.focus();
  const chip = document.querySelector('.chips [aria-current="page"]'); // keep the chosen chip in view on phones
  if (chip) chip.parentNode.scrollLeft = chip.offsetLeft - chip.parentNode.offsetLeft - 16;
}

/* Real photos replace the drawn images as soon as they load */
document.addEventListener("load", e => { const t = e.target; if (t.tagName === "IMG" && t.hasAttribute("data-swap")) t.parentNode.classList.add("has-img"); }, true);
document.addEventListener("error", e => { const t = e.target; if (t.tagName === "IMG" && t.hasAttribute("data-swap")) t.remove(); }, true);

function addToCart(id, q, u) {
  const p = prod(id); u = u || "1";
  if (p.age && !ageOK()) { go("/product/" + id); return; }
  const unit = U(p, u), max = PR.maxQty(p, unit);
  const l = S.cart.find(x => x.id === id && x.u === u);
  if (l) l.q = Math.min(max, l.q + q); else S.cart.push({ id, q: Math.min(max, q), u });
  saveCart();
  const what = unit.n > 1 ? `${q} × ${unit.label.toLowerCase()} of ${p.name}` : p.name;
  toast(p.cls === "pom" ? `Added ${what}. Upload your prescription at checkout.` : `Added ${what} to your basket.`);
  renderCount();
}
function saveForm() {
  const f = document.querySelector("form.f[id^='f']"); if (!f) return;
  new FormData(f).forEach((val, key) => { if (typeof File !== "undefined" && val instanceof File) return; S.form[key] = val; });
  f.querySelectorAll("input[type=checkbox]").forEach(c => { S.form[c.name] = c.checked; });
}
function doSearch(q) { S.q = q.trim().slice(0, 80); S.filter = "all"; $("#q").value = S.q; closeSuggest(); go("/products"); }

/* Prescription upload: photos are resized in the browser to keep uploads small */
function readAsDataURL(file) { return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error("We couldn't read that file.")); r.readAsDataURL(file); }); }
async function prepFile(file) {
  if (file.type === "application/pdf") {
    if (file.size > 650 * 1024) throw new Error("That PDF is too large. Please upload one under 650 KB, or take a photo instead.");
    return { name: file.name, data: await readAsDataURL(file) };
  }
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Please upload a JPG, PNG or PDF file.");
  const url = URL.createObjectURL(file);
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("We couldn't open that photo. Please try a JPG or PNG.")); i.src = url; });
  let max = 1800, quality = 0.82, data = "";
  for (let k = 0; k < 6; k++) {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
    const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
    data = cv.toDataURL("image/jpeg", quality);
    if (data.length <= 860 * 1024) break;
    max *= 0.8; quality = Math.max(0.5, quality - 0.08);
  }
  URL.revokeObjectURL(url);
  return { name: file.name.replace(/\.\w+$/, "") + ".jpg", data };
}

/* ---------- Email typo check: "ada@gmial.com" → suggest "ada@gmail.com" ---------- */
const MAIL_DOMAINS = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "ymail.com", "live.com", "aol.com", "yahoo.co.uk", "hotmail.co.uk", "googlemail.com"];
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity);
  return d[a.length][b.length];
}
function emailFix(email) {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(email || "").trim().toLowerCase()); if (!m) return "";
  const dom = m[2]; if (MAIL_DOMAINS.includes(dom)) return "";
  let best = "", score = 3;
  MAIL_DOMAINS.forEach(d => { const s = editDistance(dom, d); if (s < score) { score = s; best = d; } });
  return best ? `${m[1]}@${best}` : "";
}
function showEmailFix() {
  const input = $("#em"), box = $("#em-fix"); if (!input || !box) return;
  const fix = emailFix(input.value);
  box.innerHTML = fix ? `Did you mean <button type="button" class="linkbtn" data-emfix="${esc(fix)}">${esc(fix)}</button>?` : "";
}

/* ---------- Search suggestions (header search box) ---------- */
const POPULAR_SEARCHES = ["Paracetamol", "Vitamin C", "Malaria test", "Face masks", "Gloves", "Stethoscope", "Bathroom scale", "Milo", "Cornflakes"];
const SG = { items: [], active: -1 };
const hl = (text, q) => { const t = esc(text), n = esc(String(q || "").trim()); if (n.length < 2) return t; const i = t.toLowerCase().indexOf(n.toLowerCase()); return i < 0 ? t : t.slice(0, i) + "<mark>" + t.slice(i, i + n.length) + "</mark>" + t.slice(i + n.length); };
function openSuggest() {
  const input = $("#q"), box = $("#suggest"); if (!input || !box) return;
  const q = input.value.trim();
  let html = "", items = [];
  if (!q) {
    items = POPULAR_SEARCHES.map(t => ({ q: t }));
    html = `<p class="sg-head">Popular searches</p><div class="sg-chips">${items.map((it, i) => `<a id="sg-${i}" role="option" class="sg-chip" href="/products?q=${encodeURIComponent(it.q)}" data-sgq="${esc(it.q)}" aria-selected="false">${esc(it.q)}</a>`).join("")}</div>`;
  } else {
    const found = searchAll(q, true), all = searchAll(q).length, n = norm(q);
    const places = [...DEPTS.map(d => ({ f: d.id, name: d.name })), ...CATS.map(c => ({ f: c.id, name: c.name, age: c.age })), ...DOSES.map(([f, name]) => ({ f, name }))]
      .filter(x => n.length > 1 && norm(x.name).includes(n)).slice(0, 3);
    if (hiddenAlcohol(q) && !places.some(x => x.f === "wines")) places.push({ f: "wines", name: "Wines & spirits (18+)" });
    items = found.slice(0, 6).map(p => ({ p })).concat(places.map(x => ({ place: x })), [{ q, all: found.length }]);
    let i = -1;
    html = (found.length ? `<p class="sg-head">Products</p>` + found.slice(0, 6).map(p => { i++; return `<a id="sg-${i}" role="option" class="sg-item" href="/product/${p.id}" data-link aria-selected="false">
        <span class="sg-thumb" aria-hidden="true">${art(p)}</span><span class="sg-text"><b>${hl(p.name, q)}</b><span>${esc(p.pack)}${p.cls === "pom" ? " · Prescription" : ""}${p.out ? " · Out of stock" : ""}</span></span><span class="sg-price num">${NGN(p.price)}</span></a>`; }).join("")
        : `<p class="sg-empty">No products match “${esc(q)}”. Try a generic name, or ask our pharmacist.</p>`)
      + (places.length ? `<p class="sg-head">Departments</p>` + places.map(x => { i++; return `<a id="sg-${i}" role="option" class="sg-item place" href="${fpath(x.f)}" data-link aria-selected="false">${icon("box", "ic sm")}<span class="sg-text"><b>${hl(x.name, q)}</b></span></a>`; }).join("") : "")
      + (i++, `<a id="sg-${i}" role="option" class="sg-all" href="/products?q=${encodeURIComponent(q)}" data-sgq="${esc(q)}" aria-selected="false">See all ${all} result${all === 1 ? "" : "s"} for “${esc(q)}” →</a>`);
  }
  SG.items = items; SG.active = -1;
  box.innerHTML = html; box.hidden = false;
  input.setAttribute("aria-expanded", "true"); input.removeAttribute("aria-activedescendant");
}
function closeSuggest() {
  const input = $("#q"), box = $("#suggest"); if (!box || box.hidden) return;
  box.hidden = true; SG.active = -1;
  if (input) { input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
}
function moveSuggest(d) {
  const opts = [...document.querySelectorAll("#suggest [role=option]")]; if (!opts.length) return;
  SG.active += d; // -1 means back in the text box
  if (SG.active >= opts.length) SG.active = -1; else if (SG.active < -1) SG.active = opts.length - 1;
  opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === SG.active)));
  const input = $("#q");
  if (SG.active >= 0) { input.setAttribute("aria-activedescendant", opts[SG.active].id); opts[SG.active].scrollIntoView({ block: "nearest" }); }
  else input.removeAttribute("aria-activedescendant");
}
let sgTimer;
document.addEventListener("input", e => {
  if (e.target.id === "q") { clearTimeout(sgTimer); sgTimer = setTimeout(openSuggest, 60); }
  if (e.target.id === "em") showEmailFix();
  if (e.target.id === "cmdk-q") { S.staff.cq = e.target.value; S.staff.ci = 0; cmdkRefresh(); }
  if (e.target.id === "shq") { S.staff.shq = e.target.value; render(); }
  if (e.target.id === "deskq") { S.staff.q = e.target.value; refreshQueue(); }
  if (S.mode === "pos") {
    const p = S.pos, id = e.target.id, v = e.target.value;
    if (id === "posq") { p.q = v; const g = $("#till-grid"); if (g) g.innerHTML = posTiles(); }
    else if (id === "pcq") { p.cq = v; render(); }
    else if (id === "pdisc" || id === "ptend") { p.cart[id === "pdisc" ? "discount" : "tendered"] = v.replace(/[^\d.]/g, ""); posCartSave(); render(); }
    else if (id === "pref") { p.cart.reference = v; posCartSave(); }
    else if (id === "psq") { p.sq = v; render(); }
    else if (id === "pcq2") { p.cq2 = v; render(); }
    else if (id === "piq") { p.iq = v; const l = $("#invlist"); if (l) l.innerHTML = posStockRows(); }
  }
  if (e.target.id === "stockq") { S.staff.stockQ = e.target.value; const l = $("#stocklist"); if (l) l.innerHTML = stockRows(); }
});
document.addEventListener("focusin", e => { if (e.target.id === "q") openSuggest(); });
document.addEventListener("click", e => {
  const opt = e.target.closest && e.target.closest("[data-cmd]");
  if (opt) { cmdkRun(Number(opt.dataset.cmd)); return; }
  if (e.target.matches && e.target.matches("[data-cmdkclose]")) cmdkClose();
});
document.addEventListener("mousemove", e => {
  const opt = e.target.closest && e.target.closest("[data-cmd]");
  if (opt && S.staff.cmdk && Number(opt.dataset.cmd) !== S.staff.ci) { S.staff.ci = Number(opt.dataset.cmd); document.querySelectorAll("#cmdk-list [role=option]").forEach((o, i) => o.setAttribute("aria-selected", String(i === S.staff.ci))); const q = $("#cmdk-q"); if (q) q.setAttribute("aria-activedescendant", "cmdk-" + S.staff.ci); }
});
/* Desk keyboard shortcuts, for the counter computer */
document.addEventListener("keydown", e => {
  if (S.mode !== "staff" || !S.staff.token || !S.staff.list) return;
  const st = S.staff;
  if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) { e.preventDefault(); if (st.cmdk) cmdkClose(); else cmdkOpen(); return; }
  if (st.cmdk) { // the palette owns the keyboard while it's open
    if (e.key === "Escape") { e.preventDefault(); cmdkClose(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = cmdkList.length; if (n) { st.ci = ((st.ci || 0) + (e.key === "ArrowDown" ? 1 : -1) + n) % n; cmdkRefresh(); } }
    else if (e.key === "Enter") { e.preventDefault(); cmdkRun(st.ci || 0); }
    else if (e.key === "Tab") { e.preventDefault(); const q = $("#cmdk-q"); if (q) q.focus(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const typing = /^(TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === "INPUT" && !/^(checkbox|radio|button|submit)$/.test(e.target.type));
  if (e.key === "Escape") { if (S.staff.keys) S.staff.keys = false; else if (typing) { e.target.blur(); return; } else { S.staff.sel = null; S.staff.detail = null; } render(); return; }
  if (typing) return;
  if (/^[1-9]$/.test(e.key)) { goDesk(DESK_TABS[Number(e.key) - 1]); e.preventDefault(); return; }
  if (e.key === "/") { const q = $("#deskq") || $("#stockq"); if (q) { q.focus(); e.preventDefault(); } return; }
  if (e.key === "?") { S.staff.keys = !S.staff.keys; render(); return; }
  if (e.key === "r" || e.key === "R") { loadDesk(); return; }
  if (["j", "k", "ArrowDown", "ArrowUp"].includes(e.key) && !["overview", "requests", "stock", "supply", "journal"].includes(S.staff.tab)) {
    const shown = queueFilter(deskGroup()); if (!shown.length) return;
    const i = shown.findIndex(o => o.id === S.staff.sel), step = e.key === "j" || e.key === "ArrowDown" ? 1 : -1;
    const next = shown[i < 0 ? 0 : Math.min(shown.length - 1, Math.max(0, i + step))];
    e.preventDefault(); loadDeskOrder(next.id);
    setTimeout(() => { const b = document.querySelector(`[data-sel="${next.id}"]`); if (b) b.scrollIntoView({ block: "nearest" }); }, 0);
  }
});
document.addEventListener("focusout", e => { if (e.target.closest && e.target.closest("#search-form")) setTimeout(() => { if (!document.activeElement || !document.activeElement.closest("#search-form")) closeSuggest(); }, 120); });
document.addEventListener("keydown", e => {
  if (e.target.id !== "q") return;
  const box = $("#suggest");
  if (e.key === "ArrowDown") { if (box.hidden) openSuggest(); moveSuggest(1); e.preventDefault(); }
  else if (e.key === "ArrowUp") { moveSuggest(-1); e.preventDefault(); }
  else if (e.key === "Escape") { if (!box.hidden) { closeSuggest(); e.preventDefault(); } }
  else if (e.key === "Enter" && SG.active >= 0) { const o = document.querySelectorAll("#suggest [role=option]")[SG.active]; if (o) { e.preventDefault(); o.click(); } }
});

const PAID = st => ["paid", "packed", "out_for_delivery", "delivered"].includes(st);
/* The server always sends payment ({ status: "unpaid" } before paying), so check what it says, not that it exists */
const isPaid = o => (o.payment && o.payment.status === "paid") || PAID(o.status);
async function downloadReceipt(o, btn) {
  if (!window.SYNAKO_RECEIPT) { toast("Receipts aren't available right now. Please try again later."); return; }
  btn.disabled = true;
  try { const name = await window.SYNAKO_RECEIPT.download(o); toast(`Saved ${name}`); }
  catch (e) { toast("We couldn't make the PDF. Please try again."); }
  btn.disabled = false;
}
function downloadCsv() {
  const d = S.staff.list; if (!d || !d.orders.length) { toast("No orders to download yet."); return; }
  const cell = v => { const t = String(v == null ? "" : v); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${t.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : t; };
  const rows = [["Order", "Placed", "Status", "Customer", "Items", "Delivery", "Total (NGN)", "Prescription"]]
    .concat(d.orders.map(o => [o.id, new Date(o.createdAt).toLocaleString("en-GB", { timeZone: CFG.site.timezone }), o.statusLabel, o.customer, o.items.join("; "), o.speed, o.priced ? o.total : "", o.rx ? "Yes" : "No"]));
  const blob = new Blob(["\ufeff" + rows.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `synako-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
async function shareProduct() {
  const p = prod(S.product), url = `${SITE_URL}/product/${p.id}`;
  try { if (navigator.share) { await navigator.share({ title: p.name, text: `${p.name} at ${B.name}`, url }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url); toast("Link copied. Paste it anywhere to share."); } catch (e) { toast(url); }
}
function reorder() {
  const o = S.track; if (!o) return;
  let added = 0, skipped = 0;
  o.items.forEach(i => {
    const p = prod(i.id), u = i.unit || "1";
    if (!p || p.out || !U(p, u) || (p.age && !ageOK())) { if (i.id !== "rx-request") skipped++; return; }
    const l = S.cart.find(x => x.id === p.id && x.u === u), max = PR.maxQty(p, U(p, u));
    if (l) l.q = Math.min(max, l.q + i.qty); else S.cart.push({ id: p.id, q: Math.min(max, i.qty), u });
    added++;
  });
  saveCart();
  toast(added ? `Added ${added} item${added === 1 ? "" : "s"} to your basket${skipped ? `. ${skipped} couldn't be added (out of stock or unavailable)` : ""}.` : "These items can't be ordered again right now.");
  if (added) go("/basket");
}
/* Desk: stock list with search; one click marks a product out of stock or back in stock */
function stockRows() {
  const q = norm(S.staff.stockQ || "");
  const list = P.filter(p => !q || norm([p.name, p.generic, p.brand, cat(p.cat).name].join(" ")).includes(q))
    .sort((a, b) => (b.out - a.out) || ((S.staff.list.low || []).includes(b.id) - (S.staff.list.low || []).includes(a.id)) || a.name.localeCompare(b.name)).slice(0, 80);
  const waiting = id => (S.staff.list.requests || []).filter(r => r.type === "restock" && r.product === id && r.status === "new").length;
  const low = new Set(S.staff.list.low || []);
  return list.length ? list.map(p => `<div class="stock-row${p.out ? " out" : low.has(p.id) ? " low" : ""}"><span><b>${esc(p.name)}</b>${!p.out && low.has(p.id) ? ` <span class="tag warn">Running low</span>` : ""}<span class="small muted">${esc(p.pack)} · ${esc(dept(p.dept).short)}${waiting(p.id) ? ` · <b>${waiting(p.id)} waiting</b>` : ""}</span></span>
    ${p.outInData ? `<span class="small muted">Out in js/data.js</span>` : `<span class="stock-btns">${p.out ? "" : `<button class="btn btn-sm btn-ghost" type="button" data-low="${esc(p.id)}" data-on="${low.has(p.id) ? "" : "1"}">${low.has(p.id) ? "Not low" : "Running low"}</button>`}<button class="btn btn-sm ${p.out ? "btn-primary" : "btn-ghost"}" type="button" data-stock="${esc(p.id)}" data-out="${p.out ? "" : "1"}">${p.out ? "Mark back in stock" : "Mark out of stock"}</button></span>`}</div>`).join("")
    : `<p class="muted small">No products match.</p>`;
}
function stockPanel() {
  return `<section class="panel stock"><div class="stock-head"><div><h2 class="h3">Stock</h2><p class="small muted">Out-of-stock products stay on the shop but can't be ordered. When you mark one back in stock, customers who asked by email are told automatically; phone requests stay under Messages for you to call.</p></div>
    <label for="stockq" class="sr">Search products</label><input id="stockq" type="search" placeholder="Search products" value="${esc(S.staff.stockQ || "")}" autocomplete="off"></div>
    <div id="stocklist">${stockRows()}</div></section>`;
}
async function setStock(id, out, btn) {
  btn.disabled = true;
  try {
    const r = DEMO ? { out: P.filter(p => p.id === id ? out : p.out && !p.outInData).map(p => p.id), told: 0 } : await call("staff/orders", { method: "POST", body: { action: "stock", id, out, by: S.staff.name }, token: S.staff.token });
    applyStock(r.out); if (S.staff.list) S.staff.list.out = r.out;
    toast(out ? `${prod(id).name} marked out of stock.` : `${prod(id).name} is back in stock${r.told ? `. ${r.told} customer${r.told === 1 ? "" : "s"} emailed` : ""}.`);
    if (!out && r.told) await loadDesk(true);
  } catch (e) { if (e.status === 401) return signOut(); toast(e.message); }
  render();
}
async function testEmail(btn) {
  btn.disabled = true;
  try {
    const r = DEMO ? { ok: true, to: "you@…", from: "demo" } : await call("staff/orders", { method: "POST", body: { action: "test-email" }, token: S.staff.token });
    S.staff.mail = r.ok ? `Test email sent to ${r.to} from ${r.from}. If it doesn't arrive within a few minutes, check spam, then Resend → Emails.` : `Test email NOT sent: ${r.why}. Sender: ${r.from || "not set"}.`;
  } catch (e) { if (e.status === 401) return signOut(); S.staff.mail = e.message; }
  btn.disabled = false; render();
}
async function markRequest(id, status) {
  try {
    if (DEMO) { const r = S.staff.list.requests.find(x => x.id === id); if (r) { r.status = status; r.handledBy = status === "done" ? S.staff.name : ""; } }
    else await call("staff/orders", { method: "POST", body: { id, status, by: S.staff.name }, token: S.staff.token });
    toast(status === "done" ? "Marked as handled." : "Marked as new."); await loadDesk(true);
  } catch (e) { if (e.status === 401) signOut(); else toast(e.message); }
  render();
}

/* ---------- Events ---------- */
document.addEventListener("click", e => {
  const sq = e.target.closest("a[data-sgq]");
  if (sq) { e.preventDefault(); closeSuggest(); doSearch(sq.dataset.sgq); $("#q").blur(); return; }
  const a = e.target.closest("a[data-link]");
  if (a) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    if (a.getAttribute("href").startsWith("/products")) { S.q = ""; $("#q").value = ""; }
    go(a.getAttribute("href"));
    return;
  }
  const t = e.target.closest("button"); if (!t || t.disabled) return;
  const d = t.dataset;
  if (t.id === "menu-toggle") { drawer().hidden ? openDrawer() : closeDrawer(); return; }
  if ("closeDrawer" in d) { closeDrawer(); return; }
  if (t.id === "staff-signout") { if (S.mode === "pos") posSignOut(); else if (S.mode === "rider") riderSignOut(); else signOut(); return; }
  if (S.mode === "pos" && posClick(t, d)) return;
  if ("app" in d) { toast("The Synako app is coming soon. You can order on this website from any phone in the meantime."); return; }
  if (d.tab) { S.tab = d.tab; render(); const nt = $(`#tab-${d.tab}`); if (nt) nt.focus(); return; }
  if (d.add) { addToCart(d.add, d.withqty ? S.qty : 1, d.withqty ? S.unit : "1"); return; }
  if (d.qty) { const p = prod(S.product); S.qty = Math.max(1, Math.min(PR.maxQty(p, U(p, S.unit) || p.units[0]), S.qty + Number(d.qty))); $("#qty-val").textContent = S.qty; $("#buy-total").innerHTML = buyTotal(p); return; }
  if (d.lineqty) { const l = S.cart.find(x => lineKey(x) === d.lineqty); if (l) { const p = prod(l.id); l.q = Math.max(1, Math.min(PR.maxQty(p, U(p, l.u)), l.q + Number(d.d))); saveCart(); } render(); return; }
  if (d.remove) { S.cart = S.cart.filter(x => lineKey(x) !== d.remove); saveCart(); render(); toast("Removed from your basket."); return; }
  if ("share" in d) { shareProduct(); return; }
  if ("jshare" in d) { shareJournal(); return; }
  if (d.jkind) { S.journal.kind = d.jkind; render(); const b = document.querySelector(`[data-jkind="${d.jkind}"]`); if (b) b.focus(); return; }
  if (d.shareexp) { S.journal.order = d.shareexp; go("/journal"); const h = $("#share"); if (h) { h.scrollIntoView({ block: "start" }); h.focus({ preventScroll: true }); } return; }
  if (d.jnew) { journalOpen({ kind: "diary", date: d.jnew, author: S.staff.name, title: "", body: "" }); return; }
  if (d.jedit) { const p = (S.staff.list.posts || []).find(x => x.id === d.jedit); if (p) journalOpen(Object.assign({}, p)); return; }
  if (d.jstory) { journalStory(d.jstory); return; }
  if (d.jsave) { journalSave(d.jsave, t); return; }
  if (d.jhide) { journalHide(d.jhide, t); return; }
  if ("jweek" in d) { journalWeek(t); return; }
  if ("jcancel" in d) { S.staff.jedit = null; render(); return; }
  if ("clearSeen" in d) { S.seen = []; store.set("synako.seen", []); render(); return; }
  if ("reorder" in d) { reorder(); return; }
  if ("csv" in d) { downloadCsv(); return; }
  if ("print" in d) { window.print(); return; }
  if ("receipt" in d) { if (S.track) downloadReceipt(S.track, t); return; }
  if ("emailreceipt" in d) { emailReceipt(t); return; }
  if (d.notify) { notifyAgain(d.notify, t); return; }
  if (d.teampw) { const a = (S.staff.list.team || []).find(x => x.id === d.teampw); if (a && (!a.ready || confirm(`Make a new one-time password for ${a.name}? Their current password stops working.`))) teamCall({ action: "team-password", id: a.id }, t); return; }
  if (d.teamactive) { teamCall({ action: "team-active", id: d.teamactive, active: !!d.on }, t, d.on ? "Account switched on." : "Account switched off. They're signed out."); return; }
  if (d.teamremove) { const a = (S.staff.list.team || []).find(x => x.id === d.teamremove); if (a && confirm(`Remove ${a.name}'s account? They won't be able to sign in.`)) teamCall({ action: "team-remove", id: a.id }, t, "Account removed."); return; }
  if ("teamdone" in d) { S.staff.teamPw = null; render(); return; }
  if ("teamcopy" in d) { const p = S.staff.teamPw; if (p) navigator.clipboard.writeText(p.password).then(() => toast("Copied."), () => toast(p.password)); return; }
  if ("pwopen" in d) { S.staff.pw = true; render.fresh = true; render(); const c = $("#pw-cur"); if (c) c.focus(); return; }
  if ("pwclose" in d) { S.staff.pw = false; render(); return; }
  if (t.id === "pw-out") { signOut(); return; }
  if ("dreceipt" in d) { if (S.staff.detail) downloadReceipt(S.staff.detail, t); return; }
  if (d.req) { markRequest(d.req, d.st); return; }
  if ("testmail" in d) { testEmail(t); return; }
  if ("promoRemove" in d) { S.form.promo = ""; render(); return; }
  if (d.emfix) { const i = $("#em"); i.value = d.emfix; showEmailFix(); i.focus(); return; }
  if (d.stock) { setStock(d.stock, !!d.out, t); return; }
  if (d.low) { setLowStock(d.low, !!d.on, t); return; }
  if (d.sview || "shf" in d || "pof" in d) { // supply views, filters and pipeline stages
    const st = S.staff; if (d.sview) { st.sview = d.sview; st.editSup = null; }
    if ("shf" in d) st.shf = d.shf; if ("pof" in d) st.pof = d.pof;
    render(); if (d.sview && t.closest(".sup-hero, .ov-field")) { const p = $("#sv-panel"); if (p) p.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); } return;
  }
  if (d.shsort) { const st = S.staff, cur = st.shsort || {}; st.shsort = { k: d.shsort, dir: cur.k === d.shsort ? -cur.dir : (d.shsort === "name" || d.shsort === "state" ? 1 : -1) }; render(); const b = document.querySelector(`[data-shsort="${d.shsort}"]`); if (b) b.focus(); return; }
  if ("pocsv" in d) { poCsv(); return; }
  if (d.orderfrom) { const st = S.staff; st.poSup = d.orderfrom; st.sview = "short"; st.shf = "open"; render(); toast(`Tick the items to order from ${((st.supply.suppliers || []).find(w => w.id === d.orderfrom) || {}).name}.`); return; }
  if ("pocreate" in d) { createPO(t); return; }
  if (d.poopen) { S.staff.openPo = S.staff.openPo === d.poopen ? null : d.poopen; render(); return; }
  if (d.posend) { poAction(d.posend === "copy" ? null : "send", { via: d.posend }, t); return; }
  if (d.poact) { if (d.poact !== "cancel" || confirm("Cancel this purchase order?")) poAction(d.poact, {}, t); return; }
  if ("podate" in d) { poAction("", { expected: ($("#po-date") || {}).value || "" }, t); return; }
  if (d.supedit !== undefined) { S.staff.editSup = d.supedit || "new"; S.staff.sview = "suppliers"; render.fresh = true; render(); const f = $("#sup-name"); if (f) f.focus(); return; }
  if (d.supdel) { if (confirm("Remove this wholesaler from your list?")) supplierCall({ action: "supplier-delete", id: d.supdel }, t, "Wholesaler removed."); return; }
  if ("supcancel" in d) { S.staff.editSup = null; render(); return; }
  if ("shall" in d) { const sh = (S.staff.supply || {}).shortages || []; const sel = S.staff.shsel || (S.staff.shsel = {}); const all = sh.filter(x => !x.onOrder.length).every(x => sel[x.id]); sh.filter(x => !x.onOrder.length).forEach(x => { sel[x.id] = !all; }); render(); return; }
  if (d.age === "yes") { S.age18 = true; store.set("synako.age18", true); render(); return; }
  if ("rxreq" in d) { S.rxRequest = true; S.step = 1; go("/checkout"); toast("Prescription request started."); return; }
  if ("rxreqRemove" in d) { S.rxRequest = false; render(); return; }
  if ("clear" in d) { S.q = ""; $("#q").value = ""; render(); return; }
  if (d.step) { saveForm(); S.step = Number(d.step); S.error = ""; render(true); return; }
  if (d.pay) { startPayment(d.pay); return; }
  if (d.rtake) { riderTake(d.rtake, t); return; }
  if ("rrefresh" in d) { loadRider(); return; }
  if ("remind" in d) { sendReminders(t); return; }
  if ("qclear" in d) { Object.assign(S.staff, { q: "", speed: "", status: "" }); render(); return; }
  if ("sound" in d) { store.set("synako.sound", !soundOn()); if (soundOn()) chime(); render(); return; }
  if ("keys" in d) { S.staff.keys = !S.staff.keys; render(); return; }
  if ("deskback" in d) { S.staff.sel = null; S.staff.detail = null; render(); return; }
  if (d.dtab && "dstatus" in d) { S.staff.tab = d.dtab; S.staff.status = d.dstatus; S.staff.sel = null; S.staff.detail = null; render(); loadDesk(true); return; }
  if ("cmdk" in d) { cmdkOpen(); return; }
  if (d.openorder) { openOrder(d.openorder); return; }
  if (d.dtab && "dstatus" in d && !d.dstatus) { goDesk(d.dtab, d.sv ? { sview: d.sv } : {}); return; }
  if (d.dtab && !("dstatus" in d)) { goDesk(d.dtab); return; }
  if (d.dtab) { S.staff.tab = d.dtab; S.staff.status = ""; S.staff.sel = null; S.staff.detail = null; render(); loadDesk(true); return; }
  if (d.sel) { loadDeskOrder(d.sel); return; }
  if (d.act) { deskAction(d.act); return; }
});
document.addEventListener("keydown", e => {
  const tab = e.target.closest && e.target.closest('[role="tab"][data-tab]');
  if (tab && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { // arrow keys move between product tabs
    const all = [...document.querySelectorAll('[role="tab"][data-tab]')], i = all.indexOf(tab);
    const next = all[(i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length];
    S.tab = next.dataset.tab; render(); $(`#tab-${S.tab}`).focus(); e.preventDefault(); return;
  }
  const dr = drawer(); if (!dr || dr.hidden) return;
  if (e.key === "Escape") { closeDrawer(); return; }
  if (e.key === "Tab") {
    const f = [...dr.querySelectorAll("a, button:not([tabindex='-1']), input")];
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "sort") { S.sort = t.value; render(); return; }
  if (t.id === "sh-all") { const st = S.staff, sel = st.shsel || (st.shsel = {}), q = norm(st.shq || ""), f = st.shf || ""; (st.supply.shortages || []).filter(x => (!f || (f === "open" ? !x.onOrder.length : x.state === f)) && (!q || norm(x.name + " " + x.pack).includes(q))).forEach(x => { sel[x.id] = t.checked; }); render(); return; }
  if (t.id === "po-sup") { S.staff.poSup = t.value; render(); return; }
  if (t.dataset && t.dataset.teamrole) { const a = (S.staff.list.team || []).find(x => x.id === t.dataset.teamrole); if (a) teamCall({ action: "team-save", id: a.id, name: a.name, role: t.value }, null, `${a.name} is now ${(ROLE_INFO.find(r => r[0] === t.value) || [])[1]}.`); return; }
  if (t.dataset && t.dataset.shsel) { const sel = S.staff.shsel || (S.staff.shsel = {}); sel[t.dataset.shsel] = t.checked; render(); return; }
  if (t.dataset && t.dataset.pack) {
    const id = t.dataset.pack, n = Number(t.dataset.n), p = S.staff.packed || (S.staff.packed = {}), l = p[id] || (p[id] = []);
    if (t.checked && !l.includes(n)) l.push(n); else if (!t.checked) p[id] = l.filter(x => x !== n);
    render.fresh = true; render(); const el = document.querySelector(`[data-pack="${id}"][data-n="${n}"]`); if (el) el.focus(); return;
  }
  if (["desksort", "deskspeed", "deskstatus"].includes(t.id)) { S.staff[{ desksort: "sort", deskspeed: "speed", deskstatus: "status" }[t.id]] = t.value; refreshQueue(); return; }
  if (t.name === "unit" && S.view === "product") { S.unit = t.value; S.qty = 1; render(); const el = document.querySelector(`input[name=unit][value="${t.value}"]`); if (el) el.focus(); return; }
  if (t.id === "st" || t.name === "speed") { saveForm(); render(); const el = $(t.id === "st" ? "#st" : `#sp-${S.form.speed}`); if (el) el.focus(); return; }
  if (t.id === "city" && S.view === "checkout") { // 30-minute delivery depends on the town: refresh the options, keeping the cursor where it went
    setTimeout(() => { const next = document.activeElement && document.activeElement.id; saveForm(); render(); const el = next && document.getElementById(next); if (el) el.focus(); }, 0); return; }
  if (t.id === "rxfile" && t.files[0]) {
    const status = $("#rxstatus"); status.innerHTML = `<span class="tag otc">Preparing ${esc(t.files[0].name)}…</span>`;
    try { S.form.rxfile = await prepFile(t.files[0]); status.innerHTML = `<span class="tag ok">Attached: ${esc(S.form.rxfile.name)}</span>`; t.required = false; t.setCustomValidity(""); }
    catch (err) { S.form.rxfile = null; t.value = ""; status.innerHTML = `<span class="tag bad">${esc(err.message)}</span>`; }
  }
});
const wide = window.matchMedia("(min-width: 1001px)");
if (wide.addEventListener) wide.addEventListener("change", m => { if (m.matches) closeDrawer(true); });

async function startPayment(id) {
  if (!paymentsOn()) await checkLive(); // the page may have loaded before payments were switched on
  if (!paymentsOn()) { toast("Online payment isn't switched on yet. Please contact the pharmacy to pay."); return; }
  const phone = phoneFor(id); S.busy = true; render();
  try { const { order } = await payOrder(id, phone); S.track = order; toast("Payment received. Thank you!"); }
  catch (e) { toast(e.message); }
  S.busy = false; render();
}
async function deskAction(action) {
  const st = S.staff, o = st.detail, f = $("#actform");
  const note = ($("#anote") || {}).value || "";
  if (action === "approve") { if (!f.reportValidity()) return; }
  if (["info", "reject"].includes(action) && !note.trim()) { $("#anote").focus(); toast("Add a note so the customer knows what to do next."); return; }
  const code = (($("#acode") || {}).value || "").trim();
  if (action === "delivered" && o.deliveryCode && !code && !note.trim()) { $("#acode").focus(); toast("Enter the customer's delivery code, or add a note saying why there isn't one."); return; }
  const b = { id: o.id, action, note: note.trim(), by: st.name, code, rider: (($("#arider") || {}).value || "").trim() };
  if (action === "approve" && $("#aprice")) { b.price = $("#aprice").value; b.itemsText = $("#aitems").value; }
  S.busy = true; render();
  try { const r = await api.staffAct(st.token, b); st.detail = r.order; render.fresh = true; const told = r.sent && [r.sent.email && r.sent.email.ok && "email", r.sent.sms && r.sent.sms.ok && "SMS"].filter(Boolean).join(" and "); toast({ approve: "Approved. The customer can now pay.", info: "Request sent to the customer.", reject: "Marked as not approved.", packed: "Marked as packed.", dispatched: "Marked out for delivery.", delivered: "Marked as delivered.", cancel: "Order cancelled.", resume: "Back in review." }[action] + (told ? ` Customer told by ${told}.` : "")); await loadDesk(true); }
  catch (e) { if (e.status === 401) signOut(); else toast(e.message); }
  S.busy = false; render();
}

document.addEventListener("submit", async e => {
  const f = e.target; e.preventDefault();
  if (f.id === "noform") { noSubmit(f); return; }
  if (f.id === "rxupform") { rxUploadSubmit(f); return; }
  if (f.id === "search-form") { doSearch($("#q").value); return; }
  if (f.id === "drawer-search") { doSearch($("#dq").value); return; }
  if (f.id === "trackform") {
    if (!f.reportValidity()) return;
    const id = f.tid.value.trim().toUpperCase(), ph4 = f.tph.value.trim();
    S.trackId = id; S.track = null; S.trackErr = "";
    const known = S.mine.find(m => m.id === id);
    if (!known) S.mine = S.mine.filter(m => m.id !== id);
    if (!MEMORY) { try { history.pushState({}, "", "/track/" + id); } catch (er) { /* memory */ } }
    render(); await loadTrack(known && known.phone.slice(-4) === ph4 ? known.phone : ph4);
    if (S.track && !known) { S.mine[0].phone = ph4; saveMine(); }
    return;
  }
  if (f.id === "staffform") {
    if (!f.reportValidity()) return;
    const typed = f.sname.value.trim();
    try {
      const r = await api.staffLogin(f.spw.value, undefined, typed);
      S.staff.user = typed; S.staff.name = r.name || typed; store.sset("synako.staffName", S.staff.name);
      S.staff.token = r.token; S.staff.err = ""; S.staff.tab = "overview"; store.sset("synako.staff", r.token); render.fresh = true; render(); loadDesk();
    }
    catch (er) { S.staff.err = er.message; render(); }
    return;
  }
  if (f.id === "teamform") {
    if (!f.reportValidity()) return;
    const r = await teamCall({ action: "team-save", name: $("#tm-name").value.trim(), username: $("#tm-user").value.trim(), role: $("#tm-role").value }, f.querySelector("[type=submit]"));
    if (r) { const el = $(".team-pw"); if (el) el.scrollIntoView({ block: "center" }); }
    return;
  }
  if (f.id === "pwform") {
    if (!f.reportValidity()) return;
    const cur = $("#pw-cur").value, next = $("#pw-new").value;
    if (next !== $("#pw-new2").value) { const n2 = $("#pw-new2"); n2.setCustomValidity("The two new passwords don't match."); n2.reportValidity(); n2.setCustomValidity(""); return; }
    const btn = f.querySelector("[type=submit]"); btn.disabled = true;
    try { await api.changePassword(S.staff.token, cur, next); S.staff.pw = false; S.staff.err = ""; toast("Password saved. Use it next time you sign in."); render.fresh = true; await loadDesk(); }
    catch (er) { if (er.status === 401) return signOut(); toast(er.message); btn.disabled = false; }
    return;
  }
  if (f.id === "supform") {
    if (!f.reportValidity()) return;
    const v = id => (f.querySelector("#" + id) || {}).value || "";
    await supplierCall({ action: "supplier-save", supplier: { id: S.staff.editSup === "new" ? "" : S.staff.editSup, name: v("sup-name"), contact: v("sup-contact"), phone: v("sup-phone"), whatsapp: v("sup-wa"), email: v("sup-email"), leadDays: v("sup-lead"), notes: v("sup-notes") } }, f.querySelector("[type=submit]"), "Wholesaler saved.", true);
    return;
  }
  if (f.id === "posform") {
    if (!f.reportValidity()) return;
    S.pos.name = f.pname.value.trim(); store.set("synako.posName", S.pos.name);
    try { const { token, role, name } = await api.staffLogin(f.ppw.value, "pos", S.pos.name); if (name) { S.pos.name = name; store.set("synako.posName", name); } Object.assign(S.pos, { token, role, err: "", tab: "sell" }); store.sset("synako.pos", token); store.sset("synako.posRole", role); render.fresh = true; render(); loadPos(); }
    catch (er) { S.pos.err = er.message; render(); }
    return;
  }
  if (f.id === "pcform") {
    if (!f.reportValidity()) return;
    const v = id => (f.querySelector("#" + id) || {}).value || "", p = S.pos;
    await posAct({ action: "pos-customer-save", customer: { id: p.cedit || "", name: v("pc-name"), phone: v("pc-phone"), email: v("pc-email"), birthday: v("pc-bday"), tags: v("pc-tags"), notes: v("pc-notes"), consent: f.querySelector("#pc-consent").checked } },
      f.querySelector("[type=submit]"), r => { toast(`${r.customer.name} saved.`); p.cedit = null; p.cdetail = null; setTimeout(() => posOpenCustomer(r.customer.id), 0); });
    return;
  }
  if (f.id === "piform") { if (f.reportValidity()) posSaveItem(f); return; }
  if (f.dataset.pvoid) {
    const reason = (f.querySelector("input") || {}).value || "";
    if (!reason.trim()) { toast("Say why the sale is being voided."); return; }
    if (!confirm(`Void ${f.dataset.pvoid}? The stock goes back on the shelf and it comes off today's takings.`)) return;
    await posAct({ action: "pos-void", id: f.dataset.pvoid, reason: reason.trim() }, f.querySelector("button"), () => toast("Sale voided. Stock put back."));
    return;
  }
  if (f.id === "riderform") {
    if (!f.reportValidity()) return;
    S.rider.name = f.rname.value.trim();
    try { const { token, name } = await api.staffLogin(f.rpw.value, "rider", S.rider.name); if (name) S.rider.name = name; store.set("synako.riderName", S.rider.name); S.rider.token = token; S.rider.err = ""; store.sset("synako.rider", token); render.fresh = true; render(); loadRider(); }
    catch (er) { S.rider.err = er.message; render(); }
    return;
  }
  if (f.dataset.rdone) {
    const id = f.dataset.rdone, code = (f.querySelector("input") || {}).value || "", btn = f.querySelector("button");
    if (!/^\d{4}$/.test(code.trim())) { toast("Enter the customer's 4-digit delivery code."); return; }
    btn.disabled = true;
    try { const r = await api.riderAct(S.rider.token, { action: "rider-delivered", id, code: code.trim(), by: S.rider.name }); S.rider.list = r.deliveries; toast(`${id} delivered. Well done!`); render.fresh = true; render(); }
    catch (er) { if (er.status === 401) riderSignOut(); else toast(er.message); btn.disabled = false; }
    return;
  }
  if (f.id === "promoform") { S.form.promo = f.promo.value.trim().toUpperCase(); render(); const q = quoteNow(); toast(q.promo ? `${q.promo.code} applied: ${q.promo.label}.` : q.promoError || "Enter a code."); return; }
  if (f.id === "expform") {
    if (!f.reportValidity()) return;
    const data = Object.fromEntries(new FormData(f).entries()); data.type = "experience"; data.publish = f.publish.checked;
    const btn = f.querySelector("[type=submit]"); btn.disabled = true;
    try { await api.request(data); f.reset(); S.journal.order = ""; toast("Thank you! Our team will read it today."); }
    catch (er) { toast(er.message); }
    btn.disabled = false; return;
  }
  if (f.id === "restockform") {
    if (!f.reportValidity()) return;
    const data = Object.fromEntries(new FormData(f).entries()); data.type = "restock";
    const btn = f.querySelector("[type=submit]"); btn.disabled = true;
    try { await api.request(data); f.reset(); toast("Thanks. We'll let you know as soon as it's back in stock."); }
    catch (er) { toast(er.message); }
    btn.disabled = false; return;
  }
  if (["contactform", "apptform", "careersform", "tradeform"].includes(f.id)) {
    if (!f.reportValidity()) return;
    if (f.id === "apptform") { const day = new Date(f.date.value + "T12:00:00").getDay(); if (!H.open[day]) { f.date.setCustomValidity("We're closed that day. Please choose Monday to Saturday."); f.reportValidity(); f.date.setCustomValidity(""); return; } }
    const data = Object.fromEntries(new FormData(f).entries());
    data.type = { contactform: "message", apptform: "appointment", careersform: "careers", tradeform: "trade" }[f.id];
    const btn = f.querySelector("[type=submit]"); btn.disabled = true;
    try { await api.request(data); f.reset(); toast({ message: "Thanks. A pharmacist will reply shortly.", appointment: "Thanks. We'll call you to confirm your appointment.", careers: "Thanks. We'll be in touch when a role opens.", trade: "Thanks. We'll send your quote within one working day." }[data.type]); }
    catch (er) { toast(er.message); }
    btn.disabled = false; return;
  }
  if (!/^f[1-4]$/.test(f.id)) return;
  if (f.id === "f3" && S.form.rxfile) f.rxfile.required = false;
  if (!f.reportValidity()) return;
  if (f.id === "f1") {
    const age = (Date.now() - new Date(f.dob.value)) / (365.25 * 864e5);
    if (!(age >= 18)) { f.dob.setCustomValidity("Our medicines can only be supplied to adults aged 18 or over."); f.reportValidity(); f.dob.setCustomValidity(""); return; }
  }
  if (f.id === "f3") {
    if (!S.form.rxfile) { f.rxfile.setCustomValidity("Please attach your prescription."); f.reportValidity(); f.rxfile.setCustomValidity(""); return; }
    const m = (Date.now() - new Date(f.pdate.value)) / (30.44 * 864e5);
    if (m > 6 || m < 0) { f.pdate.setCustomValidity("Prescriptions are valid for 6 months from the date issued. Please upload a current one."); f.reportValidity(); f.pdate.setCustomValidity(""); return; }
  }
  saveForm();
  const ns = stepList().map(s => s.n), i = ns.indexOf(S.step);
  if (S.step !== 4) { S.step = ns[i + 1]; S.error = ""; render(true); return; }
  placeOrder();
});

async function placeOrder() {
  const F = S.form, rx = hasRx();
  const payload = {
    // u = unit (single, dozen, carton…): without it the server prices a single pack
    items: S.cart.map(l => ({ id: l.id, q: l.q, u: l.u })), rxRequest: S.rxRequest, consent: !!F.consent,
    customer: { name: F.name, phone: F.phone, email: F.email, dob: F.dob },
    delivery: { state: F.state, city: F.city, addr: F.addr, landmark: F.landmark, note: F.note, speed: F.speed }, promo: F.promo || "",
    prescription: rx ? { pname: F.pname, preg: F.preg, pphone: F.pphone, pclinic: F.pclinic, pdate: F.pdate, allergies: F.allergies, file: F.rxfile } : undefined
  };
  S.busy = true; S.error = ""; render();
  let order;
  try { order = (await api.createOrder(payload)).order; }
  catch (e) { S.busy = false; S.error = e.message; render(); return; }
  S.mine.unshift({ id: order.id, phone: F.phone, at: order.createdAt }); saveMine();
  S.cart = []; saveCart(); S.rxRequest = false; S.step = 1; S.form = { name: F.name, phone: F.phone, email: F.email, dob: F.dob, state: F.state, city: F.city, addr: F.addr, landmark: F.landmark };
  S.trackId = order.id; S.track = order;
  if (!rx && order.canPay) {
    try { S.track = (await payOrder(order.id, F.phone)).order; toast("Payment received. Thank you!"); }
    catch (e) { toast(e.message); }
  } else toast(`Order ${order.id} sent to our pharmacist.`);
  S.busy = false;
  go("/track/" + order.id);
}

checkLive().then(() => { applyStock(LIVE.out); render(); });
renderShell();
try { const q0 = new URLSearchParams(location.search).get("q"); if (q0) { S.q = q0.slice(0, 80); $("#q").value = S.q; } } catch (e) { /* no query */ }
go(MEMORY ? "/" : location.pathname, { replace: true });
})();
