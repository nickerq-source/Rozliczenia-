/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the real report and settlement on synthetic records. */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const load = require("jiti").createJiti(__filename, {
  jsx: { runtime: "automatic" }, interopDefault: false, fsCache: false, alias: { "@": path.resolve(__dirname, "../src") },
});
const { RaportTab } = load("../src/components/tabs/RaportTab");
const { getUstawienia, podatkiRoku } = load("../src/lib/tax");
const { companyPeriod, companyTaxLiabilities } = load("../src/lib/company-settlement");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca, formatZl } = load("../src/lib/business-logic");
const { obliczLogistyka } = load("../src/lib/logistyk");
const { finalizePeriodLocks } = load("../src/lib/closed-periods");
const { applyOwnerTransfer, transferBalance } = load("../src/lib/owner-transfers");

const month = (m, patch) => ({ ...domyslneDaneMiesiaca(m), ...patch });
const purchase = (koszt, patch) => ({ id: "p", nazwa: "Zakup", data: "2026-07-14", koszt, amountMode: "brutto", vatRate: "0.23", ...patch });
const sale = kwota => ({ id: "s", label: "Faktura", kwota, amountMode: "netto" });
const periodFor = (data, m) => companyPeriod(podatkiRoku(data), m, data);
const plain = text => text.replace(/<[^>]+>/g, " ").replace(/\s+/gu, " ").trim();
const report = (data, period) => plain(renderToStaticMarkup(React.createElement(RaportTab, { data, period })));
const money = v => plain(formatZl(v));

test("legacy lease agrees across the monthly cost ledger and taxes when a credit exceeds fuel purchases", () => {
  const m = month(7, { leasing: 2300,
    tankowanie: [purchase(123, { id: "fuel", status: "approved", litry: 20 })],
    inneKoszty: [purchase(-246, { spendingPurpose: "investment" })] });
  const data = { miesiace: { 7: m } };
  const p = periodFor(data, 7), tax = p.months.at(-1);
  const result = obliczWynikMiesiaca(7, m, getUstawienia(data, 7), data.miesiace);
  assert.equal(p.investments.invested, -246);
  assert.equal(result.zysk, tax.zyskPrzedPodatkami, "Operating and tax statements disagree before deductions");
});

test("lease detail must not list an unbooked monthly charge next to a correction-only total", () => {
  const data = { miesiace: { 7: month(7, { leasing: 2300, inneKoszty: [
    purchase(-123, { kategoria: "leasing", spendingPurpose: "investment", nazwa: "Zwrot wpłaty" }),
  ] }) } };
  const p = periodFor(data, 7), view = report(data, p);
  assert.deepEqual([p.investments.before, p.investments.invested, p.investments.after], [-35, -123, 88]);
  assert.ok(view.includes("Zwrot wpłaty"));
  assert.ok(!view.includes("Kwota z pola miesięcznego " + money(2300)), "Unbooked legacy charge in the lease breakdown");
});

test("monthly comparison includes an income-tax adjustment even without new sales or costs", () => {
  const data = { miesiace: { 6: month(6, { leasing: 0, faktury: [sale(10000)], podatekDochodowyStawkaMiesieczna: 0 }) } };
  const p = periodFor(data, 7);
  assert.deepEqual(p.months.map(t => [t.aktywny, t.cashflowPoPodatkach]), [[true, 9100], [true, -1200]]);
  assert.ok(report(data, p).includes("Średni wynik przed inwestycjami " + money(3950)), "Average must include July");
});

test("offsetting investment and fuel credit retain their original categories even when tax has no activity", () => {
  const data = { miesiace: { 7: month(7, { leasing: 2300,
    tankowanie: [purchase(-123, { id: "fuel", status: "approved", litry: 20 })],
    inneKoszty: [purchase(123, { spendingPurpose: "investment" })] }) } };
  const p = periodFor(data, 7), view = report(data, p);
  assert.equal(p.investments.after, 0);
  assert.ok(view.includes("Paliwo " + money(-123)));
  assert.ok(view.includes("Zakupy bieżące bez paliwa i leasingu " + money(0)));
  assert.ok(!view.includes("różnią się od zapisanego wyniku"));
});

test("a negative sales invoice is not an empty invoice list", () => {
  const data = { miesiace: { 7: month(7, { faktury: [sale(-200)] }) } }, p = periodFor(data, 7);
  assert.equal(p.investments.after, -246);
  const view = report(data, p);
  assert.ok(!view.includes("Brak faktur"), "Negative sales invoice presented as absent");
});

test("December Rafal-only bonus does not absorb the tax relief on a non-Rafal asset", () => {
  function settlement(owner) {
    const pdfImport = { netto: 20000, brutto: 24600, sumaKm: 300, ileKolek: 1,
      filters: { driverNames: ["RAFAŁ GUSTAB"] },
      pozycjeUwzglednione: [{ driverName: "RAFAŁ GUSTAB", cost: 20000, orderNumber: "333" }] };
    const data = { miesiace: { 12: month(12, { leasing: 0, faktury: [sale(20000), { id: "r", kwota: 24600, pdfImport }],
      inneKoszty: [purchase(1230, { data: "2026-12-01", spendingPurpose: "investment", ...owner })] }) } };
    const r = obliczLogistyka(data, 12);
    return [companyTaxLiabilities(periodFor(data, 12).months.at(-1)), r.rafalProfit.gross, r.rafalProfit.costs.total, r.podstawa5, r.prowizja5];
  }
  const zenia = settlement({ driverId: "zenia" });
  assert.deepEqual(zenia, [17433.63, 24600, 5790.28, 11225.69, 561.28]);
  assert.deepEqual(settlement({ companyExpense: true }), zenia);
});

test("operating/investment switch, a real month lock and a transfer leave taxes and bonus intact", () => {
  const make = spendingPurpose => ({ miesiace: { 10: month(10, { leasing: 0, faktury: [sale(10000)],
    inneKoszty: [purchase(1230, { data: "2026-10-12", spendingPurpose })] }) } });
  const operating = make("operating"), open = make("investment");
  const closed = finalizePeriodLocks(open, { ...open, miesiace: { 10: { ...open.miesiace[10], zamkniety: { locked: true } } } });
  const paid = applyOwnerTransfer(closed, { kind: "ownerTransfer", month: 10, cents: 100000, date: "2026-11-02" },
    "Test", "2026-11-02T12:00:00Z", "transfer");
  const originalTax = periodFor(operating, 10).months.at(-1);
  for (const data of [operating, open, closed, paid]) {
    const p = periodFor(data, 10), tax = p.months.at(-1);
    assert.deepEqual(tax, originalTax);
    assert.deepEqual([tax.vatDoZaplaty, tax.pitMiesiac, tax.zdrowotna], [2070, 1080, 810]);
    assert.deepEqual([p.investments.before, p.investments.invested, p.investments.after],
      data === operating ? [7110, 0, 7110] : [8340, 1230, 7110]);
    const z = obliczLogistyka(data, 10);
    assert.deepEqual([z.podstawa5, z.prowizja5], [7110, 355.5]);
  }
  assert.deepEqual(transferBalance(companyTaxLiabilities(originalTax), paid.ownerTransfers[10]),
    { paid: 1000, remaining: 2960, excess: 0 });
});
