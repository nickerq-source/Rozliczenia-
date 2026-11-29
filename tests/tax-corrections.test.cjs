/* eslint-disable @typescript-eslint/no-require-imports -- Exercise local application modules on synthetic records. */
const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/register-ts.cjs");
const { podatkiRoku, kosztyWgKategorii, getUstawienia, pitLiniowyYtd } = require("../src/lib/tax.ts");
const { rozbijWpis, rozbijKoszt, purchaseDocumentInfo, DEFAULT_COST_SETTINGS } = require("../src/lib/purchase-amounts.ts");
const { calculateInvoiceAmounts } = require("../src/lib/invoice-amounts.ts");
const { calculateMonthlyIncomeTaxByRate } = require("../src/lib/monthly-income-tax.ts");
const { calculateScaleTaxYtd, describeDivisionScale } = require("../src/lib/income-tax-calculation.ts");
const { fuelDocumentPeriod } = require("../src/lib/fuel-document-period.ts");

const month = (sale, cost, leasing = 0) => ({
  faktury: sale ? [{ id: "sale", kwota: sale, amountMode: "netto" }] : [],
  inneKoszty: cost ? [{ id: "purchase", koszt: cost, amountMode: "brutto", vatRate: "0.23" }] : [],
  dni: {}, tankowanie: [], leasing,
});

test("T1: purchase reversals increase VAT and income, including a correction-only month", () => {
  for (const sale of [0, 100]) {
    const data = { miesiace: { 6: month(1000, 123), 7: month(sale, -123, sale ? 0 : 2300) } };
    const before = structuredClone(data);
    const [, july] = podatkiRoku(data);
    assert.equal(july.vatNaliczony, -23);
    assert.equal(july.vatDoZaplaty, sale ? 46 : 23);
    assert.equal(july.dochodYtd, sale ? 1100 : 1000);
    assert.equal(july.pitMiesiac, sale ? 24 : 12);
    assert.equal(july.aktywny, true);
    if (!sale) assert.equal(july.zdrowotna, 0);
    assert.deepEqual(kosztyWgKategorii(data, 7).kategorie, [{ kategoria: "inne", label: "inne", suma: 0, liczba: 2 }]);
    assert.deepEqual(data, before);
  }
});

test("T2: manual sale credit reduces YTD income and carries VAT forward without a cash refund", () => {
  const [june, july, august] = podatkiRoku({ miesiace: {
    6: month(1000), 7: month(-200, 0, 2300), 8: month(300),
  } });
  assert.equal(june.pitMiesiac, 120);
  assert.deepEqual([july.dochodYtd, july.pitYtd, july.pitMiesiac, july.vatNalezny, july.vatNadwyzkaDoPrzeniesienia],
    [800, 96, 0, -46, 46]);
  assert.deepEqual([august.pitMiesiac, august.vatDoZaplaty], [12, 23]);
  assert.deepEqual(calculateInvoiceAmounts({ kwota: -246, amountMode: "brutto" }), { netto: -200, vat: -46, brutto: -246 });
  assert.deepEqual(calculateInvoiceAmounts({ kwota: -100, rodzaj: "premiowana" }), { netto: 0, vat: 0, brutto: 0 });
});

test("T4: keep document year; historical entry stays outside taxes until explicitly assigned", () => {
  const old = fuelDocumentPeriod("2025-07-15", 9);
  assert.deepEqual(old, { iso: "2025-07-15", isHistorical: true, accountingMonth: 9, accountingYear: 2026, includeInReports: false });
  assert.equal(fuelDocumentPeriod("2026-07-15", 9).accountingMonth, 7);
  assert.equal(fuelDocumentPeriod("2026-07-15").includeInReports, true);
  assert.equal(fuelDocumentPeriod("2027-07-15").isHistorical, true);
  assert.equal(fuelDocumentPeriod("2025-02-29"), null);
  const fuel = { ...old, id: "f", data: old.iso, koszt: 123, status: "approved", hasInvoice: true };
  const data = { miesiace: { 9: { ...month(), tankowanie: [fuel] } } };
  assert.equal(podatkiRoku(data)[3].vatNaliczony, 0);
  fuel.includeInReports = true;
  assert.equal(podatkiRoku(data)[3].vatNaliczony, 23);
  assert.equal(fuel.data, "2025-07-15");
});

test("T5: division threshold description follows the actual stored scale without rewriting it", () => {
  for (const [firstTaxThreshold, expected] of [[50000, 22000], [120000, 12000]]) {
    const settings = getUstawienia({ miesiace: {}, ustawienia: { firstTaxThreshold, incomeTaxScope: "company_division" } });
    assert.ok(describeDivisionScale(settings).replace(/\s/g, "").includes(String(firstTaxThreshold) + "zł"));
    assert.equal(calculateScaleTaxYtd(100000, settings), expected);
  }
});

