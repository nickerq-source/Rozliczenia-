/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the production settlements. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { obliczLogistyka } = require("../src/lib/logistyk.ts");
const { podatkiMiesiaca } = require("../src/lib/tax.ts");

const expense = (id, koszt, fields = {}) => ({ id, koszt, data: "2026-12-01", ...fields });
const vehicles = [{ id: "r", driverId: "rafal" }, { id: "z", driverId: "zenia" }];
const retainedFuel = [expense("pinned", 123, { driverId: "zenia", vehicleId: "r" }), expense("legacy", 246)];
const retainedCosts = [
  expense("firm", 1230, { companyExpense: true, driverId: "rafal", spendingPurpose: "investment" }),
  expense("firm-lease", 2460, { companyExpense: true, kategoria: "leasing" }),
  expense("old-purchase", 369),
];
const sale = { id: "other-sale", kwota: 20000, amountMode: "netto" };
const rafalSale = { id: "rafal-sale", kwota: 24600, pdfImport: {
  netto: 20000, brutto: 24600, filters: { driverNames: ["RAFAL GUSTAB"] },
} };

for (const [label, leaseOwner, retainedLease] of [
  ["explicit driver", { driverId: "rafal" }, 2300],
  ["old vehicle-only instalment", { vehicleId: "r" }, 0],
]) {
  test("Rafal marginal taxes retain other fuel, company purchases and booked lease: " + label, () => {
    const m = { ...domyslneDaneMiesiaca(12), leasing: 2300, faktury: [sale, rafalSale],
      tankowanie: [...retainedFuel, expense("by-car", 615, { vehicleId: "r" }),
        expense("by-driver", 123, { driverId: "rafal", vehicleId: "z" })],
      inneKoszty: [...retainedCosts, expense("rafal-lease", 1230, { kategoria: "leasing", ...leaseOwner })] };
    const data = { vehicles, miesiace: { 12: m } };
    const actual = podatkiMiesiaca(data, 12);
    const reference = podatkiMiesiaca({ vehicles, miesiace: { 12: { ...m, leasing: retainedLease,
      faktury: [sale], tankowanie: retainedFuel, inneKoszty: retainedCosts,
      rafal: { days: [], payrollSettings: { ...actual.rafal.settings, enabled: false } },
    } } }, 12);
    const profit = obliczLogistyka(data, 12).rafalProfit;
    assert.deepEqual([profit.costs.fuel, profit.costs.leasing, profit.costs.other], [738, 1230, 0]);
    const cents = n => Math.round(n * 100);
    for (const [value, field] of [[profit.vat, "vatDoZaplaty"], [profit.incomeTax, "pitMiesiac"], [profit.health, "zdrowotna"]]) {
      assert.equal(cents(value), cents(actual[field]) - cents(reference[field]), field);
    }
  });
}
