/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses the local TS require hook. */
const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/register-ts.cjs");
const { podatkiRoku, kosztyWgKategorii } = require("../src/lib/tax.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { companyPeriod, cumulativeStatementRows } = require("../src/lib/company-settlement.ts");

test("tax-only July contributes to cash and income tax without adding payroll or health", () => {
  const data = { miesiace: { 6: { ...domyslneDaneMiesiaca(6), leasing: 0,
    faktury: [{ id: "i", kwota: 10000, amountMode: "netto" }], podatekDochodowyStawkaMiesieczna: 0 } } };
  const year = podatkiRoku(data);
  const june = companyPeriod(year, 6, data);
  const july = companyPeriod(year, 7, data);
  const adjustment = july.months.at(-1);
  assert.equal(june.totals.incomeTax, 0);
  assert.equal(adjustment.aktywny, true);
  assert.equal(adjustment.pitMiesiac, 1200);
  assert.equal(adjustment.zdrowotna + adjustment.obciazeniaPracownika, 0);
  assert.equal(adjustment.cashflowPoPodatkach, -1200);
  assert.equal(july.totals.incomeTax, 1200);
  assert.equal(july.totals.finalCash, 7900);
  assert.equal(july.totals.liabilities - june.totals.liabilities, 1200);
  assert.deepEqual(cumulativeStatementRows(july).map(([,v])=>v), [1200, 4400, 7900, 7900, 0]);
  assert.equal(companyPeriod(year, 8, data).totals.incomeTax, 1200);
});

test("future fixed contract belongs to forecast only, moves into period on selecting December", () => {
  const data = { miesiace: {} };
  const year = podatkiRoku(data);
  const october = companyPeriod(year, 10, data), november = companyPeriod(year, 11, data), december = companyPeriod(year, 12, data);
  assert.equal(october.totals.finalCash, 0);
  assert.equal(november.totals.finalCash, -6222.82);
  assert.equal(november.totals.liabilities, 2616.97);
  assert.deepEqual(november.future.map(r => r.miesiac), [12]);
  assert.equal(november.forecast.finalCash, -6222.82);
  assert.equal(november.projectedYearCash, december.totals.finalCash);
  assert.equal(december.totals.finalCash, -12445.64);
  assert.equal(december.future.length, 0);
});

test("cost categories follow the selected cutoff including December", () => {
  const data = { miesiace: { 12: { ...domyslneDaneMiesiaca(12), inneKoszty: [{ id: "i", koszt: 50 }] } } };
  assert.deepEqual(kosztyWgKategorii(data, 11).kategorie, []);
  assert.equal(kosztyWgKategorii(data, 12).kategorie[0].suma, 50);
});
