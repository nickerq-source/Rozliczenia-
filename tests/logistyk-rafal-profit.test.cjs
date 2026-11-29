/* eslint-disable @typescript-eslint/no-require-imports -- Production modules on synthetic settlements. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
const { settleInvoiceRows } = require("../src/lib/invoice-settlement.ts");
const { saveInvoicePreview, recalculateInvoiceImport } = require("../src/lib/invoice-import.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { obliczLogistyka, logisticsStatement } = require("../src/lib/logistyk.ts");
const { podatkiMiesiaca } = require("../src/lib/tax.ts");
const { rafalPayrollSettings } = require("../src/lib/fleet.ts");

function fixture() {
  const m = domyslneDaneMiesiaca(12);
  const rows = [["1/D", "PITIANIN YEVHENII", 10000], ["2/D", "Rafał Gustab", 12000], ["3/I", "GUSTAB RAFAL", 1000], ["4/I", "ARTUR SZADY", 80]]
    .map(([orderNumber, driverName, cost]) => ({ orderNumber, orderKind: orderNumber.at(-1), driverName, date: "2026-12-10", vehicleType: "4/10", km: 10, cost, notes: "Transport" }));
  const base = settleInvoiceRows(rows, { ...sharedInvoiceDrivers(), vehicleType: "4/10", dateFrom: "2026-12-01", dateTo: "2026-12-31" });
  m.faktury = [{ id: "sale", kwota: 0, pdfImport: saveInvoicePreview(base, "test.pdf", null) }];
  m.rafal = { days: [], payrollSettings: { ...rafalPayrollSettings(12, m), mode: "manual" },
    payroll: { net: 3500, gross: 5000, employerContributions: 1000, employeeIncomeTax: 500, employeeSocial: 600, employeeHealth: 400, otherDeductions: 0, deductibleThisMonth: true } };
  const cost = (id, koszt, kategoria) => ({ id, koszt, kategoria, vehicleId: "rg", amountMode: "brutto", vatRate: "0.23", hasInvoice: true, vatDeductible: true, vatDeductionPercent: 100 });
  m.tankowanie = [cost("fuel", 1230, "paliwo_adblue"), { ...cost("pending", 6150, "paliwo_adblue"), status: "pending" }];
  m.inneKoszty = [cost("lease", 1230, "leasing"), cost("repairs", 123, "naprawy")];
  m.leasing = 0;
  m.podatekDochodowyStawkaMiesieczna = 12;
  const data = { miesiace: { 12: m }, vehicles: [{ id: "rg", driverId: "rafal" }], ustawienia: { healthMinEnabled: false } };
  return { m, data, base };
}

test("December: booked gross less real car costs, marginal taxes and commissioned orders; bonus once, only Rafał", () => {
  const { data } = fixture(), before = structuredClone(data);
  const r = obliczLogistyka(data, 12), p = r.rafalProfit;
  assert.deepEqual([p.gross, p.costs.total, p.vat, p.incomeTax, p.health], [15990, 8583, 2507, 588, 441]);
  assert.deepEqual([p.afterTax, p.ordersNet, r.podstawa5, r.prowizja5], [3871, 1000, 2871, 143.55]);
  assert.deepEqual(r.perAuto.filter(a => a.prowizja5).map(a => [a.plate, a.prowizja5]), [["KK2063A", 143.55]]);
  assert.equal(r.razem, 1073.15); // 129.60 from orders + 800 for cars + 143.55 from profit.
  const visible = logisticsStatement(data, 12).miesiace.at(-1);
  assert.equal(visible.naCzysto, 3871);
  assert.ok(!("rafalProfit" in visible));
  assert.deepEqual(data, before);
});

test("order commission off means no order deduction; profit toggle and rate work without exposing the breakdown", () => {
  const { data, m } = fixture();
  m.logistykUstawienia = { liczProwizjeZlecen: false, prowizjaNaCzystoProcent: 10 };
  let r = obliczLogistyka(data, 12);
  assert.deepEqual([r.prowizja12, r.zleceniaRafalaOdjeteOdPodstawy, r.prowizja5], [0, 0, 387.1]);
  for (const s of [{ liczProwizjeNaCzysto: false }, { prowizjaNaCzystoProcent: 0 }]) {
    m.logistykUstawienia = s;
    r = logisticsStatement(data, 12).miesiace.at(-1);
    for (const key of ["prowizja5", "naCzysto", "podstawa5", "rafalProfit", "zleceniaRafalaOdjeteOdPodstawy"]) assert.ok(!(key in r));
    assert.ok(r.perAuto.every(a => !("prowizja5" in a)));
  }
});

test("positive company profit does not give a bonus on a loss or unassigned sales", () => {
  const { data, m } = fixture();
  m.faktury = [{ id: "manual", kwota: 200000, amountMode: "netto" }];
  assert.ok(podatkiMiesiaca(data, 12).cashflowPoPodatkach > 0);
  const r = obliczLogistyka(data, 12);
  assert.equal(r.rafalProfit.gross, 0);
  assert.ok(r.naCzysto < 0);
  assert.deepEqual([r.podstawa5, r.prowizja5], [0, 0]);
});

test("shared minimum health charge is not charged twice; positive car profit survives an unrelated loss", () => {
  const { data, m } = fixture();
  data.ustawienia.healthMinEnabled = true;
  m.inneKoszty.push({ id: "other-car", driverId: "zenia", kategoria: "naprawy", koszt: 50000, amountMode: "brutto", vatRate: "zw" });
  assert.ok(podatkiMiesiaca(data, 12).cashflowPoPodatkach < 0);
  const r = obliczLogistyka(data, 12);
  assert.equal(r.rafalProfit.health, 0);
  assert.equal(r.rafalProfit.incomeTax, 0);
  assert.deepEqual([r.podstawa5, r.prowizja5], [3900, 195]);
});

test("attribution matches two independent company settlements with prior VAT credit and progressive tax", () => {
  const { data, m } = fixture();
  delete m.podatekDochodowyStawkaMiesieczna;
  const nov = domyslneDaneMiesiaca(11);
  nov.leasing = 0;
  nov.faktury = [{ kwota: 135000, amountMode: "netto", vatRate: 0 }];
  nov.inneKoszty = [{ koszt: 12300, amountMode: "brutto", vatRate: "0.23", vatDeductible: true, vatDeductionPercent: 100 }];
  data.miesiace[11] = nov;
  const without = structuredClone(data);
  without.miesiace[12] = { ...domyslneDaneMiesiaca(12), leasing: 0, faktury: [{ kwota: 10000, amountMode: "netto" }],
    rafal: { days: [], payrollSettings: { ...m.rafal.payrollSettings, enabled: false } } };
  const a = podatkiMiesiaca(data, 12), b = podatkiMiesiaca(without, 12), p = obliczLogistyka(data, 12).rafalProfit;
  const diff = (a, b) => Math.round((a - b) * 100) / 100;
  assert.ok(a.vatNadwyzkaZPoprzednich > 0);
  assert.deepEqual([p.vat, p.incomeTax, p.health, p.afterTax], [diff(Math.max(0, a.vatDoZaplaty), Math.max(0, b.vatDoZaplaty)),
    diff(a.pitMiesiac, b.pitMiesiac), diff(a.zdrowotna, b.zdrowotna), diff(a.cashflowPoPodatkach, b.cashflowPoPodatkach)]);
  assert.equal(obliczLogistyka(data, 11).rafalProfit, undefined);
});

test("manual invoice additions use their actual VAT; unrelated and duplicate manual orders do not reduce the base", () => {
  const { base, data, m } = fixture();
  const addition = { id: "a", date: "2026-12-10", netto: 100, brutto: 108, vatRate: .08, driverName: "Rafał Gustab", addToInvoice: true };
  const updated = recalculateInvoiceImport(base, { dateFrom: base.filters.dateFrom, dateTo: base.filters.dateTo, comment: "", manualDateRangeSelected: false,
    additions: [addition, { ...addition, id: "b", addToInvoice: false }, { ...addition, id: "c", driverName: "YEVHENII PITIANIN" }], overrides: [] });
  m.faktury[0].pdfImport = saveInvoicePreview(updated, "test.pdf", null);
  m.zleceniaLog = [1000, 777].map((wartoscNetto, i) => ({ id: String(i), data: "2026-12-10", kierowca: "Rafał Gustab", plate: "KK2063A", wartoscNetto }));
  const p = obliczLogistyka(data, 12).rafalProfit;
  assert.deepEqual([p.gross, p.vat, p.ordersNet], [16098, 2515, 1000]);
});
