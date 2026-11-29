/* eslint-disable @typescript-eslint/no-require-imports -- Standalone audit of application TS modules. */
require("../tests/helpers/register-ts.cjs");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiMiesiaca, rozbijWpis } = require("../src/lib/tax.ts");
const { settleInvoiceRows } = require("../src/lib/invoice-settlement.ts");
const { FLEET_DRIVERS } = require("../src/lib/driver-identity.ts");
const { obliczLogistyka } = require("../src/lib/logistyk.ts");
const { podsumujSaldo } = require("../src/lib/rozliczenie-5050.ts");
const { recalculateFuelChain, DEFAULT_FUEL_VEHICLE } = require("../src/lib/recalculate-fuel-chain.ts");

const month = (m) => ({ ...domyslneDaneMiesiaca(m), leasing: 0 });
const data = { miesiace: { 7: month(7), 10: month(10), 11: month(11) }, ustawienia: { healthMinEnabled: false } };
const settings = getUstawienia(data);
const results = [];
function check(test, actual, expected) {
  results.push({ test, actual, expected, ok: Math.round(actual * 100) === Math.round(expected * 100) });
}

const july = data.miesiace[7];
july.faktury = [{ id: "sale", label: "Sale", kwota: 1230, amountMode: "brutto" }];
const repair = { id: "repair", data: "2026-07-03", nazwa: "Serwis", kategoria: "serwis", koszt: 1000, amountMode: "netto", vatRate: "0.23" };
july.inneKoszty = [repair];
check("gross cash: summary", obliczWynikMiesiaca(7, july, settings).zysk, 0);
check("gross cash: tax engine", podatkiMiesiaca(data, 7).zyskPrzedPodatkami, 0);
check("gross outlay when deduction disabled", rozbijWpis({ ...repair, hasInvoice: false }, settings).brutto, 1230);

const day = (date) => ({ data: date, dayType: "pracujacy", kolka: 1, szkolenie: 0 });
data.miesiace[10].dni["2026-10-31"] = day("2026-10-31");
const nov = data.miesiace[11];
nov.dni["2026-11-01"] = day("2026-11-01");
check("weekend crossing months: November payout before deductions", obliczWynikMiesiaca(11, nov, settings, data.miesiace).wynagrodzeniePracownika, 350);
const novTax = podatkiMiesiaca(data, 11);
check("Rafal fixed contract: net payout", novTax.rafal.payout, 3605.85);
check("Rafal fixed contract: total cost", novTax.rafal.taxCost, 5790.28);

const filters = { driverName: FLEET_DRIVERS[0], driverNames: [...FLEET_DRIVERS], vehicleType: "4/10", dateFrom: "2026-11-01", dateTo: "2026-11-30" };
const makeRow = (driverName, orderNumber) => ({ driverName, orderNumber, orderKind: "I", route: "Test", notes: "transport", date: "2026-11-02", vehicleType: "4/10", cost: 1000, km: 15 });
const row = makeRow("RAFAL GUSTAB", "100/11/26/I");
const invoice = (rows) => ({ id: "pdf", label: "Fleet", kwota: 0, pdfImport: settleInvoiceRows(rows, filters) });
nov.faktury = [invoice([row])];
check("Rafal-only invoice: orders attributed to Zenia", obliczLogistyka(data, 11).zleceniaZeniNetto, 0);
nov.faktury = [invoice([row, makeRow("YEVHENII PITIANIN", "101/11/26/I")])];
check("mixed invoice: orders attributed to Zenia", obliczLogistyka(data, 11).zleceniaZeniNetto, 1000);

const fuel = (id, date, odometerKm, litry, isFullTank) => ({
  id, data: date, vehicleId: DEFAULT_FUEL_VEHICLE.id, odometerKm, litry, koszt: litry * 6, isFullTank, vatRate: "0.23",
});
const stops = [
  fuel("start", "2026-07-01", 10000, 40, true),
  fuel("partial", "2026-07-02", undefined, 20, false),
  fuel("end", "2026-07-03", 10500, 40, true),
];
const segment = recalculateFuelChain(stops, { vehicles: [DEFAULT_FUEL_VEHICLE] }).segments[0];
// A partial stop strictly between two known full stops has known liters, even without its own odometer.
check("full-to-full: L/100 km with partial fill", segment?.consumptionLPer100Km, 12);
check("full-to-full: gross cost/km with partial fill", segment?.costPerKmGross, 0.72);

const split = podsumujSaldo([{ paidBy: "Artur", includeInSplit: true, zamknietyMiesiac: false, brutto: 100.01 }]);
check("50/50: shares sum to expense", split.udzialArtura + split.udzialDamiana, 100.01);
module.exports = results;
if (require.main === module) {
  console.table(results);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}
