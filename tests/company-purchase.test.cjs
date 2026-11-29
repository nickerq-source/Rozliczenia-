/* eslint-disable @typescript-eslint/no-require-imports -- Node regression fixtures */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { domyslneDaneMiesiaca, obliczWynikMiesiaca } = require("../src/lib/business-logic.ts");
const { getUstawienia, podatkiMiesiaca } = require("../src/lib/tax.ts");
const { companyPurchaseCosts, driverMonth, driverOperatingCosts, updateDriverMonth } = require("../src/lib/driver-costs.ts");
const { podsumujSaldo, zbierzPozycjeMiesiaca } = require("../src/lib/rozliczenie-5050.ts");
const row = { id: "zakup", data: "2026-06-08", nazwa: "Zakup do firmy", koszt: 123, vatRate: "0.23",
  amountMode: "brutto", vatDeductionPercent: 100, hasInvoice: true, paidBy: "Artur", companyExpense: true };
const settings = getUstawienia({ miesiace: {} });
function result(m) { return obliczWynikMiesiaca(6, m, settings, {6:m}); }
test("a general invoice is in company cash costs, deductible VAT and partner split once, not in either driver", () => {
  const original = { ...domyslneDaneMiesiaca(6), leasing: 0, inneKoszty: [] };
  const m = { ...original, inneKoszty: [row] };
  assert.equal(result(m).kosztyOperacyjne - result(original).kosztyOperacyjne, 123);
  const tax = podatkiMiesiaca({miesiace:{6:m}},6);
  assert.equal(tax.vatNaliczony, 23);
  assert.equal(tax.kosztyPodatkowe - podatkiMiesiaca({miesiace:{6:original}},6).kosztyPodatkowe,100);
  assert.equal(companyPurchaseCosts(m,settings).total,123);
  assert.equal(podsumujSaldo(zbierzPozycjeMiesiaca(m, settings, 6)).net, 61.5);
  for (const driver of ["zenia","rafal"]) {
    assert.deepEqual(driverMonth(m,driver).inneKoszty,[]);
    assert.equal(driverOperatingCosts(m,result(m),driver,settings).other,0);
    assert.deepEqual(updateDriverMonth(m,driver,undefined,d => ({...d,inneKoszty:[]})).inneKoszty,[row]);
  }
});
test("legacy, assigned and company purchases add up without suppressing the original lease", () => {
  const m = {...domyslneDaneMiesiaca(6), leasing: 2100, inneKoszty: [
    {...row, id:"historical",companyExpense:undefined}, {...row,id:"assigned",companyExpense:undefined,driverId:"rafal"},
    {...row,id:"company-lease",kategoria:"leasing"}, row
  ]};
  const total = result(m);
  const [z,r] = ["zenia","rafal"].map(d=>driverOperatingCosts(m,total,d,settings));
  assert.deepEqual([z.other,r.other,z.leasing,r.leasing],[123,123,2100,0]);
  assert.equal(z.total+r.total+companyPurchaseCosts(m,settings).total,total.kosztyOperacyjne);
});
