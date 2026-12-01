"use client";

import { useState } from "react";
import type { DaneMiesiaca, MiesiącId, UstawieniaPodatkowe } from "@/lib/types";
import { formatZl, obliczLeasingLegacy } from "@/lib/business-logic";
import { rozbijWpis } from "@/lib/purchase-amounts";
import { sumMoney } from "@/lib/invoice-settlement";
import { expensePurpose } from "@/lib/investments";
import { toISODate, POLSKIE_MIESIACE } from "@/lib/dates";
import { allocateShares, zbierzPozycjeMiesiaca } from "@/lib/rozliczenie-5050";
import { parsePurchaseAmount, type PurchaseChange } from "@/lib/company-purchase-entry";
import { logChange } from "@/lib/audit";
import { receiptHasImportantData, type ReceiptScanResult } from "@/lib/receipt-scan-client";
import { kategoryzujLokalnie } from "@/lib/categorize";
import { SkanParagonu } from "../SkanParagonu";
import { Card } from "../ui/Card";
import { IconPlus, IconChevronDown, IconTrash } from "../ui/icons";
import { CompanyPurchaseEditor, type PurchaseDraft } from "./CompanyPurchaseEditor";

export type PurchaseSave = (month: MiesiącId, change: PurchaseChange) => Promise<void>;
export function CompanyPurchaseBook({ month, data, settings, save, token, userName }: {
  month: MiesiącId; data: DaneMiesiaca; settings: UstawieniaPodatkowe; save: PurchaseSave; token: string; userName: string;
}) {
  const [draft,setDraft] = useState<PurchaseDraft | null>(null);
  const [notice,setNotice] = useState("");
  const [problem,setProblem] = useState("");
  const [busy,setBusy] = useState(false);
  const [limit,setLimit] = useState(8);
  const [legacy,setLegacy] = useState(String(data.leasing));
  const locked = !!data.zamkniety?.locked;
  const period = "2026-" + String(month).padStart(2,"0");
  const rows = [...data.inneKoszty].sort((a,b)=>(b.data||"").localeCompare(a.data||""));
  const ledger = zbierzPozycjeMiesiaca(data,settings,month);
  const shares = allocateShares(ledger);
  const byId = new Map(ledger.filter(p=>p.zrodlo !== "tankowanie").map(p=>[p.id,shares.get(p)]));
  const totals = rows.map(r=>rozbijWpis(r,settings));
  const legacyDue = obliczLeasingLegacy(data);
  function open(d: PurchaseDraft) { setProblem(""); setNotice(""); setDraft(d); }
  function create(lease=false,convert=false) {
    const today = toISODate(new Date());
    open({ initial: { id:crypto.randomUUID(), nazwa:lease ? "Leasing "+period : "", data:today.startsWith(period)?today:"",
      koszt:convert?legacyDue:0, companyExpense:true, kategoria:"inne", paidBy:settings.defaultPayer ?? "Firma", documentStatus:"faktura", hasInvoice:true, amountMode:"brutto",
      ...(lease ? {kategoria:"leasing",kategoriaZrodlo:"manual",leasingMonth:period} : {}) }, ...(convert ? {replaceLegacy:data.leasing} : {}) });
  }
  function reviewScan(scan: ReceiptScanResult | null, file: File) {
    const name=scan?.nazwa ?? scan?.productLine ?? "";
    open({ initial: { id:crypto.randomUUID(), nazwa:name, data:scan?.data ?? "", koszt:scan?.kwotaBrutto ?? 0,
      kategoria:kategoryzujLokalnie(name) ?? "inne", companyExpense:true, paidBy:settings.defaultPayer ?? "Firma",
      documentStatus:"paragon", hasInvoice:true, amountMode:"brutto", vatRate:scan?.vatRate ?? undefined,
      netAmount:scan?.netAmount ?? undefined, vatAmount:scan?.vatAmount ?? undefined,
      supplierName:scan?.sprzedawca ?? undefined, supplierNip:scan?.nip ?? undefined, invoiceNumber:scan?.documentNumber ?? undefined,
      vatZrodlo:scan?.vatRate ? "ai" : undefined }, file,
      warning:!receiptHasImportantData(scan) ? "Nie odczytano danych. Wpisz je ręcznie." : "Sprawdź dane i rodzaj dokumentu odczytane ze zdjęcia." });
  }
  async function commit(change: PurchaseChange) {
    setProblem(""); setNotice("");
    await save(month, change);
    const item = change.kind==="legacy" ? undefined : change.kind==="remove" ? change.original : change.entry;
    const message = change.kind==="remove" ? "Usunięto koszt" : "Zapisano koszt";
    logChange({workspaceId:token,userName,entity:"cost",entityId:item?.id,action:change.kind==="remove"?"koszt_usuniety":"koszt_zapisany",
      description:item ? message+": "+item.nazwa+", "+formatZl(rozbijWpis(item,settings).brutto) : "Zmieniono kwotę leasingu z pola miesięcznego."});
    setNotice(change.kind==="legacy"?"Zapisano kwotę leasingu.":message+".");
  }
  async function outside(change: PurchaseChange) {
    if(busy || locked) return;
    setBusy(true);
    try { await commit(change); } catch(e) {setProblem(e instanceof Error?e.message:"Nie zapisano zmiany.");}
    finally {setBusy(false);}
  }
  return <Card>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-bold">Zakupy i leasing</h2><span className="text-xs text-dim">{POLSKIE_MIESIACE[month]} 2026</span></div>
    {locked && <p className="mb-3 text-sm text-amber-brand">Miesiąc zamknięty. Wpisy są do podglądu.</p>}
    {draft ? <CompanyPurchaseEditor key={draft.initial.id} draft={draft} month={month} settings={settings} otherLeaseMonths={rows.filter(r=>r.id!==draft.initial.id && r.kategoria==="leasing").map(r=>r.leasingMonth ?? r.data?.slice(0,7))} save={commit} locked={locked} close={()=>setDraft(null)}/> : <>
      {!locked && <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={()=>create()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-amber-brand px-2 text-sm font-bold text-amber-ink"><IconPlus size={16}/>Dodaj koszt</button>
        <button type="button" disabled={busy} onClick={()=>create(true)} className="min-h-11 rounded-md border border-line px-2 text-sm font-semibold">Dodaj leasing</button>
      </div>}
      {!locked && <SkanParagonu typ="inne" ustawienia={settings} disabled={busy} onCompanyScan={reviewScan}/>}
      {notice && <p role="status" className="mt-3 text-sm text-green-300">{notice}</p>}
      {problem && <p role="alert" className="mt-3 text-sm text-red-300">{problem}</p>}
      <h3 className="mt-5 border-b border-line pb-2 text-sm font-bold">Zapisane zakupy i pozycje leasingu ({rows.length})</h3>
      {!rows.length && <p className="py-4 text-sm text-dim">Brak wpisów za ten miesiąc.</p>}
      <ul className="divide-y divide-line">{rows.slice(0,limit).map(r=>{
        const values = rozbijWpis(r,settings), share = byId.get(r.id);
        return <li key={r.id} className="py-1">
          <div className="flex items-center gap-1">
            <button type="button" disabled={busy} onClick={()=>open({initial:r,original:r})} aria-label={"Szczegóły: "+(r.nazwa||"Koszt bez nazwy")} className="grid min-h-12 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-2 text-left">
              <span className="min-w-0"><span className="block break-words text-sm font-semibold">{r.nazwa||"Koszt bez nazwy"}</span>
                <span className="text-xs text-dim">{r.data?r.data.split("-").reverse().join("."):"Brak daty"} · {expensePurpose(r)==="investment"?"Inwestycja":r.kategoria==="leasing"?"Leasing":"Zakup"}</span></span>
              <span className="shrink-0 text-sm font-bold tabular-nums">{formatZl(values.brutto)}</span><IconChevronDown size={14}/></button>
            {!locked && <button type="button" disabled={busy} title="Usuń koszt" aria-label={"Usuń koszt: "+r.nazwa} className="min-h-11 px-2 text-dim hover:text-red-300" onClick={()=>{if(window.confirm("Usunąć koszt „"+r.nazwa+"” na "+formatZl(values.brutto)+"?"))void outside({kind:"remove",original:r});}}><IconTrash size={15}/></button>}
          </div>
          {share && (r.paidBy==="Artur" || r.paidBy==="Damian") && <p className="pb-1 text-xs text-dim">Udział {r.paidBy==="Artur"?"Damiana: "+formatZl(share.damian):"Artura: "+formatZl(share.artur)}</p>}
        </li>;
      })}</ul>
      {rows.length>limit && <button type="button" className="min-h-11 text-sm text-amber-brand" onClick={()=>setLimit(n=>n+8)}>Pokaż kolejne wpisy</button>}
      {rows.length>0 && <dl className="border-y border-line py-2 text-sm">
        {([["Wpisane zakupy i leasing brutto","brutto"],["VAT do odliczenia","vatDoOdliczenia"],["Koszt do podatku dochodowego","kosztPit"]] as const).map(([name,key])=><div key={key} className="flex justify-between gap-3 py-1"><dt>{name}</dt><dd className="shrink-0 font-bold tabular-nums">{formatZl(sumMoney(totals.map(t=>t[key])))}</dd></div>)}
      </dl>}
      {data.leasing>0 && <details className="mt-2 border-b border-line">
        <summary className="cursor-pointer py-3 text-sm text-dim">Leasing z dawnego pola miesięcznego · {formatZl(data.leasing)}</summary>
        {legacyDue !== 0 ? <div className="space-y-2 pb-3">
          <p className="text-xs text-dim">Poza listą dokumentów powyżej. Zamiana na wpis zastępuje tę kwotę, zachowuje przypisanie do Żeni i nie dodaje drugiej raty.</p>
          {!locked && <div className="flex flex-wrap gap-2"><input aria-label="Kwota dawnego leasingu" inputMode="decimal" value={legacy} onChange={e=>setLegacy(e.target.value)} className="min-h-11 w-28 rounded-md border border-line bg-input px-2"/>
            <button type="button" disabled={busy} className="min-h-11 px-2 text-sm" onClick={()=>{const amount=parsePurchaseAmount(legacy); if(amount===null || amount<0) setProblem("Podaj poprawną kwotę leasingu."); else void outside({kind:"legacy",original:data.leasing,amount});}}>Zapisz kwotę</button>
            <button type="button" disabled={busy} className="min-h-11 px-2 text-sm text-amber-brand" onClick={()=>create(true,true)}>Zamień na wpis</button></div>}
        </div> : <p className="pb-3 text-xs text-dim">Zastąpiono wpisem leasingowym. Nie doliczamy ponownie.</p>}
      </details>}
    </>}
  </Card>;
}
