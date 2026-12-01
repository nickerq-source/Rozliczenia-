/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {previewFixture} = require("./fixtures/admin-preview.ts");
const {applyPurchaseChange,parsePurchaseAmount} = require("../src/lib/company-purchase-entry.ts");
const {getUstawienia,podatkiMiesiaca} = require("../src/lib/tax.ts");
const {rozbijWpis} = require("../src/lib/purchase-amounts.ts");
const {purchaseOwner} = require("../src/lib/driver-costs.ts");
const {obliczKosztLeasingu} = require("../src/lib/business-logic.ts");
const entry = {id:"test-expense",nazwa:"Tuleje",data:"2026-11-12",koszt:59,amountMode:"brutto",vatRate:"0.23",documentStatus:"faktura",hasInvoice:true,paidBy:"Firma"};
const month = () => structuredClone(previewFixture.miesiace[11]);
for(const [title,patch,vat,cost] of [
  ["faktura",{},11.03,47.97],["częściowy VAT",{vatDeductionPercent:50},5.52,53.48],
  ["bez odliczenia VAT",{vatDeductible:false},0,59],["bez dokumentu",{documentStatus:"brak"},0,0],
  ["korekta",{koszt:-59},-11.03,-47.97],["prywatny płatnik",{paidBy:"Artur"},11.03,47.97]
]) test("Zakup firmy: "+title+" zgadza się z miesięcznymi podatkami",()=>{
  const workspace=structuredClone(previewFixture), settings=getUstawienia(workspace);
  const old=workspace.miesiace[11],before=podatkiMiesiaca(workspace,11);
  const next=applyPurchaseChange(old,11,{kind:"save",entry:{...entry,...patch,driverId:"rafal"}});
  const saved=next.inneKoszty.at(-1), breakdown=rozbijWpis(saved,settings);
  const after=podatkiMiesiaca({...workspace,miesiace:{...workspace.miesiace,11:next}},11);
  assert.equal(purchaseOwner(saved),"firma");
  assert.equal(breakdown.vatDoOdliczenia,vat); assert.equal(breakdown.kosztPit,cost);
  assert.equal(Math.round((after.kosztyPodatkowe-before.kosztyPodatkowe)*100),Math.round(cost*100));
  assert.equal(Math.round((after.vatNaliczony-before.vatNaliczony)*100),Math.round(vat*100));
  assert.equal(old.inneKoszty.some(x=>x.id===entry.id),false);
});
test("Edycja nie przenosi historycznych wpisów i nie nadpisuje nowszej wersji",()=>{
  const old=month(), original={...entry,driverId:"rafal"};
  old.inneKoszty.push(original);
  const next=applyPurchaseChange(old,11,{kind:"save",original,entry:{...original,companyExpense:true,koszt:30}});
  assert.equal(purchaseOwner(next.inneKoszty.at(-1)),"rafal");
  assert.throws(()=>applyPurchaseChange(next,11,{kind:"remove",original}),/zmieniony/);
  assert.throws(()=>applyPurchaseChange({...old,zamkniety:{locked:true}},11,{kind:"remove",original}),/zamknięty/);
  assert.throws(()=>applyPurchaseChange(old,11,{kind:"save",original,entry:{...original,data:"2026-08-01"}}),/datę/);
  assert.equal(parsePurchaseAmount("59,001"),null);
});
test("Starszy zakup bez daty: korekta kwoty nie wymusza dzisiejszej daty ani nowego wpisu",()=>{
  const original={...entry,data:"",koszt:59}, old={...month(),inneKoszty:[original]};
  const change={kind:"save",original,entry:{...original,koszt:123}};
  const next=applyPurchaseChange(old,8,change);
  assert.equal(next.inneKoszty.length,1); assert.equal(next.inneKoszty[0].id,original.id);
  assert.equal(next.inneKoszty[0].data,""); assert.equal(next.inneKoszty[0].koszt,123);
  assert.throws(()=>applyPurchaseChange({...old,inneKoszty:[]},8,{kind:"save",entry:change.entry}),/datę/);
  const dated={...original,data:"2026-08-25"};
  assert.throws(()=>applyPurchaseChange({...old,inneKoszty:[dated]},8,{...change,original:dated}),/datę/);
});
test("Zwykły zakup firmy nie zastępuje dawnej raty; przepisanie raty nie dubluje wydatku",()=>{
  const old={...month(),leasing:2300,inneKoszty:[]}, lease={...entry,kategoria:"leasing",koszt:2300};
  const addition=applyPurchaseChange(old,11,{kind:"save",entry:lease});
  assert.equal(obliczKosztLeasingu(addition),4600);
  const replacement=applyPurchaseChange(old,11,{kind:"save",entry:lease,replaceLegacy:2300});
  assert.equal(obliczKosztLeasingu(replacement),2300);
  assert.equal(purchaseOwner(replacement.inneKoszty[0]),"zenia");
  assert.equal(old.leasing,2300);
});
test("Zapis brutto dawnej raty zastępuje ją raz i przelicza podatek od tej samej kwoty, bez zmiany historii",()=>{
  const workspace=structuredClone(previewFixture);
  const old=workspace.miesiace[11]={...workspace.miesiace[11],leasing:2300,leasingPaymentDate:"2026-12-05",inneKoszty:[]};
  const before=podatkiMiesiaca(workspace,11);
  const change={kind:"save",replaceLegacy:2300,originalLegacyDate:"2026-12-05",entry:{...entry,kategoria:"leasing",koszt:2615.8,
    leasingMonth:"2026-11",data:"2026-12-05",vatDeductionPercent:100,vatDeductible:true}};
  const next=applyPurchaseChange(old,11,change);
  const after=podatkiMiesiaca({...workspace,miesiace:{...workspace.miesiace,11:next}},11);
  assert.equal(next.leasing,0); assert.equal(next.inneKoszty.length,1); assert.equal(next.leasingPaymentDate,undefined);
  assert.equal(obliczKosztLeasingu(next),2615.8); assert.equal(next.inneKoszty[0].driverId,"zenia");
  assert.equal(Math.round((after.vatNaliczony-before.vatNaliczony)*100),48913);
  assert.equal(Math.round((before.kosztyPodatkowe-after.kosztyPodatkowe)*100),17333);
  assert.equal(Math.round((after.pitMiesiac-before.pitMiesiac)*100),2080);
  assert.throws(()=>applyPurchaseChange(next,11,change),/zmien/);
  const replacedElsewhere={...old,inneKoszty:[{...next.inneKoszty[0],id:"inna-karta"}]};
  assert.throws(()=>applyPurchaseChange(replacedElsewhere,11,change),/zmieniła/);
  assert.throws(()=>applyPurchaseChange({...old,zamkniety:{locked:true}},11,change),/zamknięty/);
  assert.throws(()=>applyPurchaseChange(old,11,{...change,entry:{...change.entry,koszt:-100}}));
  assert.equal(old.leasing,2300); assert.equal(old.inneKoszty.length,0);
});
test("Rata miesięczna: poprawienie daty nie tworzy dokumentu ani nie zmienia podatków",()=>{
  const workspace=structuredClone(previewFixture), old={...workspace.miesiace[11],leasing:2300,inneKoszty:[]};
  const due=month=>podatkiMiesiaca({...workspace,miesiace:{...workspace.miesiace,11:month}},11);
  const edit={kind:"legacy",original:2300,amount:2300,paymentDate:"2026-12-25"};
  const dated=applyPurchaseChange(old,11,edit);
  assert.deepEqual(due(dated),due(old));
  assert.equal(dated.leasingPaymentDate,"2026-12-25");
  assert.throws(()=>applyPurchaseChange(dated,11,edit),/zmieniła/);
  const corrected=applyPurchaseChange(dated,11,{...edit,originalDate:dated.leasingPaymentDate,amount:2615.8});
  assert.equal(corrected.inneKoszty.length,0);
  assert.equal(obliczKosztLeasingu(corrected),2615.8);
  assert.throws(()=>applyPurchaseChange(old,11,{...edit,paymentDate:"2026-02-31"}),/datę/);
  assert.throws(()=>applyPurchaseChange({...old,zamkniety:{locked:true}},11,edit),/zamknięty/);
  const convert={kind:"save",entry:{...entry,kategoria:"leasing",data:corrected.leasingPaymentDate,koszt:2615.8},replaceLegacy:2615.8};
  assert.throws(()=>applyPurchaseChange(corrected,11,convert),/zmieniła/);
  const converted=applyPurchaseChange(corrected,11,{...convert,originalLegacyDate:corrected.leasingPaymentDate});
  assert.equal(converted.leasingPaymentDate,undefined);
  assert.equal(converted.inneKoszty[0].data,"2026-12-25"); assert.equal(obliczKosztLeasingu(converted),2615.8);
});
test("Leasing z dokumentem: grudniowa data nie przenosi sierpniowej raty ani nie zmienia jej właściciela",()=>{
  const original={...entry,kategoria:"leasing",data:"",driverId:"rafal",leasingMonth:"2026-08"};
  const old={...month(),inneKoszty:[original]};
  for (const date of ["","2026-08-25","2026-12-25"]) {
    const next=applyPurchaseChange(old,8,{kind:"save",original,entry:{...original,data:date,koszt:2615.8}});
    assert.deepEqual(next.inneKoszty,[{...original,data:date,koszt:2615.8,companyExpense:undefined}]);
    assert.equal(rozbijWpis(next.inneKoszty[0]).vatDoOdliczenia,489.13);
  }
  assert.throws(()=>applyPurchaseChange(old,8,{kind:"save",original,entry:{...original,data:"2026-02-30"}}),/datę/);
});
test("Zapis serwerowy zachowuje datę raty i odrzuca błędną datę lub zmianę zamkniętego miesiąca",()=>{
  const {prepareWorkspaceSave}=require("../src/lib/workspace-save.ts");
  const current=structuredClone(previewFixture);
  const edited=structuredClone(current);
  edited.miesiace[11].leasingPaymentDate="2026-12-25";
  assert.equal(prepareWorkspaceSave(current,edited,"test").miesiace[11].leasingPaymentDate,"2026-12-25");
  edited.miesiace[11].leasingPaymentDate="2026-02-31";
  assert.throws(()=>prepareWorkspaceSave(current,edited,"test"),/datę/);
  current.miesiace[11].zamkniety={locked:true};
  edited.miesiace[11].zamkniety={locked:true}; edited.miesiace[11].leasingPaymentDate="2026-12-25";
  assert.throws(()=>prepareWorkspaceSave(current,edited,"test"),/zamknięty/);
});
