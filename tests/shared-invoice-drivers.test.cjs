/* eslint-disable @typescript-eslint/no-require-imports -- Test application modules with a synthetic PDF text layer. */
require("./helpers/register-ts.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseInvoiceTable } = require("../src/lib/invoice-table.ts");
const { sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
const { invoiceDriverGroups, invoiceReviewError, recalculateInvoiceImport } = require("../src/lib/invoice-import.ts");
const { prepareFleetInvoice } = require("../src/lib/fleet-commands.ts");

test("shared import: unknown driver at range boundary requires an explicit decision; source remains intact", () => {
  const item = (col, y, text) => ({ x: col * 100, y, text, height: 5, width: 30 });
  const headers = ["Nr zlecenia", "Trasa", "Imię i nazwisko", "Typ środka", "załadunku", "Odległość", "paletowych",
    "Waga", "Uwagi", "Koszt potwierdzony", "Koszt linia", "Koszt dystrybucja", "Koszt viatol", "Koszt inne",
    "Koszt galaxy", "Status ZT", "Id zaproszenia", "Kod przewoźnika"];
  const rows = [["GUSTAB RAFAŁ", "D", "10,01"], ["PITIANIN YEVHENII", "I", "20,18"], ["ARTUR SZADY", "I", "30,52"],
    ["Inny Kierowca", "D", "40,03"]];
  const items = headers.map((h, i) => item(i, 300, h));
  items.push(item(9, 340, "Koszt potwierdzony - SUM"), item(9, 330, "100,74"));
  rows.forEach(([name, kind, price], i) => {
    const values = [`0000${i}/12/26CLKR2/${kind}`, "Trasa", name, "4/10", `2026-12-0${i + 1}`, "10", "0", "0", "Odbiór", price];
    items.push(...values.map((v, c) => item(c, 270 - i * 30, v)));
  });
  const base = parseInvoiceTable([{ pageNumber: 1, items }], sharedInvoiceDrivers());
  assert.deepEqual([base.netto, base.filters.dateTo, base.reviewRows.length, base.rejectedRows.length], [30.19, "2026-12-04", 1, 1]);
  assert.match(base.reviewRows[0].reason, /Nieznany kierowca/);
  const id = base.reviewRows[0].orderNumber;
  const withOverride = change => recalculateInvoiceImport(base, { dateFrom: base.filters.dateFrom, dateTo: base.filters.dateTo,
    overrides: [{ transportOrderId: id, manuallyOverridden: true, ...change }], manualDateRangeSelected: false, comment: "", additions: [] });
  assert.ok(invoiceReviewError(prepareFleetInvoice(base)));
  assert.ok(invoiceReviewError(withOverride({ includeInSettlement: true, reviewConfirmed: true })));
  assert.equal(invoiceReviewError(withOverride({ includeInSettlement: false, exclusionReason: "Zweryfikowano" })), null);
  const fixed = prepareFleetInvoice(withOverride({ includeInSettlement: true, correction: { driverName: "Rafał Gustab" }, reviewConfirmed: true }));
  assert.equal(invoiceReviewError(fixed), null);
  assert.deepEqual(invoiceDriverGroups(fixed).map(g => g.net), [20.18, 50.04]);
  assert.deepEqual([fixed.netto, fixed.brutto, fixed.includedRows.length], [70.22, 86.37, 3]);
  assert.equal(fixed.sourceRows.at(-1).driverName, "Inny Kierowca");
});
