/* eslint-disable @typescript-eslint/no-require-imports -- offline Node unit fixtures */
require("./helpers/register-ts.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { preserveWorkspaceDriverFields: preserve, WorkspaceDriverFieldError: Invalid } = require("../src/lib/workspace-driver-fields.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");

const Z = "00000000-0000-4000-8000-000000000001", R = "00000000-0000-4000-8000-000000000002";
const at = "2026-11-02T12:30:00.000Z";
const lookup = async key => ({ zenia: Z, rafal: R })[key] ?? null;
const save = (old, next, verify = lookup) => preserve(old, next, "Administrator", verify);
const fuel = { id: "f", data: "2026-11-02", koszt: 123, createdBy: R, driverId: "rafal", dodaneBy: "Ten sam podpis", createdAt: at, status: "pending" };
const report = { id: "z", profileId: Z, dayVersion: "version-1", dzien: "2026-11-02", utworzono: at,
  status: "zgloszony", uwaga: "sprawdź", kolkaSystem: 3, kolkaProponowane: 4 };
const adminNote = { id: "n", tresc: "Wiadomość", autor: "Administrator", miesiac: 11, dataUtworzenia: at };
const tagged = { ...adminNote, kanal: "kierowca", driverId: "rafal", driverProfileId: R };
function fixture() {
  return structuredClone({ miesiace: {
    11: { ...domyslneDaneMiesiaca(11), tankowanie: [fuel], zgloszenia: [report], rafal: { days: [], zgloszenia: [{ ...report, id: "r", profileId: R }] } },
    12: domyslneDaneMiesiaca(12) },
    notatki: [{ ...tagged, readByDriverId: R, readByDriverAt: at, reminderSentAt: at }, { ...adminNote, id: "old", kanal: "kierowca" }],
    vehicles: [{ id: "v", name: "Auto", tankCapacityLiters: 90, driverId: "rafal" }] });
}
test("legacy omissions retain server-owned collections, individual fields and pending state without mutating inputs", async () => {
  const old = fixture(), next = fixture();
  delete next.notatki; delete next.vehicles; delete next.miesiace[11].rafal; delete next.miesiace[11].zgloszenia;
  next.miesiace[11].tankowanie = [{ id: "f", data: fuel.data, koszt: 100 }];
  const before = structuredClone(next);
  const out = await save(old, next);
  assert.deepEqual(out.miesiace[11].tankowanie, [{ ...fuel, koszt: 100 }]);
  assert.deepEqual(out.notatki, old.notatki);
  assert.deepEqual(out.vehicles, old.vehicles);
  assert.deepEqual(out.miesiace[11].zgloszenia, [report]);
  assert.deepEqual(out.miesiace[11].rafal, old.miesiace[11].rafal);
  delete next.miesiace[11].tankowanie;
  assert.deepEqual((await save(old,next)).miesiace[11].tankowanie, [fuel]);
  assert.deepEqual(old, fixture());
  next.miesiace[11].tankowanie = before.miesiace[11].tankowanie;
  assert.deepEqual(next, before);
});
test("admin move/approve, archive/reject, entry deletion and ordinary admin fuel insertion remain possible", async () => {
  for (const [status,includeInReports] of [["approved",true],["approved",false],["rejected",false]]) {
    const old = fixture(), next = fixture();
    next.miesiace[11].tankowanie = [];
    next.miesiace[12].tankowanie = [{ id: fuel.id, data: fuel.data, koszt: fuel.koszt, status, includeInReports, accountingMonth: 12 }];
    const out = await save(old,next);
    assert.deepEqual(out.miesiace[11].tankowanie, []);
    assert.deepEqual(out.miesiace[12].tankowanie, [{ ...fuel, status, includeInReports, accountingMonth: 12 }]);
  }
  const old = fixture(), next = fixture();
  next.notatki = []; next.miesiace[11].tankowanie = [{ id: "manual", koszt: 0, data: "", driverId: "zenia", status: "approved" }];
  const out = await save(old,next);
  assert.deepEqual(out.notatki, []); assert.deepEqual(out.miesiace[11].tankowanie, next.miesiace[11].tankowanie);
});
test("reject missing, duplicate and contradictory fuel ownership; legitimate historical vehicle pin is verified", async () => {
  for (const change of [
    n => { n.miesiace[11].tankowanie[0].id = ""; },
    n => { n.miesiace[12].tankowanie.push({ ...fuel }); },
    n => { n.miesiace[11].tankowanie[0].driverId = "zenia"; },
    n => { n.miesiace[11].tankowanie[0].createdBy = Z; },
    n => { n.miesiace[11].tankowanie[0].id = "new-with-driver-signature"; },
    n => { delete n.miesiace[11]; },
  ]) {
    const old = fixture(), next = fixture(); change(next);
    await assert.rejects(save(old,next), Invalid);
  }
  const old = fixture(); delete old.miesiace[11].tankowanie[0].driverId;
  const next = structuredClone(old);
  next.vehicles[0].driverId = "zenia";
  next.miesiace[11].tankowanie[0].driverId = "rafal";
  const out = await save(old,next);
  assert.equal(out.miesiace[11].tankowanie[0].driverId, "rafal"); assert.equal(out.vehicles[0].driverId,"zenia");
  await assert.rejects(save(old,next,async () => null), Invalid);
  delete next.vehicles[0].driverId;
  assert.equal((await save(old,next)).vehicles[0].driverId, "rafal");
  old.miesiace[12].tankowanie.push({ ...fuel, driverId: "zenia" });
  await assert.rejects(save(old,next), Invalid);
});
test("existing note edits retain the stored recipient, author, timestamps and read/reminder evidence; mixtures are rejected", async () => {
  const old = fixture(), next = fixture();
  next.notatki = [{ id: "n", tresc: "Edycja", readByDriverId: Z, readByDriverAt: "other", odKierowcy: true, reminderSentAt: null }];
  assert.deepEqual((await save(old,next)).notatki, [{ ...old.notatki[0], tresc: "Edycja" }]);
  for (const patch of [{ driverProfileId: Z }, { driverId: "zenia" }, { kanal: "admin" }]) {
    next.notatki = [{ ...tagged, ...patch }]; await assert.rejects(save(old,next), Invalid);
  }
  next.notatki = [{ ...old.notatki[1], driverId: "zenia", driverProfileId: Z }];
  await assert.rejects(save(old,next), Invalid);
  next.notatki = [tagged, tagged]; await assert.rejects(save(old,next), Invalid);
});
test("new admin notes verify both address fields, cannot claim a read or driver origin, and keep internal notes internal", async () => {
  const old = fixture(), next = fixture(), calls = [];
  const a = { ...tagged, id: "a", autor: "from client" };
  next.notatki = [a, { ...a, id: "b" }, { ...adminNote, id: "c" }, { ...a, id:"d", driverId:"zenia", driverProfileId:Z }];
  const out = await save(old,next,async k => { calls.push(k); return lookup(k); });
  assert.deepEqual(calls, ["rafal","zenia"]);
  assert.deepEqual(out.notatki.map(n => [n.kanal,n.driverProfileId,n.autor]), [
    ["kierowca",R,"Administrator"],["kierowca",R,"Administrator"],["admin",undefined,"Administrator"],["kierowca",Z,"Administrator"] ]);
  for (const patch of [{ driverProfileId: Z }, { driverProfileId: undefined }, { driverId: undefined },
    { kanal: "admin" }, { odKierowcy: true }, { readByDriverAt: at }, { readByDriverId: R }, { reminderSentAt: at }]) {
    next.notatki = [{ ...a,...patch }]; await assert.rejects(save(old,next), Invalid);
  }
  next.notatki = [a]; await assert.rejects(save(old,next,async () => null), Invalid);
});
test("reports allow real decisions only; identity, day version and evidence come from their original month", async () => {
  for (const status of ["przyjety","odrzucony"]) {
    const old = fixture(), next = fixture();
    next.miesiace[11].zgloszenia = [{ id: "z", status, kolkaProponowane: 50, uwaga: "other", rozwiazano: "not-server-time" }];
    const result = (await save(old,next)).miesiace[11].zgloszenia[0];
    assert.ok(Number.isFinite(Date.parse(result.rozwiazano)));
    assert.deepEqual(result, { ...report, status, rozwiazano: result.rozwiazano });
  }
  const old = fixture(), next = fixture();
  next.miesiace[11].zgloszenia = [{ id: "z", dayVersion: "different" }];
  next.miesiace[11].rafal = { days: [], zgloszenia: [report] }; next.miesiace[12].rafal = { days: [], zgloszenia: [report] };
  const out = await save(old,next);
  assert.deepEqual(out.miesiace[11].zgloszenia, [report]);
  assert.deepEqual(out.miesiace[11].rafal, old.miesiace[11].rafal); assert.equal(out.miesiace[12].rafal, undefined);
  next.miesiace[11].zgloszenia = []; assert.deepEqual((await save(old,next)).miesiace[11].zgloszenia, [report]);
  for (const patch of [{ profileId: R },{ dzien: "2026-11-03" },{ dayVersion:"wrong",status:"przyjety" },
    { status:"zaakceptowany" },{ id:"new-report" }]) {
    next.miesiace[11].zgloszenia = [{ ...report,...patch }]; await assert.rejects(save(old,next), Invalid);
  }
  next.miesiace[11].zgloszenia = []; next.miesiace[12].zgloszenia = [report]; await assert.rejects(save(old,next), Invalid);
});
