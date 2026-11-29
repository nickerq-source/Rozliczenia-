/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the production modules on in-memory PDF bytes. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { PDFDocument, StandardFonts } = require("pdf-lib");
const { extractInvoicePages } = require("../src/lib/invoice-pdf.ts");
const { parseInvoiceTable } = require("../src/lib/invoice-table.ts");
const { recalculateInvoiceImport, saveInvoicePreview, restoreInvoiceEdits, invoiceDriverGroups } = require("../src/lib/invoice-import.ts");
const { FLEET_DRIVERS: [zenia, rafal], sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");
const { applyFleetCommand } = require("../src/lib/fleet-commands.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { sumInvoiceNet, sumInvoiceGross } = require("../src/lib/invoice-amounts.ts");
const { normalizeMonthInvoices } = require("../src/lib/invoice-weeks.ts");
const { previewDriverEntries } = require("../src/lib/admin-preview.ts");

const day = "2026-12-01", next = "2026-12-02";
const route = "001/12/26CLKR2/D", order = "001/12/26CLKR2/I", other = "002/12/26CLKR2/D";
const empty = () => ({ miesiace: { 12: domyslneDaneMiesiaca(12) } });
const addition = { id: "add", driverName: rafal, date: next, type: "inny", netto: 10, brutto: 12.3,
  vatRate: 0.23, vatAmount: 2.3, addToInvoice: true, addToDriverSettlement: false };

async function invoiceBytes(rows, total, number = "5800000001") {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([1850, 800]);
  const cell = (text, col, y) => page.drawText(text, { x: 10 + col * 100, y, size: 7, font });
  ["Nr zlecenia", "Trasa", "Imie i nazwisko", "Typ srodka", "zaladunku", "Odleglosc", "paletowych", "Waga", "Uwagi",
    "Koszt potwierdzony", "Koszt linia", "Koszt dystrybucja", "Koszt viatol", "Koszt inne", "Koszt galaxy",
    "Status ZT", "Id zaproszenia", "Kod przewoznika"].forEach((text, i) => cell(text, i, 730));
  if (total !== null) { cell("Koszt potwierdzony - SUM", 9, 780); cell(String(total), 9, 770); }
  rows.forEach(([id, driver, cost, date = day], i) => {
    const y = 690 - 40 * i;
    const fragments = id.split("|");
    fragments.forEach((part, line) => cell(part, 0, y - 9 * line));
    [driver, "4/10", date, "10"].forEach((v, j) => cell(v, j + 2, y));
    cell(String(cost), 9, y);
    if (number) cell(number, 16, y);
  });
  return pdf.save();
}

async function parse(rows, total, number) {
  return parseInvoiceTable(await extractInvoicePages(await invoiceBytes(rows, total, number)), sharedInvoiceDrivers());
}

// Run the real upload handler, replacing only its database-backed session lookup.
function offlineUpload() {
  const Module = require("node:module");
  const file = require.resolve("../src/app/api/import-invoice/route.ts");
  const handler = new Module(file, module);
  handler.filename = file;
  handler.require = id => id === "@/lib/supabase-server" ? { getSessionProfile: async () => ({ role: "admin" }) }
    : id.startsWith("@/") ? require("../src/" + id.slice(2) + ".ts") : require(id);
  require.extensions[".ts"](handler, file);
  return async (bytes, fields = {}) => {
    const form = new FormData();
    form.set("file", new File([bytes], "test.pdf", { type: "application/pdf" }));
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const res = await handler.exports.POST(new Request("http://localhost/api/import-invoice", { method: "POST", body: form }));
    const { invoiceNumber, filtered } = await res.json();
    return { status: res.status, preview: filtered && { ...filtered, invoiceNumber } };
  };
}

function edit(p, changes = {}) {
  return recalculateInvoiceImport(p, { dateFrom: p.filters.dateFrom, dateTo: p.filters.dateTo, overrides: p.recordOverrides ?? [],
    additions: p.dodatkiReczne ?? [], comment: "", manualDateRangeSelected: false, ...changes });
}
function workspace(data, preview, id) {
  const candidate = structuredClone(data);
  const f = { id, label: id, kwota: preview.brutto, amountMode: "brutto",
    pdfImport: saveInvoicePreview(preview, "test.pdf", preview.invoiceNumber) };
  const invoices = candidate.miesiace[12].faktury;
  const index = invoices.findIndex(v => v.id === id);
  if (index < 0) invoices.push(f); else invoices[index] = { ...invoices[index], ...f };
  return prepareWorkspaceSave(data, candidate);
}
function fleet(data, preview, id) {
  return applyFleetCommand(data, { kind: "invoice", month: 12, preview, number: preview.invoiceNumber, fileName: "test.pdf",
    id: data.miesiace[12].faktury.some(f => f.id === "fleet-" + id) ? "fleet-" + id : undefined }, "Test", id, day).data;
}
const writes = [workspace, fleet];
const amounts = data => [sumInvoiceNet(data.miesiace[12].faktury), sumInvoiceGross(data.miesiace[12].faktury),
  ...["zenia", "rafal"].map(k => previewDriverEntries(data.miesiace[12], k).assignedNet)];

test("company sale toggle narrows drivers but never admits Artur or silently discards an unknown driver", async () => {
  const upload = offlineUpload(), unknown = "003/12/26CLKR2/I", artur = "ARTUR SZADY";
  const bytes = await invoiceBytes([[route, zenia, 100], [order, rafal, 50], [other, artur, 30], [unknown, "TEST OSOBA", 20]], 200);
  const exclusion = { transportOrderId: unknown, manuallyOverridden: true, includeInSettlement: false };
  for (const [fields, expected, z, r] of [[{ mode: "fleet" }, [route, order], 100, 50],
    [{ mode: "sale-driver", driverName: zenia }, [route], 100, 0], [{ mode: "sale-driver", driverName: rafal }, [order], 0, 50]]) {
    const { status, preview } = await upload(bytes, fields);
    assert.equal(status, 200);
    assert.deepEqual(preview.includedRows.map(row => row.orderNumber), expected);
    assert.ok(preview.rejectedRows.some(row => row.orderNumber === other));
    assert.deepEqual(preview.reviewRows.map(row => row.orderNumber), [unknown]);
    const confirmedOnly = edit(preview, { overrides: [{ ...exclusion, includeInSettlement: true, reviewConfirmed: true }] });
    for (const write of writes) {
      for (const unresolved of [preview, confirmedOnly]) assert.throws(() => write(empty(), unresolved, "x"), /popraw lub wyklucz/);
    }
    const resolved = edit(preview, { overrides: [exclusion] });
    assert.deepEqual(amounts(workspace(empty(), resolved, "x")), [z + r, (z + r) * 123 / 100, z, r]);
    if (fields.mode === "fleet") assert.deepEqual(amounts(fleet(empty(), resolved, "x")), [150, 184.5, 100, 50]);
    if (fields.driverName === rafal) {
      const corrected = edit(preview, { overrides: [{ ...exclusion, includeInSettlement: true, reviewConfirmed: true, correction: { driverName: rafal } }] });
      assert.deepEqual(amounts(workspace(empty(), corrected, "x")), [70, 86.1, 0, 70]);
    }
  }
  for (const driverName of [artur, "TEST OSOBA"]) assert.equal((await upload(bytes, { mode: "sale-driver", driverName })).status, 400);
  const { preview: generic } = await upload(bytes, { driverName: artur });
  assert.equal(generic.netto, 30);
  for (const write of writes) assert.throws(() => write(empty(), generic, "new"), /popraw lub wyklucz/);

  const history = empty(), original = saveInvoicePreview(generic, "old.pdf", generic.invoiceNumber);
  history.miesiace[12].faktury.push({ id: "old", label: "old", kwota: generic.brutto, pdfImport: original });
  const candidate = structuredClone(history);
  candidate.miesiace[12].faktury.push({ id: "manual", label: "manual", kwota: 10 });
  assert.deepEqual(prepareWorkspaceSave(history, candidate).miesiace[12].faktury.find(f => f.id === "old").pdfImport, original);
});

test("dedicated Damian upload still exposes the original /I order without creating company revenue", async () => {
  const { extractAutomaticLogisticsOrderResult } = require("../src/lib/logistyk-orders.ts");
  const { status, preview } = await offlineUpload()(await invoiceBytes([[order, "DAMIAN TEST", 40]], 40));
  assert.equal(status, 200);
  assert.equal(preview.filters.driverPolicy, undefined);
  assert.deepEqual(preview.sourceRows.map(row => row.orderNumber), [order]);
  const candidate = empty();
  candidate.miesiace[12].fakturyZlecenLog = [{ id: "dam", nazwaPliku: "test.pdf", plate: "TEST", kierowca: "Damian",
    pdfImport: saveInvoicePreview(preview, "test.pdf", preview.invoiceNumber) }];
  const saved = prepareWorkspaceSave(empty(), candidate);
  const { included } = extractAutomaticLogisticsOrderResult([], saved.miesiace[12].fakturyZlecenLog, 12);
  assert.deepEqual(included.map(row => [row.sourceOrderNumber, row.kierowca, row.wartoscNetto]), [[order, "Damian", 40]]);
  assert.deepEqual(amounts(saved), [0, 0, 0, 0]);
});

test("F1: wrapped PDF row survives byte extraction; incomplete or unreconciled documents cannot be saved", async () => {
  const rows = [["001/12/26|CLKR2/D", zenia, 100], [other, rafal, 50]];
  const good = await parse(rows, 150);
  assert.deepEqual(good.sourceRows.map(r => r.orderNumber), [route, other]);
  assert.equal(good.documentCheck.matched, true);
  const missing = await parse([["UNREADABLE", zenia, 100], rows[1]], 150);
  assert.deepEqual([missing.sourceRows.length, missing.documentCheck.differenceCents], [1, -10000]);
  const noTotal = await parse(rows, null);
  for (const write of writes) {
    assert.deepEqual(amounts(write(empty(), good, "good")), [150, 184.5, 100, 50]);
    for (const broken of [missing, noTotal]) assert.throws(() => write(empty(), broken, "bad"), /sumy całego PDF/);
  }
});

test("F2: correction, exclusion, restoration and cross-document conflict use the full source number", async () => {
  const p = await parse([[route, zenia, 100], [order, rafal, 20], [other, zenia, 10]], 130);
  const decision = { transportOrderId: order, manuallyOverridden: true, includeInSettlement: false };
  const excluded = edit(p, { overrides: [decision] });
  const corrected = edit(p, { overrides: [{ ...decision, includeInSettlement: true, reviewConfirmed: true, correction: { driverName: zenia } }] });
  const restored = edit(excluded, { overrides: [] });
  assert.deepEqual(excluded.rejectedRows.map(r => r.orderNumber), [order]);
  assert.deepEqual(corrected.includedRows.map(r => r.manuallyOverridden), [false, true, false]);
  const supplement = await parse([[order, rafal, 20]], 20, "5800000002");
  const duplicate = edit(await parse([[route, zenia, 100], [route, zenia, 100], [other, zenia, 10]], 210),
    { overrides: [{ ...decision, transportOrderId: route }] });
  for (const write of writes) {
    const first = write(empty(), excluded, "one");
    assert.deepEqual(amounts(first), [110, 135.3, 110, 0]);
    assert.deepEqual(amounts(write(first, supplement, "two")), [130, 159.9, 110, 20]);
    assert.deepEqual(amounts(write(first, restored, "one")), [130, 159.9, 110, 20]);
    assert.deepEqual(amounts(write(first, corrected, "one")), [130, 159.9, 130, 0]);
    assert.throws(() => write(empty(), duplicate, "dup"), /pozycje wymagające/);
  }
});

test("F3: changing the date range shows only in-range revenue; both saves require an explicit resolution", async () => {
  const p = edit(await parse([[route, zenia, 100], [other, rafal, 200, next]], 300), { additions: [addition] });
  const narrow = edit(p, { dateTo: day });
  assert.deepEqual([narrow.netto, ...invoiceDriverGroups(narrow).map(g => g.net)], [100, 100, 0]);
  assert.equal(narrow.dodatkiReczne.length, 1);
  for (const write of writes) {
    assert.throws(() => write(empty(), narrow, "one"), /datę poza zakresem/);
    assert.deepEqual(amounts(write(empty(), edit(narrow, { additions: [] }), "one")), [100, 123, 100, 0]);
    assert.deepEqual(amounts(write(empty(), p, "one")), [310, 381.3, 100, 210]);
  }
});

test("legacy suffixless corrections require a unique source row or an explicit decision for each candidate", async () => {
  const bare = route.slice(0, -2);
  const unique = await parse([[route, zenia, 100], [other, rafal, 10]], 110);
  const ambiguous = await parse([[route, zenia, 100], [order, rafal, 20], [other, rafal, 10]], 130);
  const legacy = { transportOrderId: bare, includeInSettlement: false, manuallyOverridden: true };
  const resolved = edit(unique, { overrides: [legacy] });
  const unresolved = edit(ambiguous, { overrides: [legacy] });
  const explicit = edit(ambiguous, { overrides: [legacy, { ...legacy, transportOrderId: route, includeInSettlement: true },
    { ...legacy, transportOrderId: order }] });
  assert.deepEqual(resolved.recordOverrides.map(o => o.transportOrderId), [route]);
  assert.deepEqual(unresolved.reviewRows.map(r => r.orderNumber), [route, order]);
  for (const write of writes) {
    assert.deepEqual(amounts(write(empty(), resolved, "x")), [10, 12.3, 0, 10]);
    assert.throws(() => write(empty(), unresolved, "x"), /popraw lub wyklucz/);
    assert.deepEqual(amounts(write(empty(), explicit, "x")), [110, 135.3, 100, 10]);
  }
});

test("F4: replacing unnumbered or differently numbered documents never transplants edits", async () => {
  const old = edit(await parse([[route, zenia, 100]], 100, null), { additions: [{ ...addition, date: day }], comment: "old" });
  const replacement = await parse([[other, rafal, 50]], 50, null);
  for (const number of [null, "5800000002"]) {
    const saved = saveInvoicePreview(old, "old.pdf", number);
    const fresh = restoreInvoiceEdits(replacement, saved, replacement.invoiceNumber);
    assert.equal(fresh, replacement);
    for (const write of writes) assert.deepEqual(amounts(write(write(empty(), old, "one"), fresh, "one")), [50, 61.5, 0, 50]);
  }
  const numbered = await parse([[route, zenia, 100]], 100);
  const preserved = restoreInvoiceEdits(numbered, saveInvoicePreview(old, "old.pdf", numbered.invoiceNumber), numbered.invoiceNumber);
  assert.deepEqual([preserved.netto, preserved.komentarz], [110, "old"]);
  assert.equal(restoreInvoiceEdits(numbered, saveInvoicePreview(old, "old.pdf", "5800000002"), numbered.invoiceNumber), numbered);
});

test("F5/F6: original VAT and per-document rounding survive viewing and unrelated saves; only premiums belong to Zenia", async () => {
  const original = empty();
  original.miesiace[12].faktury = [0.23, 0].map((vatRate, i) => ({ id: "old" + i, label: "Old", kwota: 1000,
    amountMode: "netto", vatRate, premiowanaKwotaNetto: 100 }));
  const snapshot = structuredClone(original);
  const normalized = normalizeMonthInvoices(original.miesiace[12].faktury, 12);
  assert.deepEqual([sumInvoiceNet(normalized), sumInvoiceGross(normalized)], [2200, 2453]);
  assert.deepEqual(amounts(original), [2200, 2453, 200, 0]);
  assert.deepEqual(original, snapshot);
  const tiny = original.miesiace[12].faktury.map(f => ({ ...f, vatRate: 0.23, premiowanaKwotaNetto: 0.02 }));
  assert.equal(sumInvoiceGross(normalizeMonthInvoices(tiny, 12)), 2460.04);
  const state = structuredClone(original);
  state.miesiace[12].faktury = normalized.map(f => f.rodzaj === "premiowana" ? { ...f, kwota: 1000 } : f);
  const p = await parse([[other, rafal, 50]], 50);
  for (const write of writes) {
    const after = write(state, p, "pdf");
    assert.deepEqual(amounts(after), [3250, 3744.5, 1200, 50]);
    assert.deepEqual(amounts(write(after, p, "pdf")), amounts(after));
  }
});
