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

test("leasing 40 000: źródło pieniędzy zmienia tylko saldo wspólników, nie VAT, dochód ani koszt firmy", () => {
  const m = {...domyslneDaneMiesiaca(11), leasing:2300, faktury:[{id:"sale",kwota:100000,amountMode:"brutto",vatRate:0.23}],inneKoszty:[]};
  const base = podatkiMiesiaca({miesiace:{11:m}},11);
  const lease = {...row, koszt:40000, kategoria:"leasing", data:"2026-11-02", paidBy:"Firma",
    includeInSplit:true, settleWithCompany:true, documentStatus:"faktura"};
  const run = (paidBy, includeInSplit, hasInvoice=true) => {
    const month = {...m, inneKoszty:[{...lease,paidBy,includeInSplit,hasInvoice}]};
    const data = {miesiace:{11:month}};
    const result = obliczWynikMiesiaca(11,month,settings,data.miesiace);
    const saldo = podsumujSaldo(zbierzPozycjeMiesiaca(month,settings,11));
    return { tax:podatkiMiesiaca(data,11), saldo, leasing:result.leasing };
  };
  const company = run("Firma",true);
  const cents = n => Math.round(n*100);
  assert.equal(company.leasing,42300);
  assert.equal(cents(company.tax.vatNaliczony-base.vatNaliczony),747967);
  assert.equal(cents(company.tax.kosztyPodatkowe-base.kosztyPodatkowe),3252033);
  assert.equal(cents(base.dochod-company.tax.dochod),3252033);
  assert.equal(cents(base.zyskPrzedPodatkami-company.tax.zyskPrzedPodatkami),4000000);
  for (const [payer,split,net,shared] of [
    ["Firma",true,0,0], ["Firma",false,0,0], [undefined,true,0,0],
    ["Artur",true,20000,40000], ["Damian",true,-20000,40000], ["Damian",false,0,0]
  ]) {
    const entry = run(payer,split);
    assert.deepEqual(entry.tax,company.tax);
    assert.deepEqual([entry.saldo.net, entry.saldo.kosztyRazem, entry.saldo.udzialArtura, entry.saldo.udzialDamiana],
      [net, shared, shared/2, shared/2]);
    assert.equal(entry.saldo.firmaPaid,!payer || payer === "Firma" ? 40000 : 0);
  }
  const noDocument = run("Firma",true,false);
  assert.equal(noDocument.leasing,42300);
  assert.equal(noDocument.saldo.net,0);
  assert.equal(noDocument.tax.vatNaliczony,base.vatNaliczony);
  assert.equal(noDocument.tax.kosztyPodatkowe,base.kosztyPodatkowe);
});
