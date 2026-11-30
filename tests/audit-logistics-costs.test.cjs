/* eslint-disable @typescript-eslint/no-require-imports -- Run the application modules on synthetic data. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca, formatZl } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiMiesiaca } = require("../src/lib/tax.ts");
const { driverOperatingCosts } = require("../src/lib/driver-costs.ts");
const { saveInvoicePreview } = require("../src/lib/invoice-import.ts");
const { settleInvoiceRows } = require("../src/lib/invoice-settlement.ts");
const { logisticsCurrentMonth, logisticsStatement, obliczLogistyka } = require("../src/lib/logistyk.ts");
const { podsumujSaldo, tekstRozliczeniaMiesiaca, udzialDrugiej, zbierzPozycjeMiesiaca } = require("../src/lib/rozliczenie-5050.ts");

const zenia = "YEVHENII PITIANIN", rafal = "RAFAL GUSTAB";
const round = n => Math.round(n * 100) / 100;

test("December switches the plate by driver, keeps Artur out of sales and deduplicates manual orders", () => {
  const { sharedInvoiceDrivers } = require("../src/lib/driver-identity.ts");
  const { previewDriverEntries } = require("../src/lib/admin-preview.ts");
  const { invoiceDriverGroups, savedInvoicePreview } = require("../src/lib/invoice-import.ts");
  const month = domyslneDaneMiesiaca(12);
  const rows = [
    ["PITIANIN YEVHENII", "1/I", 100.43, "Odbiór"],
    ["Gustab Rafał", "2/I", 200.22, "Dostawa"],
    ["Szady Artur", "3/I", 200.22, "Odbiór dokumentów"],
    ["RAFAL GUSTAB", "4/D", 400.10, "Artur Szady"],
    ["Rafał Gustab", "5/I", 50.01, "Mandat"],
  ].map(([driverName, orderNumber, cost, notes]) => ({ driverName, orderNumber, cost, notes,
    orderKind: orderNumber.at(-1), date: "2026-12-02", vehicleType: "4/10", km: 20 }));
  const imported = settleInvoiceRows(rows, { ...sharedInvoiceDrivers(), vehicleType: "4/10", dateFrom: "2026-12-01", dateTo: "2026-12-31" });
  const pdf = saveInvoicePreview(imported, "grudzien.pdf", "example");
  month.faktury = [{ id: "pdf", kwota: pdf.brutto, pdfImport: pdf }];
  month.zleceniaLog = [{ id: "manual", data: "2026-12-02", plate: "KK2063A", kierowca: "Artur", wartoscNetto: 200.22 }];
  const r = obliczLogistyka({ miesiace: { 12: month } }, 12);
  const car = who => r.perAuto.find(c => c.kierowca === who);
  assert.equal(r.perAuto.length, 4);
  assert.deepEqual([car("Rafał Gustab").plate, car("Rafał Gustab").zleceniaNetto, car("Rafał Gustab").liczbaZlecen], ["KK2063A", 200.22, 1]);
  assert.deepEqual([car("Artur").plate, car("Artur").zleceniaNetto, car("Artur").liczbaZlecen], ["KK186EL", 200.22, 1]);
  assert.equal(r.pominieteDuplikatyReczne[0].plate, "KK186EL");
  assert.equal(month.zleceniaLog[0].plate, "KK2063A");
  assert.deepEqual(r.wykluczoneDodatkiAutomatyczne.map(x => x.wartoscNetto), [50.01]);
  assert.deepEqual([r.zleceniaNettoRazem, pdf.netto, pdf.brutto], [500.87, 750.76, 923.43]);
  assert.deepEqual(invoiceDriverGroups(savedInvoicePreview(pdf)).map(g => g.net), [100.43, 650.33]);
  assert.deepEqual(["zenia", "rafal"].map(d => previewDriverEntries(month, d).assignedNet), [100.43, 650.33]);
  const november = obliczLogistyka({ miesiace: {} }, 11);
  assert.deepEqual(november.perAuto.map(c => c.plate), ["KK8108N", "KK2063A", "KK9848Y", ""]);
  assert.equal(november.perAuto.at(-1).kierowca, "Rafał Gustab");
  assert.equal(november.perAuto.at(-1).bonus, 0);
  month.logistykUstawienia = { liczBonusZaAuta: false };
  assert.equal(obliczLogistyka({ miesiace: { 12: month } }, 12).autaBonus, 0);
});
function mixedInvoice(driverNames, period) {
  const row = (driverName, orderNumber, orderKind, cost, notes) => ({
    driverName, orderNumber, orderKind, cost, notes, date: `2026-${period}-02`, vehicleType: "4/10", km: 10,
  });
  const rows = [row(zenia, "1/I", "I", 1000, "Transport"), row(rafal, "2/I", "I", 1000, "Transport"),
    row(zenia, "3/D", "D", 500, "Trasa"), row(zenia, "4/I", "I", 200, "Dodatek")];
  const result = settleInvoiceRows(rows, { driverName: driverNames[0], driverNames, vehicleType: "4/10",
    dateFrom: `2026-${period}-01`, dateTo: `2026-${period}-30` });
  return { id: "pdf", kwota: 0, pdfImport: saveInvoicePreview(result, "test.pdf", "test") };
}
function setup(driverNames, period = 11) {
  const month = domyslneDaneMiesiaca(period);
  month.faktury = [mixedInvoice(driverNames, period), { id: "other", kwota: 24000 }];
  return { month, data: { miesiace: { [period]: month } } };
}

test("October retains the historical profit share and the old roster", () => {
  for (const [names, booked] of [[[rafal], 0], [[rafal, zenia], 1000], [[zenia], 1000]]) {
    const { month, data } = setup(names, 10);
    const before = structuredClone(month);
    const cash = podatkiMiesiaca(data, 10).cashflowPoPodatkach;
    const r = obliczLogistyka(data, 10);
    assert.deepEqual([r.zleceniaZeniNetto, r.zleceniaZeniOdjeteOdPodstawy, r.prowizja12], [booked, booked, booked * .12]);
    assert.equal(r.prowizja5, round((cash - booked) * .05));
    assert.deepEqual(month, before);
  }
});

test("November: saved mixed invoice counts Rafał's orders once but pays no profit share or fourth car", () => {
  const { month, data } = setup([zenia, rafal]);
  month.logistykUstawienia = { liczProwizjeNaCzysto: true, prowizjaNaCzystoProcent: 5 };
  month.zleceniaLog = [
    { id: "copy", kierowca: "Rafał Gustab", plate: "KK2063A", data: "2026-11-02", wartoscNetto: 1000 },
    { id: "manual", kierowca: "Rafał Gustab", plate: "", data: "2026-11-04", wartoscNetto: 80 },
    { id: "art", kierowca: "Artur", plate: "KK2063A", data: "2026-11-02", wartoscNetto: 100 },
  ];
  const before = structuredClone(data);
  const r = obliczLogistyka(data, 11);
  assert.ok(podatkiMiesiaca(data, 11).cashflowPoPodatkach > 0);
  const car = name => r.perAuto.find(c => c.kierowca === name);
  assert.deepEqual([car("Rafał Gustab").liczbaZlecen, car("Rafał Gustab").zleceniaNetto, car("Artur").zleceniaNetto], [2, 1080, 100]);
  assert.deepEqual([r.prowizja5, r.podstawa5, r.prowizja12, r.autaBonus, r.razem], [0, 0, 261.60, 600, 861.60]);
  const publicMonth = logisticsStatement(data, 11).miesiace.find(m => m.miesiac === 11);
  assert.equal(publicMonth.razem, r.razem);
  assert.ok(!("prowizja5" in publicMonth));
  assert.deepEqual(data, before);
});

test("empty booked rows are authoritative; legacy imports with only source rows obey sale filters", () => {
  for (const [names, expected] of [[[rafal], 0], [[zenia], 1000]]) {
    const { month, data } = setup(names);
    const pdf = month.faktury[0].pdfImport;
    pdf.pozycjeUwzglednione = [];
    assert.equal(obliczLogistyka(data, 11).zleceniaZeniNetto, 0);
    delete pdf.pozycjeUwzglednione;
    assert.equal(obliczLogistyka(data, 11).zleceniaZeniNetto, expected);
  }
});

test("0% from orders has exactly the same financial effect as disabling order commission", () => {
  const { month, data } = setup([zenia, rafal], 10);
  const amounts = settings => {
    month.logistykUstawienia = settings;
    const r = obliczLogistyka(data, 10);
    return [r.prowizja12, r.zleceniaZeniOdjeteOdPodstawy, r.podstawa5, r.prowizja5, r.razem];
  };
  const zero = amounts({ prowizjaZlecenProcent: 0 });
  assert.deepEqual(zero, amounts({ liczProwizjeZlecen: false }));
  assert.deepEqual(zero.slice(0, 2), [0, 0]);
  assert.equal(zero[2], podatkiMiesiaca(data, 10).cashflowPoPodatkach);
});

test("role payload omits profit fields, including per-car commission, for disabled and zero rates", () => {
  const { month, data } = setup([zenia]);
  for (const settings of [{ liczProwizjeNaCzysto: false }, { prowizjaNaCzystoProcent: 0 }]) {
    month.logistykUstawienia = settings;
    const rows = JSON.parse(JSON.stringify(logisticsStatement(data, 11))).miesiace;
    const hidden = rows.find(r => r.miesiac === 11);
    for (const key of ["naCzysto", "podstawa5", "prowizja5", "zleceniaZeniOdjeteOdPodstawy"]) assert.ok(!(key in hidden));
    assert.ok(hidden.perAuto.every(car => !("prowizja5" in car)));
    assert.equal(hidden.razem, hidden.prowizja12 + hidden.autaBonus);
    assert.ok("naCzysto" in rows.find(r => r.miesiac === 10));
  }
});

test("November, December tab and year forecast have distinct totals up to the Warsaw month boundary", () => {
  const run = date => logisticsStatement({ miesiace: {} }, logisticsCurrentMonth(new Date(date)));
  const nov = run("2026-11-30T22:59:59Z");
  assert.equal(nov.razemOkres, 2400);
  assert.equal(nov.prognozaRoczna, 3200);
  assert.deepEqual(nov.miesiace.map(r => r.nalezneNarastajaco), [600, 1200, 1800, 2400, 2400]);
  const dec = nov.miesiace.at(-1);
  assert.deepEqual([dec.miesiac, dec.prognoza, dec.autaBonus], [12, true, 800]);
  const arrived = run("2026-11-30T23:00:00Z");
  assert.equal(arrived.razemOkres, 3200);
  assert.equal(arrived.miesiace.at(-1).prognoza, false);
});

function costs(m, vehicles) {
  const settings = getUstawienia({ miesiace: { 11: m } });
  const company = obliczWynikMiesiaca(11, m, settings);
  const rows = ["zenia", "rafal"].map(d => driverOperatingCosts(m, company, d, settings, vehicles));
  assert.equal(round(rows[0].total + rows[1].total), company.kosztyOperacyjne);
  for (const [key, total] of [["leasing", company.leasing], ["fuel", company.paliwo], ["other", company.inne]]) {
    assert.equal(round(rows[0][key] + rows[1][key]), total);
  }
  return rows;
}
test("company and profiles: 2,300 legacy + 1,230 Rafał reconcile to 9,320.28; no lease from payroll alone", () => {
  const m = domyslneDaneMiesiaca(11);
  assert.deepEqual(costs(m).map(r => [r.leasing, r.total]), [[0, 0], [0, 5790.28]]);
  m.inneKoszty = [{ id: "r", kategoria: "leasing", koszt: 1000, amountMode: "netto", driverId: "rafal" }];
  assert.deepEqual(costs(m).map(r => [r.leasing, r.total]), [[2300, 2300], [1230, 7020.28]]);
  m.inneKoszty.push({ id: "z", kategoria: "leasing", koszt: 850 });
  assert.deepEqual(costs(m).map(r => r.leasing), [850, 1230]);
});

test("activity only on Rafał's vehicle enables the company legacy lease; pending fuel does not", () => {
  const m = domyslneDaneMiesiaca(11);
  const vehicles = [{ id: "r", driverId: "rafal" }];
  m.tankowanie = [{ vehicleId: "r", koszt: 250.41, status: "pending" }];
  assert.deepEqual(costs(m, vehicles).map(r => r.leasing), [0, 0]);
  m.tankowanie[0].status = "approved";
  m.inneKoszty = [{ driverId: "rafal", koszt: 57.13 }];
  assert.deepEqual(costs(m, vehicles).map(r => [r.leasing, r.fuel, r.other]), [[2300, 0, 0], [0, 250.41, 57.13]]);
});

test("50/50: closed text uses the saved transfer, not a new debt or recomputed amount; reopening restores live balance", () => {
  const m = domyslneDaneMiesiaca(11);
  const settings = getUstawienia({ miesiace: { 11: m } });
  m.inneKoszty = [{ id: "a", koszt: 1000, paidBy: "Artur" }];
  const rows = () => zbierzPozycjeMiesiaca(m, settings, 11);
  const message = () => tekstRozliczeniaMiesiaca(m.zamkniety, podsumujSaldo(rows()), formatZl);
  assert.match(message(), /Damian oddaje Arturowi: 500,00/);
  m.zamkniety = { locked: true, saldo5050: { kto: "damian_arturowi", ile: 500 } };
  m.inneKoszty[0].koszt = 1300;
  assert.match(message(), /Damian oddał Arturowi 500,00/);
  assert.doesNotMatch(udzialDrugiej(rows()[0]).tekst, /oddać|oddaje/);
  m.zamkniety.locked = false;
  assert.match(message(), /Damian oddaje Arturowi: 650,00/);
  m.zamkniety = { locked: true };
  assert.match(message(), /Brak przelewu/);
});
