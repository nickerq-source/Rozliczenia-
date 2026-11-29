/* eslint-disable @typescript-eslint/no-require-imports -- offline integration fixtures */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { preserveWorkspaceDriverFields } = require("../src/lib/workspace-driver-fields.ts");
const { prepareWorkspaceSave, checkDecisionTransitions } = require("../src/lib/workspace-save.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { decide } = require("../src/lib/driver-approval.ts");

async function save(old, next) {
  const input = await preserveWorkspaceDriverFields(old, next, "Admin", async () => null);
  checkDecisionTransitions(old, input);
  return prepareWorkspaceSave(old, input);
}
const fixture = () => ({ ownerTransfers: { 11: [{ id: "recorded" }] }, miesiace: {
  10: { ...domyslneDaneMiesiaca(10), zamkniety: { locked: true } },
  11: { ...domyslneDaneMiesiaca(11), tankowanie: [{ id: "f", data: "2026-11-02", status: "pending", createdBy: "owner", koszt: 100 }],
    zgloszenia: [{ id: "r", dzien: "2026-11-02", status: "zgloszony", profileId: "owner" }] }
} });
test("combined save keeps the closed ledger, driver identity and recorded transfers", async () => {
  const old = fixture(), next = structuredClone(old);
  delete next.ownerTransfers;
  delete next.miesiace[11].tankowanie[0].createdBy;
  const saved = await save(old,next);
  assert.deepEqual(saved.miesiace[10],old.miesiace[10]);
  assert.deepEqual(saved.ownerTransfers,old.ownerTransfers);
  assert.equal(saved.miesiace[11].tankowanie[0].createdBy,"owner");
});
test("ordinary save cannot stand in for a fuel/day decision or rewrite a locked invoice", async () => {
  const old=fixture();
  for (const change of [
    d=>{d.miesiace[11].tankowanie[0].status="approved";},
    d=>{d.miesiace[11].zgloszenia[0].status="odrzucony";},
    d=>{d.miesiace[10].faktury[0].kwota=999;},
  ]) {const next=structuredClone(old);change(next);await assert.rejects(save(old,next));}
  const approved=decide(old,{kind:"fuelDecision",month:11,target:11,id:"f",decision:"approve"},"2026-11-03T12:00:00Z");
  assert.equal(approved.audit.after.status,"approved");
  assert.deepEqual(approved.data.miesiace[10],old.miesiace[10]);
});