test("T6: use reconciled receipt cents, preserve gross, deduction percentage and manual rate edits", () => {
  const row = { koszt: 12.32, amountMode: "brutto", netAmount: 10, vatAmount: 2.32, vatRate: "0.23", kategoria: "paliwo_adblue", hasInvoice: true };
  const purchase = (patch = {}) => rozbijWpis({ ...row, ...patch });
  const doc = purchase();
  assert.deepEqual([doc.netto, doc.vatDoOdliczenia, doc.kosztPit], [10, 2.32, 10]);
  const partial = purchase({ vatDeductionPercent: 50 });
  assert.deepEqual([partial.vatDoOdliczenia, partial.kosztPit], [1.16, 11.16]);
  assert.equal(purchase({ vatAmount: 1.11 }).vat, 2.30);
  assert.equal(purchase({ vatZrodlo: "manual", vatRate: "0.08" }).vat, 0.91);
  assert.equal(purchase({ documentStatus: "brak" }).vatDoOdliczenia, 0);
  assert.equal(podatkiRoku({ miesiace: { 6: { ...month(), tankowanie: [{ ...row, status: "approved" }] } } })[0].vatNaliczony, 2.32);
});

test("T7: 19 percent is identical in automatic and manual modes for every cent through 1000 PLN", () => {
  const settings = getUstawienia({ miesiace: {}, ustawienia: { taxForm: "liniowy" } });
  for (let cents = 1; cents <= 100000; cents++) {
    const expected = Math.floor((cents * 19 + 50) / 100) / 100;
    assert.equal(pitLiniowyYtd(cents / 100, settings), expected);
    assert.equal(calculateMonthlyIncomeTaxByRate(cents / 100, 19), expected);
  }
});

test("T7: an exact reversal cancels every component even at half-cent boundaries", () => {
  for (const mode of ["netto", "brutto"]) for (const rate of ["0.05", "0.08", "0.23"]) {
    for (const percent of [0, 50, 100]) for (const amount of [0.01, 0.5, 1.5, 12.32, 19.99, 42.5]) {
      const debit = rozbijKoszt(amount, mode, rate, true, percent);
      const credit = rozbijKoszt(-amount, mode, rate, true, percent);
      for (const k of Object.keys(debit)) assert.equal(credit[k] + debit[k], 0);
      assert.equal(Math.round((debit.kosztPit + debit.vatDoOdliczenia) * 100), Math.round(debit.brutto * 100));
    }
  }
});

test("T5/T7: scale rounds once across both bands; agrees with an integer oracle around the threshold", () => {
  const settings = getUstawienia({ miesiace: {} });
  for (const standalone of [false, true]) {
    const context = { ...settings, incomeTaxScope: standalone ? "standalone" : "company_division",
      firstTaxThreshold: 42.53, firstTaxRate: 0.19, secondTaxRate: 0.315,
      taxFreeAmount: 1, taxReducingAmount: 0.17 };
    for (let i = 0; i <= 10000; i++) {
      const low = Math.min(i, 4253);
      const tax = BigInt(low) * 1900n + BigInt(i - low) * 3150n - (standalone ? 170000n : 0n);
      const expected = (standalone && i <= 100) || tax < 0n ? 0 : Number((tax + 5000n) / 10000n) / 100;
      assert.equal(calculateScaleTaxYtd(i / 100, context), expected);
    }
  }
  assert.equal(calculateScaleTaxYtd(119999.99, settings), 14400);
  assert.equal(calculateScaleTaxYtd(120000, settings), 14400);
  assert.equal(calculateScaleTaxYtd(120000.02, settings), 14400.01);
  const custom = { ...settings, firstTaxRate: 0.1734567, linearTaxRate: 0.1734567 };
  assert.match(describeDivisionScale(custom), /17,34567%/);
  assert.equal(calculateScaleTaxYtd(100000, custom), 17345.67);
  assert.equal(pitLiniowyYtd(100000, custom), 17345.67);
});

test("E1: describe the evidence separately from its tax eligibility under the actual defaults", () => {
  const settings = { ...DEFAULT_COST_SETTINGS, defaultCostHasInvoice: false };
  for (const [patch, status, included] of [
    [{}, "brak", false], [{ hasInvoice: true }, "faktura", true],
    [{ documentStatus: "brak", hasInvoice: true }, "brak", false],
    [{ documentStatus: "paragon", hasInvoice: false }, "paragon", false],
  ]) {
    assert.deepEqual(purchaseDocumentInfo(patch, settings), { status, included });
    assert.equal(rozbijWpis({ koszt: 123, ...patch }, settings).vatDoOdliczenia, included ? 23 : 0);
  }
});
