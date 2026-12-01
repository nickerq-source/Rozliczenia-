/* eslint-disable @typescript-eslint/no-require-imports -- local TS test harness */
const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/register-ts.cjs");
const { expensePurpose, monthInvestments, investmentStatement } = require("../src/lib/investments.ts");
const { companyPeriod, companyTaxLiabilities } = require("../src/lib/company-settlement.ts");
const { podatkiRoku, getUstawienia } = require("../src/lib/tax.ts");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");

const deposit = { id: "lease-start", kategoria: "leasing", nazwa: "leasing wpłata początkowa auta",
  paidBy: "Firma", companyExpense: true, koszt: 40000, amountMode: "brutto" };

test("the lease deposit is presentational; amount, payer and asset allocation do not classify spending", () => {
  for (const nazwa of ["Leasing – wpłata początkowa auta", "OPŁATA WSTĘPNA", "wplata poczatkowa"]) {
    assert.equal(expensePurpose({ ...deposit, nazwa }), "investment");
  }
  for (const nazwa of ["Leasing", "Rata leasingu", "Leasing bez wpłaty początkowej", "Wpłata początkowa + rata"]) {
    assert.equal(expensePurpose({ ...deposit, nazwa }), "operating");
  }
  assert.equal(expensePurpose({ ...deposit, kategoria: "inne", nazwa: "Zakup" }), "operating");
  assert.equal(expensePurpose({ ...deposit, spendingPurpose: "operating" }), "operating");
  assert.equal(expensePurpose({ ...deposit, nazwa: "Przyczepa", paidBy: "Artur", spendingPurpose: "investment" }), "investment");
});

test("the bridge uses gross signed amounts once, including purchases without tax deduction and refunds", () => {
  const items = monthInvestments(11, [deposit,
    { ...deposit, id: "refund", koszt: -10.21, hasInvoice: false },
    { ...deposit, id: "asset", koszt: 100, amountMode: "netto", vatRate: "0.23" },
    { ...deposit, id: "monthly", nazwa: "Rata", koszt: 2300 }]);
  const split = investmentStatement(-18580.05, items);
  assert.deepEqual([split.before, split.invested, split.after], [21532.74, 40112.79, -18580.05]);
  assert.equal(investmentStatement(100, []).before, 100);
  assert.equal(investmentStatement(50, items.filter(i => i.id === "refund")).before, 39.79);
  const refundOnly = { ...domyslneDaneMiesiaca(7), leasing: 2300, inneKoszty: [{ ...deposit, koszt: -10.21 }] };
  assert.equal(obliczWynikMiesiaca(7, refundOnly).leasing, -10.21);
});

test("a legacy closed month keeps its saved tax, partner payment data and owner transfer; future purchases stay out", () => {
  const make = m => ({ ...domyslneDaneMiesiaca(m), leasing: 0, inneKoszty: [deposit] });
  const data = { miesiace: { 11: make(11), 12: make(12) }, ownerTransfers: { 11: [{ cents: 10000 }] } };
  const before = podatkiRoku(data);
  const nov = before.find(r => r.miesiac === 11);
  data.miesiace[11].zamkniety = { locked: true, rozliczenie: { version: 1, settings: getUstawienia(data, 11), tax: nov } };
  const original = JSON.stringify(data);
  const period = companyPeriod(podatkiRoku(data), 11, data);
  assert.equal(period.investments.invested, 40000);
  assert.equal(period.investments.items.length, 1);
  assert.equal(period.investments.after, period.totals.finalCash);
  assert.equal(period.investments.before, Math.round((period.totals.finalCash + 40000) * 100) / 100);
  assert.deepEqual(podatkiRoku(data), before);
  assert.equal(JSON.stringify(data), original);
  const open = { miesiace: { 11: { ...make(11), inneKoszty: [{ ...deposit, spendingPurpose: "operating" }] }, 12: make(12) } };
  const reclassified = podatkiRoku(open);
  assert.deepEqual(reclassified, before);
  assert.equal(companyTaxLiabilities(reclassified.find(r => r.miesiac === 11)), companyTaxLiabilities(nov));
});
