/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {companyPurchaseList} = require("../src/lib/company-purchase-list.ts");
const {applyPurchaseChange} = require("../src/lib/company-purchase-entry.ts");
const {domyslneDaneMiesiaca, obliczWynikMiesiaca} = require("../src/lib/business-logic.ts");
const {getUstawienia} = require("../src/lib/tax.ts");
const {previewFixture} = require("./fixtures/admin-preview.ts");
const settings = getUstawienia(previewFixture);
const label = m => "Leasing 2026-"+String(m).padStart(2,"0");
const numbered = m => label(m)+" · "+(m-3)+". rata · TEST/2026";
const doc = (m, name, extra={}) => ({id:"doc-"+m, nazwa:name, koszt:2615.8, kategoria:"leasing", data:"",
  driverId:"zenia", amountMode:"brutto", documentStatus:"faktura", hasInvoice:true, ...extra});
const anchor = {8:{...domyslneDaneMiesiaca(8), inneKoszty:[doc(8,numbered(8))]}};
test("Jedna rata 3–9 na liście; potwierdzony dokument wygrywa, odczyt nic nie zapisuje",()=>{
  for (let m=6;m<=12;m++) {
    const data={...domyslneDaneMiesiaca(m),leasing:2300,inneKoszty:m<=8?[doc(m,m===8?numbered(m):label(m))]:[]};
    if(m===11) data.inneKoszty.push(doc(m,"Wpłata początkowa auta",{id:"invest",companyExpense:true,koszt:40000}));
    const original=structuredClone(data), all={...anchor,[m]:data};
    const booked=obliczWynikMiesiaca(m,data,settings,all).leasingLegacy;
    const rows=companyPurchaseList(m,data,all,settings,booked);
    assert.equal(rows[0].name,numbered(m)); assert.equal(rows.length,m===11?2:1);
    assert.equal(rows[0].kind,m<=8?"document":"monthly");
    if(m===11) assert.equal(rows[1].name,"Wpłata początkowa auta");
    if(m>8) {
      assert.equal(rows[0].gross.vatDoOdliczenia,0);
      assert.equal(rows[0].gross.brutto,booked); assert.equal(rows[0].gross.kosztPit,booked);
    }
    assert.deepEqual(data,original);
  }
});
test("Obca umowa, druga rata, opis własny i brak harmonogramu nie dostają cudzego numeru",()=>{
  const base={...domyslneDaneMiesiaca(9),leasing:2300,inneKoszty:[]};
  const rows=(entries,months=anchor)=>companyPurchaseList(9,{...base,inneKoszty:entries},months,settings,0);
  assert.equal(rows([], {})[0].name,label(9));
  for (const extra of [{driverId:"rafal"},{companyExpense:true},{leasingMonth:"2026-10"},{spendingPurpose:"investment"},{koszt:-100}])
    assert.equal(rows([doc(9,label(9),extra)]).find(r=>r.entry)?.name,label(9));
  assert.equal(rows([doc(9,"Rata po korekcie")])[0].name,"Rata po korekcie");
  assert.equal(rows([doc(9,label(9)),doc(9,"Druga umowa",{id:"other"})]).some(r=>r.name===numbered(9)),false);
  assert.equal(rows([],{...anchor,7:{inneKoszty:[doc(7,label(7)+" · 9. rata · INNA")]}})[0].name,label(9));
});
test("Usunięcie dokumentu zastępującego dawną ratę nie przywraca ukrytych 2300 zł",()=>{
  const original=doc(7,label(7)), base={...domyslneDaneMiesiaca(7),leasing:2300,inneKoszty:[original]};
  const next=applyPurchaseChange(base,7,{kind:"remove",original});
  assert.equal(next.leasing,0); assert.deepEqual(companyPurchaseList(7,next,anchor,settings,0),[]);
  assert.equal(base.leasing,2300);
});
