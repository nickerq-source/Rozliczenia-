/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner loads the real calculation modules. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { podatkiMiesiaca, getUstawienia } = require("../src/lib/tax.ts");
const { companyTaxLiabilities } = require("../src/lib/company-settlement.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");
const { isNewlyOverdue } = require("../src/lib/invoice-payment-status.ts");
const { checkClosedPeriodImpact } = require("../src/lib/closed-periods.ts");
const { mergeConfirmedMonthLocks } = require("../src/lib/confirmed-month-locks.ts");
function workspace() {
  const m = { ...domyslneDaneMiesiaca(7), leasing: 0, dni: {},
    faktury: [{ id: "f", label: "Test", amountMode: "brutto", vatRate: 0.23, kwota: 12300 }],
    tankowanie: [{ id: "t", data: "2026-07-01", koszt: 1230, litry: 100, status: "approved", amountMode: "brutto", vatRate: "0.23" }] };
  return { miesiace: { 7: m }, ustawienia: { fuelVatDeductionPercent: 100 } };
}
const due = (ws, m) => companyTaxLiabilities(podatkiMiesiaca(ws, m));
function close(original) {
  const req = structuredClone(original);
  req.miesiace[7].zamkniety = { locked: true, rozliczenie: { version: 1, tax: { pitMiesiac: 999 }, settings: {} } };
  return prepareWorkspaceSave(original, req);
}
test("a new close freezes authoritative tax and settings; future edits and transfers never reprice it", () => {
  const closed = close(workspace());
  assert.equal(due(closed, 7), 3960);
  const proposed = structuredClone(closed);
  proposed.ustawienia.fuelVatDeductionPercent = 50;
  const saved = prepareWorkspaceSave(closed, proposed);
  assert.equal(due(saved, 7), 3960);
  assert.equal(getUstawienia(saved, 7).fuelVatDeductionPercent, 100);
  assert.equal(getUstawienia(saved, 8).fuelVatDeductionPercent, 50);
  const unlock = structuredClone(saved);
  unlock.miesiace[7].zamkniety = { locked: false };
  const opened = prepareWorkspaceSave(saved, unlock, "Admin");
  assert.equal(due(opened, 7), 4050.85);
  assert.equal(opened.miesiace[7].zamkniety.rozliczenie, undefined);
  assert.equal(opened.archivedTaxClosings[0].reopenedBy, "Admin");
  assert.equal(companyTaxLiabilities(opened.archivedTaxClosings[0].closed.rozliczenie.tax), 3960);
  assert.deepEqual(prepareWorkspaceSave(opened, { ...opened, archivedTaxClosings: [] }).archivedTaxClosings, opened.archivedTaxClosings);
  assert.equal(due(saved, 7), 3960);
});
test("unchanged historic locks stay untouched; a change to their computed amounts must be explicit", () => {
  const old = workspace();
  old.miesiace[7].zamkniety = { locked: true };
  const ok = prepareWorkspaceSave(old, structuredClone(old));
  assert.deepEqual(ok.miesiace[7].zamkniety, { locked: true });
  const changed = structuredClone(old);
  changed.ustawienia.fuelVatDeductionPercent = 50;
  assert.throws(() => prepareWorkspaceSave(old, changed), /zamkniętego miesiąca/);
});
test("queued saves cannot erase the snapshot; receiving the confirmation preserves newer drafts", () => {
  const closed = close(workspace());
  const queued = structuredClone(closed);
  delete queued.miesiace[7].zamkniety.rozliczenie;
  queued.notatki = [{ id: "new-draft" }];
  const saved = prepareWorkspaceSave(closed, queued);
  const merged = mergeConfirmedMonthLocks(queued, closed);
  assert.deepEqual(saved.miesiace[7].zamkniety, closed.miesiace[7].zamkniety);
  assert.deepEqual(merged.miesiace[7].zamkniety, saved.miesiace[7].zamkniety);
  assert.deepEqual(merged.notatki, queued.notatki);
  const unlocked = structuredClone(queued);
  unlocked.miesiace[7].zamkniety.locked = false;
  assert.strictEqual(mergeConfirmedMonthLocks(unlocked, closed), unlocked);
  const forged = structuredClone(closed);
  forged.miesiace[7].zamkniety.rozliczenie.tax.pitMiesiac = 0;
  assert.throws(() => prepareWorkspaceSave(closed, forged), /zamknięty/);
});
test("a prior-month change cannot silently alter the opening of an already closed period", () => {
  const closed = close(workspace());
  const req = structuredClone(closed);
  req.miesiace[6] = { ...domyslneDaneMiesiaca(6), leasing: 0, faktury: [{ label: "Zaległa", id: "X", kwota: 2000 }] };
  assert.throws(() => checkClosedPeriodImpact(closed, req), /zamkniętego miesiąca/);
  assert.throws(() => prepareWorkspaceSave(closed, req), /zamkniętego miesiąca/);
});
test("21 days after issue is a deadline, not confirmation of payment", () => {
  const invoice = { status: "wyslana", issueDate: "2026-10-25" };
  assert.equal(isNewlyOverdue(invoice, "2026-11-15"), false);
  assert.equal(isNewlyOverdue(invoice, "2026-11-16"), true);
  for (const status of ["oplacona", "opozniona", "do_wystawienia", undefined]) {
    assert.equal(isNewlyOverdue({ ...invoice, status }, "2026-11-16"), false);
  }
  assert.equal(isNewlyOverdue({ ...invoice, issueDate: "2026-02-30" }, "2026-11-16"), false);
});
