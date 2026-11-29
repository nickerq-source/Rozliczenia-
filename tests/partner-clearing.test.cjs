/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { recordPartnerClearing } = require("../src/lib/partner-clearing.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiRoku } = require("../src/lib/tax.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");
const { podsumujSaldo, openClearings, zbierzPozycje } = require("../src/lib/rozliczenie-5050.ts");
function month(m, paidBy, koszt) {
  return { ...domyslneDaneMiesiaca(m), inneKoszty: [{ id: String(m), data: "2026-06-01", nazwa: "Serwis", koszt, paidBy }] };
}
const before = { miesiace: { 6: month(6, "Artur", 100.01), 7: month(7, "Damian", 60.01) } };
const record = (data, expected = [[6, 5001], [7, -3000]]) => recordPartnerClearing(data, new Map(expected), "batch", "2026-11-29T12:00:00Z", "Potwierdzenie");
function total(d, months = [6, 7]) {
  return podsumujSaldo(zbierzPozycje(d.miesiace, getUstawienia(d), months), months.flatMap(m => openClearings(d.miesiace[m])));
}
test("one confirmation clears both directions per month and in report, without altering expenses, tax or locks", () => {
  const after = record(before);
  for (const scope of [[6], [7], [6,7]]) assert.equal(total(after, scope).net, 0);
  assert.deepEqual(podatkiRoku(after), podatkiRoku(before));
  for (const m of [6,7]) { assert.deepEqual(after.miesiace[m].inneKoszty, before.miesiace[m].inneKoszty); assert.equal(after.miesiace[m].zamkniety, before.miesiace[m].zamkniety); }
  const changed = structuredClone(after);
  changed.miesiace[6].inneKoszty[0].koszt += 20;
  assert.equal(total(changed).net, 10);
  changed.miesiace[6].zamkniety = { locked: true };
  assert.equal(total(changed).net, 0);
  changed.miesiace[6].inneKoszty = [];
  changed.miesiace[6].zamkniety.locked = false;
  assert.equal(total(changed).net, -50.01);
  assert.throws(() => record(after)); assert.throws(() => record(before, [[6, 5000]]));
});
test("normal saves neither erase nor forge private confirmations", () => {
  const after = record(before);
  assert.deepEqual(prepareWorkspaceSave(after, structuredClone(before)).miesiace[6].partnerClearings, after.miesiace[6].partnerClearings);
  assert.equal(prepareWorkspaceSave(before, after).miesiace[6].partnerClearings, undefined);
});
