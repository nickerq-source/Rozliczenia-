/* eslint-disable @typescript-eslint/no-require-imports -- Run the real finance modules on synthetic data. */
const test = require("node:test");
const assert = require("node:assert/strict");
const comparisons = require("../scripts/audit-financial-math.cjs");
const { allocateShares, podsumujSaldo } = require("../src/lib/rozliczenie-5050.ts");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiMiesiaca } = require("../src/lib/tax.ts");
const { obliczLogistyka } = require("../src/lib/logistyk.ts");
const { DEFAULT_FUEL_VEHICLE, recalculateFuelChain } = require("../src/lib/recalculate-fuel-chain.ts");

for (const c of comparisons) test(c.test, () => assert.equal(Math.round(c.actual * 100), Math.round(c.expected * 100)));

test("podział zachowuje każdy grosz i uzgadnia przelew ze stronami", () => {
  for (const paidBy of ["Artur", "Damian"]) for (const grosze of [1, 2, 3, 9999, 10001]) {
    const saldo = podsumujSaldo([{ paidBy, brutto: grosze / 100, includeInSplit: true }]);
    assert.equal(Math.round((saldo.udzialArtura + saldo.udzialDamiana) * 100), grosze);
    assert.equal(Math.round((saldo.arturPaid - saldo.net) * 100), Math.round(saldo.udzialArtura * 100));
    assert.equal(Math.round((saldo.damianPaid + saldo.net) * 100), Math.round(saldo.udzialDamiana * 100));
  }
});

test("rozbicie 50/50 dla kilku nieparzystych pozycji daje saldo listy", () => {
  const rows = [100.01, 50.01, 20.05].map((brutto, i) => ({ id: String(i), data: "2026-11-02", paidBy: i ? "Damian" : "Artur", brutto, includeInSplit: true }));
  const shares = allocateShares(rows);
  const saldo = podsumujSaldo(rows);
  for (const [key, total] of [["artur", saldo.udzialArtura], ["damian", saldo.udzialDamiana]]) {
    assert.equal([...shares.values()].reduce((n, value) => n + Math.round(value[key] * 100), 0), Math.round(total * 100));
  }
});

test("brak danych o kierowcy nie zastępuje całej faktury zleceniem Żeni", () => {
  const m = domyslneDaneMiesiaca(11);
  const pdf = { ileZlecen: 1, zleceniaNetto: 100, netto: 100, brutto: 123 };
  m.faktury = [{ id: "old", kwota: 0, pdfImport: pdf }];
  const run = () => obliczLogistyka({ miesiace: { 11: m } }, 11).zleceniaZeniNetto;
  assert.equal(run(), 0);
  pdf.filters = { driverName: "YEVHENII PITIANIN" };
  assert.equal(run(), 100);
  pdf.filters.driverNames = ["YEVHENII PITIANIN", "RAFAL GUSTAB"];
  assert.equal(run(), 0);
});

test("bonus graniczny: blokada tylko od dni wolnych w rozliczanym miesiącu", () => {
  const prev = domyslneDaneMiesiaca(10), now = domyslneDaneMiesiaca(11);
  const data = { miesiace: { 10: prev, 11: now } };
  const u = getUstawienia(data);
  prev.dni = { "2026-10-31": { kolka: 1 }, "2026-10-28": { dayType: "wolne" }, "2026-10-29": { dayType: "wolne" } };
  now.dni["2026-11-01"] = { kolka: 1 };
  for (const [saturday, blocked, expected] of [[1, false, 350], [0, false, 100], [2, true, 100]]) {
    prev.dni["2026-10-31"].kolka = saturday;
    if (blocked) for (const d of ["2026-11-04", "2026-11-05"]) now.dni[d] = { dayType: "wolne" };
    const result = obliczWynikMiesiaca(11, now, u, data.miesiace);
    assert.equal(result.wynagrodzeniePracownika, expected);
    assert.equal(result.zysk, podatkiMiesiaca(data, 11).zyskPrzedPodatkami);
  }
});

test("niepewna dolewka nie zaniża spalania; znana data zachowuje pełne kwoty z VAT", () => {
  const f = (id, data, odometerKm, litry, isFullTank) => ({ id, data, odometerKm, litry, koszt: litry * 5,
    amountMode: "netto", vatRate: "0.23", isFullTank });
  const a = f("a", "2026-07-01", 10000, 40, true);
  const b = f("b", "2026-07-02", undefined, 20, false);
  const c = f("c", "2026-07-03", 10500, 40, true);
  const run = () => recalculateFuelChain([c,b,a], { vehicles: [DEFAULT_FUEL_VEHICLE] });
  assert.equal(run().segments[0].grossAmount, 369);
  assert.equal(run().segments[0].netAmount, 300);
  b.data = c.data;
  assert.equal(run().segments.length, 0);
  assert.equal(run().entries.find(e => e.id === c.id).needsReview, true);
});
