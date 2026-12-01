/* eslint-disable @typescript-eslint/no-require-imports -- Node regression tests. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { applyOwnerTransfer, parseTransferCents, transferBalance, transferDate } = require("../src/lib/owner-transfers.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");
const { companyTaxLiabilities } = require("../src/lib/company-settlement.ts");
const { podatkiMiesiaca } = require("../src/lib/tax.ts");
const at = "2026-11-19T10:00:00Z";
const source = { miesiace: {}, podatkiOplacone: { 11: { oplacono: true } } };
const command = { kind: "ownerTransfer", month: 11, cents: 100000, date: "2026-11-18" };
const apply = (data, change, id = "first") => applyOwnerTransfer(data, change, "Admin", at, id);

test("partial transfers, excess and reversal preserve monthly tax, final cash and legacy flags", () => {
  const tax = podatkiMiesiaca(source, 11);
  const due = companyTaxLiabilities(tax);
  const one = apply(source, command);
  const two = apply(one, { ...command, cents: 1 }, "second");
  assert.deepEqual(transferBalance(3009.27, two.ownerTransfers[11]), { paid: 1000.01, remaining: 2009.26, excess: 0 });
  assert.deepEqual(transferBalance(998, two.ownerTransfers[11]), { paid: 1000.01, remaining: 0, excess: 2.01 });
  assert.deepEqual(transferBalance(due, two.ownerTransfers[10]), { paid: 0, remaining: due, excess: 0 });
  assert.deepEqual(podatkiMiesiaca(two, 11), tax);
  assert.deepEqual(two.podatkiOplacone, source.podatkiOplacone);
  const reverse = { kind: "reverseOwnerTransfer", month: 11, id: "first" };
  const undone = apply(two, reverse);
  assert.equal(undone.ownerTransfers[11][0].reversed.by, "Admin");
  assert.equal(transferBalance(3009.27, undone.ownerTransfers[11]).remaining, 3009.26);
  assert.throws(() => apply(undone, reverse));
  assert.throws(() => apply(two, { ...reverse, month: 10 }));
});

test("only a transfer command may write the journal, including when older clients save", () => {
  const saved = apply(source, command);
  assert.deepEqual(prepareWorkspaceSave(saved, source).ownerTransfers, saved.ownerTransfers);
  assert.equal(prepareWorkspaceSave(source, saved).ownerTransfers, undefined);
});

test("Alior to Nest checkbox records only the outstanding cents; a replay cannot double the payment", () => {
  const tax = podatkiMiesiaca(source, 11);
  const dueCents = Math.round(companyTaxLiabilities(tax) * 100);
  assert.ok(dueCents > 1);
  const part = apply(source, { ...command, cents: 1 }, "partial");
  const tick = { ...command, source: "alior_nest_checkbox", cents: dueCents - 1 };
  assert.throws(() => apply(part, { ...tick, cents: dueCents }), /Kwota do przelania/);
  const paid = apply(part, tick, "tick");
  assert.equal(paid.ownerTransfers[11][1].source, tick.source);
  assert.equal(transferBalance(dueCents / 100, paid.ownerTransfers[11]).remaining, 0);
  assert.throws(() => apply(paid, tick, "again"), /Kwota do przelania/);
  const reversed = apply(paid, { kind: "reverseOwnerTransfer", month: 11, id: "tick" });
  assert.equal(transferBalance(dueCents / 100, reversed.ownerTransfers[11]).paid, 0.01);
  assert.deepEqual(podatkiMiesiaca(reversed, 11), tax);
  assert.deepEqual(reversed.podatkiOplacone, source.podatkiOplacone);
  assert.equal(reversed.ownerTransfers[10], undefined);
});

test("amounts are positive integer cents; dates are valid and not in the future in Warsaw", () => {
  for (const s of ["0", "-1", "1,001", "x", "1e4"]) assert.equal(parseTransferCents(s), null);
  assert.equal(parseTransferCents(" 12,3 "), 1230);
  assert.equal(transferDate(new Date("2026-11-18T23:30:00Z")), "2026-11-19");
  for (const patch of [{ month: 5 }, { cents: 0 }, { cents: 0.5 }, { cents: Infinity }, { date: "2026-02-31" }, { date: "2026-11-20" }]) {
    assert.throws(() => apply(source, { ...command, ...patch }));
  }
});
