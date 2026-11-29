/* eslint-disable @typescript-eslint/no-require-imports -- Application modules use the shared TS test hook. */
require("./helpers/register-ts.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");
const { recalculateWorkspaceFuelChains } = require("../src/lib/recalculate-fuel-chain.ts");
const { prepareWorkspaceSave } = require("../src/lib/workspace-save.ts");

function fixture() {
  const m = domyslneDaneMiesiaca(10);
  m.zamkniety = { locked: true, lockedBy: "Admin", saldo5050: { ile: 615 } };
  m.tankowanie = [{ id: "booked", data: "2026-10-01", koszt: 123, litry: 20 }];
  return { miesiace: { 10: m, 11: domyslneDaneMiesiaca(11) } };
}

test("PUT nie usuwa zamkniętego miesiąca ani nie zmienia faktur, kosztów, wypłat i snapshotu, także podczas odblokowania", () => {
  const data = fixture();
  for (const change of [
    m => { m.faktury[0].kwota = 900; }, m => { m.leasing = 0; }, m => { m.dni.someDay = { kolka: 10 }; },
    m => { m.inneKoszty.push({ koszt: 100 }); }, m => { m.wyplata = { status: "wypłacone" }; },
    m => { m.tankowanie = []; }, m => { m.tankowanie[0].status = "pending"; },
    m => { m.zamkniety.saldo5050.ile = 0; }, m => { delete m.zamkniety; },
    m => { m.zamkniety = { locked: false }; m.faktury[0].kwota = 5; },
  ]) {
    const proposed = structuredClone(data);
    change(proposed.miesiace[10]);
    assert.throws(() => prepareWorkspaceSave(data, proposed), /zamknięty/);
  }
  assert.throws(() => prepareWorkspaceSave(data, { miesiace: {} }), /zamknięty/);
});

test("spóźnione pending nie zmienia kosztu; zapis nie pozwala promować, przenieść ani podmienić istniejącego wpisu", () => {
  const data = fixture(), next = structuredClone(data);
  const late = { id: "late", data: "2026-10-17", koszt: 999, status: "pending", includeInReports: true };
  next.miesiace[10].tankowanie.push(late);
  const saved = prepareWorkspaceSave(data, next);
  assert.deepEqual(saved.miesiace[10].tankowanie, [...data.miesiace[10].tankowanie, late]);
  assert.deepEqual(obliczWynikMiesiaca(10, saved.miesiace[10]), obliczWynikMiesiaca(10, data.miesiace[10]));
  for (const status of ["approved", undefined]) {
    const proposed = structuredClone(saved);
    proposed.miesiace[10].tankowanie[1].status = status;
    assert.throws(() => prepareWorkspaceSave(saved, proposed), /zamknięty/);
    assert.throws(() => prepareWorkspaceSave(data, proposed), /zamknięty/);
  }
  const moved = structuredClone(saved);
  moved.miesiace[11].tankowanie.push(moved.miesiace[10].tankowanie.pop());
  assert.throws(() => prepareWorkspaceSave(saved, moved), /zamknięty/);
  const collision = structuredClone(saved);
  collision.miesiace[11].tankowanie.push({ ...late, status: "approved" });
  assert.throws(() => prepareWorkspaceSave(saved, collision), /Identyfikator tankowania/);
});

test("zapis innego miesiąca i przeliczenie pól paliwa zachowują oryginalny zamknięty zapis", () => {
  const data = fixture();
  const next = JSON.parse(JSON.stringify(recalculateWorkspaceFuelChains(data).data));
  next.miesiace[11].leasing = 500;
  const saved = prepareWorkspaceSave(data, next);
  assert.deepEqual(saved.miesiace[10], data.miesiace[10]);
  assert.equal(saved.miesiace[11].leasing, 500);
});

test("oddzielny zapis odblokowania działa, dopiero następny może zmienić rozliczenie", () => {
  const data = fixture(), next = structuredClone(data);
  next.miesiace[10].zamkniety = { locked: false, lockedBy: "Admin" };
  const unlocked = prepareWorkspaceSave(data, next);
  next.miesiace[10].faktury[0].kwota = 123;
  assert.equal(prepareWorkspaceSave(unlocked, next).miesiace[10].faktury[0].kwota, 123);
});
