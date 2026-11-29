/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the actual TS finance modules offline. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
const { recalculateInvoiceImport, saveInvoicePreview } = require("../src/lib/invoice-import.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");
const { previewDriverEntries } = require("../src/lib/admin-preview.ts");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiMiesiaca } = require("../src/lib/tax.ts");
const { companySettlementTotals } = require("../src/lib/company-settlement.ts");
const { transferBalance } = require("../src/lib/owner-transfers.ts");

test("mixed fleet invoice: saved driver split, cash, tax and owner remittance reconcile in cents", () => {
  const date = "2026-11-10";
  const row = (id, driverName, cost) => ({ date, orderNumber: id, driverName, cost, orderKind: "D", km: 30, vehicleType: "4/10" });
  const invoice = recalculateInvoiceImport({ filters: { ...sharedInvoiceDrivers(), vehicleType: "4/10" }, sourceRows: [
    row("A", "YEVHENII PITIANIN", 10000), row("B", "RAFAŁ GUSTAB", 8000), row("C", "ARTUR SZADY", 6000),
  ] }, { dateFrom: date, dateTo: date, overrides: [], manualDateRangeSelected: false, comment: "", additions: [] });
  assert.deepEqual([invoice.netto, invoice.brutto, invoice.reviewRows.length, invoice.rejectedRows[0].orderNumber], [18000, 22140, 0, "C"]);
  const fuel = (id, driverId, koszt) => ({ id, driverId, data: date, koszt, litry: 10, status: "approved", amountMode: "brutto", vatRate: "0.23" });
  const m = { ...domyslneDaneMiesiaca(11), leasing: 0, dni: { [date]: { data: date, kolka: 1, szkolenie: 0 } },
    rafal: { days: [{ date, status: "praca_zlecenia", courses: 3, ordersNet: 80, orderBreakdown: { count: 2, rate: 40 }, leaveNet: null, note: "" }] },
    tankowanie: [fuel("f1", "zenia", 123), fuel("f2", "rafal", 246)],
    inneKoszty: [{ id: "lease", data: date, nazwa: "Leasing", koszt: 1230, kategoria: "leasing", amountMode: "brutto", vatRate: "0.23" }] };
  const start = { miesiace: { 11: m }, ustawienia: { pracownikOficjalnyEnabled: true, pracownikBruttoMies: 1255 } };
  const next = structuredClone(start);
  next.miesiace[11].faktury.push({ id: "test", label: "Test", kwota: invoice.brutto, amountMode: "brutto",
    pdfImport: saveInvoicePreview(invoice, "synthetic.pdf", "TEST") });
  const saved = prepareWorkspaceSave(start, next);
  const month = saved.miesiace[11];
  assert.deepEqual(["zenia", "rafal"].map(id => previewDriverEntries(month, id).assignedNet), [10000, 8000]);
  assert.deepEqual(month.rafal.days, m.rafal.days);
  assert.deepEqual(month.dni, m.dni);
  const tax = podatkiMiesiaca(saved, 11);
  const totals = companySettlementTotals(tax, obliczWynikMiesiaca(11, month, getUstawienia(saved), saved.miesiace));
  assert.deepEqual([totals.driverPayouts, totals.employeeCharges, totals.purchaseCosts], [3705.85, 2576.73, 1599]);
  assert.deepEqual([tax.vatDoZaplaty, tax.dochod, tax.pitMiesiac, tax.zdrowotna], [3841, 9262.42, 1111.49, 833.62]);
  assert.deepEqual([totals.revenueGross, totals.taxLiabilities, totals.finalCash], [22140, 8362.84, 8472.31]);
  assert.equal(transferBalance(totals.taxLiabilities, [{ cents: 100000 }]).remaining, 7362.84);
});
