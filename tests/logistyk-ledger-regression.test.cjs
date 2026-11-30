/* eslint-disable @typescript-eslint/no-require-imports -- Local finance modules, synthetic records only. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca, obliczKosztLeasingu } = require("../src/lib/business-logic.ts");
const { fleetDayNet, rafalMonthCost } = require("../src/lib/fleet.ts");
const { sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
const { settleInvoiceRows } = require("../src/lib/invoice-settlement.ts");
const { saveInvoicePreview } = require("../src/lib/invoice-import.ts");
const { obliczLogistyka, logisticsStatement } = require("../src/lib/logistyk.ts");
const { extractAutomaticLogisticsOrderResult } = require("../src/lib/logistyk-orders.ts");
const { getUstawienia, podatkiMiesiaca } = require("../src/lib/tax.ts");

const R = "RAFAL GUSTAB", Z = "YEVHENII PITIANIN", ART = "ARTUR SZADY";
const row = (orderNumber, driverName, cost, notes = "Transport") => ({
  orderNumber, orderKind: orderNumber.at(-1), driverName, cost, notes, vehicleType: "4/10", date: "2026-11-30", km: 10,
});
const invoice = (id, rows, overrides = []) => ({ id, kwota: 0, pdfImport: saveInvoicePreview(
  { ...settleInvoiceRows(rows, { ...sharedInvoiceDrivers(), vehicleType: "4/10", dateFrom: "2026-11-29", dateTo: "2026-12-05" }, overrides),
    recordOverrides: overrides }, id + ".pdf", null) });
const month = (n, ...sales) => ({ ...domyslneDaneMiesiaca(n), faktury: sales, leasing: 0, podatekDochodowyStawkaMiesieczna: 12 });

test("K1: an empty lease line cannot cancel the legacy instalment; an actual replacement counts once", () => {
  const m = month(12, invoice("sale", [row("1/D", R, 20000)]));
  m.leasing = 2300;
  const data = { miesiace: { 12: m } };
  const before = podatkiMiesiaca(data, 12);
  m.inneKoszty.push({ id: "draft", driverId: "zenia", koszt: 0, kategoria: "leasing" });
  assert.equal(obliczKosztLeasingu(m), 2300);
  assert.deepEqual(podatkiMiesiaca(data, 12), before);
  m.inneKoszty[0].koszt = 1230;
  assert.equal(obliczKosztLeasingu(m), 1230);
  assert.equal(podatkiMiesiaca(data, 12).kosztyPodatkowe, before.kosztyPodatkowe - 2300 + 1000);
});

test("K2: missing order amount keeps known courses, provisional bonus and the unchanged tax contract", () => {
  const m = month(12, invoice("sale", [row("1/D", R, 20000)]));
  const days = Array.from({ length: 22 }, (_, i) => ({ date: "2026-12-" + String(i+1).padStart(2,"0"),
    status: i === 21 ? "praca_zlecenia" : "praca", courses: 2, ordersNet: null, leaveNet: null, note: "" }));
  m.rafal = { days };
  const data = { miesiace: { 12: m } }, before = structuredClone(data);
  const partial = rafalMonthCost(12, m);
  assert.equal(fleetDayNet(days[21]), null, "the final daily amount is still unknown");
  assert.deepEqual([partial.calculated, partial.payout, partial.incomplete], [3960, 3960, true]);
  const estimate = logisticsStatement(data, 12).miesiace.at(-1);
  assert.equal(estimate.premiaSzacunkowa, true);
  assert.deepEqual(data, before);
  days[21].ordersNet = 0;
  const complete = rafalMonthCost(12, m);
  assert.deepEqual([complete.calculated, complete.incomplete, complete.taxCost], [3960, false, partial.taxCost]);
  const settled = logisticsStatement(data, 12).miesiace.at(-1);
  assert.equal(settled.premiaSzacunkowa, false);
  assert.equal(settled.prowizja5, estimate.prowizja5);
});

test("L1: overlapping documents pay Artur once across the November/December plate change", () => {
  const art = row("ART-17/I", ART, 50);
  const nov = month(11, invoice("A", [row("100/D", Z, 100), art]));
  const dec = month(12, invoice("B", [row("101/D", R, 300), art, row("ART-18/I", ART, 25)]));
  const data = { miesiace: { 12: dec, 11: nov } }, before = structuredClone(data);
  for (const n of [12, 11, 12]) assert.equal(obliczLogistyka(data, n).prowizja12, n === 11 ? 6 : 3);
  assert.equal(podatkiMiesiaca(data, 12).sprzedazNetto, 300);
  assert.deepEqual(data, before);
  nov.logistykUstawienia = { liczProwizjeZlecen: false };
  assert.equal(obliczLogistyka(data, 12).prowizja12, 9, "no commission was earned in November");
});

test("Rafał's November order is not commissioned again on the December plate", () => {
  const repeated = row("92/I", R, 80);
  const data = { miesiace: { 11: month(11, invoice("A", [repeated])),
    12: month(12, invoice("B", [repeated, row("93/I", R, 40)])) } };
  const [nov, dec] = [11, 12].map(m => obliczLogistyka(data, m));
  assert.deepEqual([nov.prowizja12, nov.prowizja5, dec.prowizja12], [9.6, 0, 4.8]);
  assert.deepEqual(dec.powtorzoneZlecenia.map(z => [z.numer, z.miesiacPierwszy]), [["92/I", 11]]);
});

test("L2: exclusion on A never cancels an accepted order on B, in either invoice order", () => {
  const order = row("31/I", R, 20);
  const rejected = invoice("A", [row("30/D", Z, 100), order],
    [{ transportOrderId: "31/I", includeInSettlement: false, exclusionReason: "Przeniesiono" }]);
  const accepted = invoice("B", [order]);
  for (const pair of [[rejected, accepted], [accepted, rejected]]) {
    const r = obliczLogistyka({ miesiace: { 12: month(12, ...pair) } }, 12);
    assert.equal(r.prowizja12, 2.40);
    assert.deepEqual(r.zleceniaAutomatyczne.map(o => o.sourceInvoiceId), ["B"]);
    assert.equal(r.zleceniaRafalaOdjeteOdPodstawy, 20);
  }
});

test("L3: an explicitly restored different order pays 12% and leaves the 5% base once", () => {
  const m = month(12, invoice("A", [row("1/D", R, 15000), row("2/I", R, 1000), row("3/I", R, 1000, "Dodatek")]));
  const data = { miesiace: { 12: m } };
  const before = obliczLogistyka(data, 12);
  const restore = { ...before.wykluczoneDodatkiAutomatyczne[0], id: "restored", source: "manual", sourceRejectedOverride: true };
  m.zleceniaLog = [restore, { ...restore, id: "duplicate-of-restore" }];
  const after = obliczLogistyka(data, 12);
  assert.deepEqual(after.zleceniaReczneDoRozliczenia.map(o => o.id), ["restored"]);
  assert.deepEqual([after.prowizja12, after.zleceniaRafalaOdjeteOdPodstawy, after.razem - before.razem], [240, 2000, 70]);
});

test("L2/L3: excluding a /D cannot veto its separately booked /I", () => {
  const m = month(12, invoice("A", [row("77/D", R, 300), row("77/I", R, 120)],
    [{ transportOrderId: "77/D", includeInSettlement: false, exclusionReason: "Poza rozliczeniem" }]));
  const r = obliczLogistyka({ miesiace: { 12: m } }, 12);
  assert.deepEqual(r.zleceniaAutomatyczne.map(o => o.sourceOrderNumber), ["77/I"]);
  assert.deepEqual([r.prowizja12, r.zleceniaRafalaOdjeteOdPodstawy], [14.4, 120]);
});

test("L2: old exclusions are resolved within their own document; IDs remain stable", () => {
  const sale = invoice("a", [row("18/I", R, 20)]);
  const decision = { transportOrderId: "18", includeInSettlement: false, exclusionReason: "Stara decyzja" };
  for (const dedicated of [false, true]) {
    const copy = structuredClone(sale);
    const extract = () => dedicated ? extractAutomaticLogisticsOrderResult([], [{ ...copy, plate: "KK8108N", kierowca: "Damian" }], 12)
      : extractAutomaticLogisticsOrderResult([copy], [], 12);
    assert.equal(extract().included[0].id, "pdf:18");
    copy.pdfImport.recordOverrides = [decision];
    assert.equal(extract().excluded[0].sourceExclusionReason, "Stara decyzja");
    copy.pdfImport.sourceRows.push(row("18/D", R, 300));
    assert.equal(extract().included.length, 0);
    assert.match(extract().excluded[0].sourceExclusionReason, /Niejednoznaczny/);
    assert.deepEqual(copy.pdfImport.recordOverrides, [decision]);
  }
});

test("L4: with only Rafał's sales the default lease is not activity without him", () => {
  const m = month(12, invoice("A", [row("1/D", R, 20000)]));
  m.leasing = 2300;
  const data = { miesiace: { 12: m } };
  const actual = podatkiMiesiaca(data, 12);
  const without = month(12);
  without.leasing = 2300;
  without.rafal = { days: [], payrollSettings: { ...actual.rafal.settings, enabled: false } };
  const reference = podatkiMiesiaca({ miesiace: { 12: without } }, 12);
  const r = obliczLogistyka(data, 12);
  assert.equal(r.rafalProfit.health, actual.zdrowotna - reference.zdrowotna);
  assert.equal(r.prowizja5, 585.43);
  assert.deepEqual(podatkiMiesiaca(data, 12), actual);
});

test("L4: closed December uses its saved rates and opening for both sides of the comparison", () => {
  const m = month(12, invoice("A", [row("1/D", R, 20000), row("2/D", Z, 3000)]));
  delete m.podatekDochodowyStawkaMiesieczna;
  const data = { miesiace: { 12: m } };
  const settings = getUstawienia(data, 12), tax = podatkiMiesiaca(data, 12);
  const expected = obliczLogistyka(data, 12).rafalProfit;
  m.zamkniety = { locked: true, rozliczenie: { version: 1, settings, tax } };
  data.ustawienia = { healthRateSkala: .3, firstTaxRate: .4, secondTaxRate: .5 };
  data.miesiace[11] = month(11, { id: "prior", kwota: 140000, amountMode: "netto" });
  const original = structuredClone(data);
  assert.deepEqual(obliczLogistyka(data, 12).rafalProfit, expected);
  assert.deepEqual(data, original);
});

test("L5: the logistics entitlement is separate; a booked expense reduces company cash exactly once", () => {
  const m = month(12, invoice("A", [row("1/D", R, 20000)]));
  const data = { miesiace: { 12: m } };
  const before = podatkiMiesiaca(data, 12), entitled = obliczLogistyka(data, 12).razem;
  assert.ok(entitled > 0);
  m.logistykUstawienia = { liczBonusZaAuta: false, liczProwizjeZlecen: false, liczProwizjeNaCzysto: false };
  assert.deepEqual(podatkiMiesiaca(data, 12), before);
  m.inneKoszty = [{ id: "manual", koszt: entitled, documentStatus: "brak", amountMode: "brutto" }];
  assert.equal(podatkiMiesiaca(data, 12).cashflowPoPodatkach, Math.round((before.cashflowPoPodatkach - entitled) * 100) / 100);
});
