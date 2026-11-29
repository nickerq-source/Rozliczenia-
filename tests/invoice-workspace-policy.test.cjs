/* eslint-disable @typescript-eslint/no-require-imports -- Application modules use the shared TS test hook. */
require("./helpers/register-ts.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { applyFleetCommand } = require("../src/lib/fleet-commands.ts");
const { recalculateInvoiceImport, sameInvoiceDocumentRange, saveInvoicePreview, invoiceImportError } = require("../src/lib/invoice-import.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");

const empty = () => ({ miesiace: { 10: domyslneDaneMiesiaca(10), 11: domyslneDaneMiesiaca(11) } });
const dates = ["2026-10-31", "2026-11-01"];
function preview(prefix = "main", needsReview = false, overrides = []) {
  const rows = dates.map((date, i) => ({ date, orderNumber: prefix + i, orderKind: "D", driverName: "YEVHENII PITIANIN",
    vehicleType: "4/10", km: 12, cost: 100, needsReview: needsReview && i === 1 }));
  return recalculateInvoiceImport({ sourceRows: rows, filters: { driverName: rows[0].driverName, vehicleType: "4/10" } },
    { dateFrom: dates[0], dateTo: dates[1], overrides, manualDateRangeSelected: false, comment: "", additions: [] });
}
function add(data, month, value, number, id) {
  const next = structuredClone(data);
  next.miesiace[month].faktury.push({ id, label: id, kwota: value.brutto, pdfImport: saveInvoicePreview(value, "test.pdf", number) });
  return next;
}
const fleet = (data, month, value, number, id) => applyFleetCommand(data,
  { kind: "invoice", month, preview: value, fileName: "test.pdf", number, id }, "Admin", "event", "2026-11-18").data;

test("przełom miesięcy: powtórzone pozycje blokują oba zapisy, również przy tym samym lokalnym ID", () => {
  const value = preview(), current = add(empty(), 10, value, "FV1", "local");
  for (const number of ["FV1", "inna", null]) {
    assert.match(invoiceImportError(current.miesiace, 11, number, value, "local"), /miesiąc 10/);
    assert.throws(() => prepareWorkspaceSave(current, add(current, 11, value, number, "local")), /miesiąc 10/);
    assert.throws(() => fleet(current, 11, value, number), /miesiąc 10/);
  }
  const next = structuredClone(current);
  next.miesiace[10].faktury.at(-1).pdfImport.komentarz = "Poprawiony opis";
  assert.equal(prepareWorkspaceSave(current, next).miesiace[10].faktury.at(-1).pdfImport.komentarz, "Poprawiony opis");
});

test("ten sam zakres: odrębna faktura z dodatkiem zostaje obok głównej", () => {
  const data = add(empty(), 10, preview(), "FV1", "main");
  const extra = preview("extra");
  for (const month of [10, 11]) {
    assert.equal(invoiceImportError(data.miesiace, month, "DOD1", extra), null);
    for (const next of [prepareWorkspaceSave(data, add(data, month, extra, "DOD1", "extra")), fleet(data, month, extra, "DOD1")]) {
      assert.deepEqual(Object.values(next.miesiace).flatMap(m => m.faktury.filter(f => f.pdfImport).map(f => f.pdfImport.numerFaktury)), ["FV1", "DOD1"]);
    }
  }
});

test("wspólny wiersz i numer, lecz inny zakres, to konflikt, nie propozycja zastąpienia faktury", () => {
  const main = preview(), data = add(empty(), 10, main, "FV1", "main");
  const saved = data.miesiace[10].faktury.at(-1).pdfImport;
  const partial = recalculateInvoiceImport(main, { dateFrom: dates[0], dateTo: dates[0], manualDateRangeSelected: true,
    comment: "", additions: [], overrides: [] });
  assert.equal(sameInvoiceDocumentRange(saved, "FV1", main), true);
  assert.equal(sameInvoiceDocumentRange(saved, "FV1", partial), false);
  assert.match(invoiceImportError(data.miesiace, 10, "FV1", partial), /już zapisane/);
});

test("cofnięcie podmiany nie przywraca pozycji rozliczonych w międzyczasie w drugim miesiącu", () => {
  const data = add(empty(), 10, preview(), "FV1", "main");
  const replaced = fleet(data, 10, preview("new"), "FV2", "main");
  const other = prepareWorkspaceSave(replaced, add(replaced, 11, preview(), "FV1", "other"));
  assert.throws(() => applyFleetCommand(other, { kind: "undo", id: "event" }, "Admin", "undo", "2026-11-19"), /przywróciłoby/);
});

test("review nie przechodzi przez potwierdzenie ani przez pominięcie listy w PUT; jawne wykluczenie pozwala zapisać", () => {
  const data = empty(), value = preview("review", true);
  assert.match(invoiceImportError(data.miesiace, 10, "FV", value), /popraw lub wyklucz/);
  assert.throws(() => fleet(data, 10, value, "FV"), /popraw lub wyklucz/);
  const proposed = add(data, 10, value, "FV", "review");
  proposed.miesiace[10].faktury.at(-1).pdfImport.reviewRows = [];
  assert.throws(() => prepareWorkspaceSave(data, proposed), /popraw lub wyklucz/);
  const fixed = preview("review", true, [{ transportOrderId: "review1", manuallyOverridden: true, includeInSettlement: false }]);
  for (const next of [fleet(data, 10, fixed, "FV"), prepareWorkspaceSave(data, add(data, 10, fixed, "FV", "review"))]) {
    assert.equal(next.miesiace[10].faktury.at(-1).pdfImport.netto, 100);
  }
});

test("zakres bez pokrycia nie trafia do klikniętego miesiąca; bez zmian nie walidujemy na nowo starych importów", () => {
  const data = empty(), value = preview();
  assert.match(invoiceImportError(data.miesiace, 12, "FV", value), /nie pokrywa/);
  assert.throws(() => fleet(data, 12, value, "FV"), /nie pokrywa/);
  const legacy = add(data, 10, preview("old", true), "OLD", "old");
  const next = structuredClone(legacy);
  next.miesiace[11].leasing = 123;
  assert.equal(prepareWorkspaceSave(legacy, next).miesiace[11].leasing, 123);
});
