/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
require("./helpers/register-ts.cjs");
const test=require("node:test");
const assert=require("node:assert/strict");
const {transportPurchaseDocuments}=require("../src/lib/transport-purchase-documents.ts");
const {domyslneDaneMiesiaca,obliczWynikMiesiaca}=require("../src/lib/business-logic.ts");
const {currentPurchases,monthInvestments}=require("../src/lib/investments.ts");
const {getUstawienia}=require("../src/lib/tax.ts");
const {sumMoney}=require("../src/lib/invoice-settlement.ts");

test("Faktury kosztowe to dokumenty, nie wszystkie wydatki ani tylko zakupy z odliczeniem VAT",()=>{
  const cost=(id,koszt,extra={})=>({id,koszt,data:"2026-08-04",nazwa:id,amountMode:"brutto",...extra});
  const m={...domyslneDaneMiesiaca(8),leasing:2300,
    tankowanie:[cost("f",123),cost("p",99,{status:"pending"}),cost("r",50,{status:"rejected"}),
      cost("x",77,{includeInReports:false}),cost("paragon",80,{documentStatus:"paragon"})],
    inneKoszty:[cost("korekta",-12.3,{documentStatus:"faktura"}),cost("bez VAT",49.12,{vatRate:"zw"}),
      cost("bez odliczeń",100,{documentStatus:"faktura",hasInvoice:false}),cost("bez dokumentu",47,{documentStatus:"brak"}),
      cost("wpłata",40000,{spendingPurpose:"investment",companyExpense:true,kategoria:"leasing"}),
      cost("inwestycja na paragon",123,{spendingPurpose:"investment",documentStatus:"paragon"})]};
  const u=getUstawienia({miesiace:{8:m}},8), result=obliczWynikMiesiaca(8,m,u);
  const items=transportPurchaseDocuments(m,u,result.leasingLegacy);
  assert.equal(items.invoices.length,4); assert.equal(items.invoicesGross,259.82);
  assert.equal(items.otherGross,2427); assert.equal(items.investmentInvoicesGross,40000);
  assert.equal(sumMoney([items.otherGross,items.invoicesGross]),currentPurchases(result,monthInvestments(8,m.inneKoszty,u)).total);
});
test("Pusty miesiąc nie pokazuje 2300 zł z planu jako faktury ani kosztu",()=>{
  const m=domyslneDaneMiesiaca(12),u=getUstawienia({miesiace:{12:m}},12);
  assert.deepEqual(transportPurchaseDocuments(m,u,obliczWynikMiesiaca(12,m,u).leasingLegacy),
    {invoices:[],invoicesGross:0,otherGross:0,investmentInvoicesGross:0});
});
