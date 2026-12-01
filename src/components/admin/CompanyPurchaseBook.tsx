"use client";

import { useState } from "react";
import type { DaneMiesiaca, MiesiącId, UstawieniaPodatkowe } from "@/lib/types";
import { formatZl, obliczLeasingLegacy } from "@/lib/business-logic";
import { domyslnyVatKategorii, rozbijWpis } from "@/lib/purchase-amounts";
import { sumMoney } from "@/lib/invoice-settlement";
import { expensePurpose } from "@/lib/investments";
import { toISODate, POLSKIE_MIESIACE } from "@/lib/dates";
import { allocateShares, zbierzPozycjeMiesiaca } from "@/lib/rozliczenie-5050";
import type { PurchaseChange } from "@/lib/company-purchase-entry";
import { companyPurchaseList } from "@/lib/company-purchase-list";
import { logChange } from "@/lib/audit";
import { receiptHasImportantData, type ReceiptScanResult } from "@/lib/receipt-scan-client";
import { kategoryzujLokalnie } from "@/lib/categorize";
import { SkanParagonu } from "../SkanParagonu";
import { Card } from "../ui/Card";
import { IconPlus, IconChevronDown, IconTrash } from "../ui/icons";
import { CompanyPurchaseEditor, type PurchaseDraft } from "./CompanyPurchaseEditor";

export type PurchaseSave = (month: MiesiącId, change: PurchaseChange) => Promise<void>;
export function CompanyPurchaseBook({ month, data, months, bookedMonthly, settings, save, token, userName }: {
  month: MiesiącId; data: DaneMiesiaca; months?: Partial<Record<MiesiącId, DaneMiesiaca>>; bookedMonthly: number;
  settings: UstawieniaPodatkowe; save: PurchaseSave; token: string; userName: string;
}) {
  const [draft,setDraft] = useState<PurchaseDraft | null>(null);
  const [notice,setNotice] = useState("");
  const [problem,setProblem] = useState("");
  const [busy,setBusy] = useState(false);
  const [limit,setLimit] = useState(8);
  const locked = !!data.zamkniety?.locked;
  const period = "2026-" + String(month).padStart(2,"0");
  const rows = companyPurchaseList(month, data, months, settings, bookedMonthly);
  const ledger = zbierzPozycjeMiesiaca(data,settings,month);
  const shares = allocateShares(ledger);
  const byId = new Map(ledger.filter(p=>p.zrodlo !== "tankowanie").map(p=>[p.id,shares.get(p)]));
  const totals = rows.map(r=>r.gross);
  const legacyDue = obliczLeasingLegacy(data);
  function open(d: PurchaseDraft) {
    setProblem(""); setNotice("");
    const row = d.initial;
    if (row.kategoria === "leasing" && (row.amountMode ?? settings.defaultCostAmountMode) === "netto") {
      const { brutto } = rozbijWpis(row, settings);
      setDraft({ ...d, initial: { ...row, amountMode:"brutto", koszt:brutto, netAmount:undefined, vatAmount:undefined } });
    } else setDraft(d);
  }
  function create(lease=false, monthlyName?: string) {
    const convert = monthlyName !== undefined;
    const today = toISODate(new Date());
    open({ initial: { id:crypto.randomUUID(), nazwa:monthlyName ?? (lease ? "Leasing "+period : ""), data:lease ? (convert ? data.leasingPaymentDate ?? "" : "") : (today.startsWith(period)?today:""),
      koszt:convert?legacyDue:0, companyExpense:true, kategoria:"inne", paidBy:convert ? "Firma" : settings.defaultPayer ?? "Firma", documentStatus:"faktura", hasInvoice:true, amountMode:"brutto",
      ...(lease ? {...domyslnyVatKategorii("leasing",settings),kategoria:"leasing",kategoriaZrodlo:"manual",leasingMonth:period} : {}) }, ...(convert ? {replaceLegacy:data.leasing, originalLegacyDate:data.leasingPaymentDate} : {}) });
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
    const edited = change.kind === "save" ? change.original : undefined;
    const message = change.kind==="remove" ? "Usunięto koszt" : edited && edited.kategoria !== "leasing" ? "Zapisano zmiany kosztu" : "Zapisano koszt";
    const dateChange = edited && item && edited.data !== item.data ? ` Data: ${edited.data || "brak"} → ${item.data || "brak"}.` : "";
    const gross = item ? formatZl(rozbijWpis(item,settings).brutto) : "";
    const previousGross = edited ? formatZl(rozbijWpis(edited,settings).brutto) : change.kind === "save" && change.replaceLegacy !== undefined ? formatZl(change.replaceLegacy) : gross;
    logChange({workspaceId:token,userName,entity:"cost",entityId:item?.id,action:change.kind==="remove"?"koszt_usuniety":"koszt_zapisany",
      description:item ? message+": "+item.nazwa+", "+(previousGross === gross ? gross : previousGross+" → "+gross)+dateChange : change.kind==="legacy" ? `Rata leasingu ${period}: ${formatZl(change.original)} → ${formatZl(change.amount)}. Data płatności: ${change.originalDate || "brak"} → ${change.paymentDate || "brak"}.` : message});
    setNotice(change.kind==="legacy"?"Zapisano zmiany raty.":message+".");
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
    {draft ? <CompanyPurchaseEditor key={draft.initial.id} draft={draft} month={month} settings={settings} otherLeaseMonths={data.inneKoszty.filter(r=>r.id!==draft.initial.id && r.kategoria==="leasing").map(r=>r.leasingMonth ?? r.data?.slice(0,7))} save={commit} locked={locked} close={()=>setDraft(null)}/> : <>
      {!locked && <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={()=>create()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-amber-brand px-2 text-sm font-bold text-amber-ink"><IconPlus size={16}/>Dodaj koszt</button>
        <button type="button" disabled={busy} onClick={()=>create(true)} className="min-h-11 rounded-md border border-line px-2 text-sm font-semibold">{legacyDue > 0 || data.inneKoszty.some(r=>r.kategoria==="leasing") ? "Dodaj osobną ratę" : "Dodaj leasing"}</button>
      </div>}
      {!locked && <SkanParagonu typ="inne" ustawienia={settings} disabled={busy} onCompanyScan={reviewScan}/>}
      {notice && <p role="status" className="mt-3 text-sm text-green-300">{notice}</p>}
      {problem && <p role="alert" className="mt-3 text-sm text-red-300">{problem}</p>}
      <h3 className="mt-5 border-b border-line pb-2 text-sm font-bold">Zapisane zakupy i pozycje leasingu ({rows.length})</h3>
      {!rows.length && <p className="py-4 text-sm text-dim">Brak wpisów za ten miesiąc.</p>}
      <ul aria-label="Zakupy i leasing miesiąca" className="divide-y divide-line">{rows.slice(0,limit).map(row=>{
        const entry = row.kind === "document" ? row.entry : undefined;
        const isLease = !entry || entry.kategoria === "leasing";
        const amount = row.kind === "monthly" ? row.amount : row.gross.brutto;
        const action = locked ? "Szczegóły" : isLease ? "Edytuj ratę" : "Edytuj koszt";
        const share = entry && byId.get(entry.id);
        const info = row.kind === "monthly"
          ? row.amount === 0 ? "Rata wyzerowana" : bookedMonthly === 0 ? "Planowana · poza sumą kosztów" : "Leasing · bez rozbicia VAT"
          : expensePurpose(row.entry) === "investment" ? "Inwestycja" : isLease ? "Leasing" : "Zakup";
        function remove() {
          if (entry) {
            if (window.confirm("Usunąć koszt „"+row.name+"” na "+formatZl(amount)+"?")) void outside({kind:"remove",original:entry});
          } else if (window.confirm("Wyzerować tę ratę w rozliczeniu miesiąca?")) {
            void outside({kind:"legacy",original:data.leasing,originalDate:data.leasingPaymentDate,amount:0,paymentDate:data.leasingPaymentDate ?? ""});
          }
        }
        return <li key={entry ? "doc-"+entry.id : "monthly"} className="py-1">
          <div className="flex items-center gap-1">
            <button type="button" disabled={busy || (locked && !entry)} onClick={()=>entry
              ? open({initial:entry.nazwa ? {...entry,nazwa:row.name} : entry,original:entry}) : create(true,row.name)}
              aria-label={action+": "+row.name} className="grid min-h-12 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-2 text-left">
              <span className="min-w-0"><span className="block break-words text-sm font-semibold">{row.name}</span>
                <span className="text-xs text-dim">{row.date?row.date.split("-").reverse().join("."):"Brak daty"} · {info}</span></span>
              <span className="shrink-0 text-sm font-bold tabular-nums">{formatZl(amount)}</span>{!locked ? <span className="text-xs font-bold text-amber-brand">{action}</span> : entry && <IconChevronDown size={14}/>}</button>
            {!locked && (entry || amount > 0) && <button type="button" disabled={busy} title={entry?"Usuń koszt":"Wyzeruj ratę"} aria-label={(entry?"Usuń koszt: ":"Wyzeruj ratę: ")+row.name} className="min-h-11 px-2 text-dim hover:text-red-300" onClick={remove}><IconTrash size={15}/></button>}
          </div>
          {share && entry && (entry.paidBy==="Artur" || entry.paidBy==="Damian") && <p className="pb-1 text-xs text-dim">Udział {entry.paidBy==="Artur"?"Damiana: "+formatZl(share.damian):"Artura: "+formatZl(share.artur)}</p>}
        </li>;
      })}</ul>
      {rows.length>limit && <button type="button" className="min-h-11 text-sm text-amber-brand" onClick={()=>setLimit(n=>n+8)}>Pokaż kolejne wpisy</button>}
      {rows.length>0 && <dl className="border-y border-line py-2 text-sm">
        {([["Wpisane zakupy i leasing brutto","brutto"],["VAT do odliczenia","vatDoOdliczenia"],["Koszt do podatku dochodowego","kosztPit"]] as const).map(([name,key])=><div key={key} className="flex justify-between gap-3 py-1"><dt>{name}</dt><dd className="shrink-0 font-bold tabular-nums">{formatZl(sumMoney(totals.map(t=>t[key])))}</dd></div>)}
      </dl>}
      {data.leasing>0 && legacyDue===0 && <p className="mt-2 text-xs text-dim">Dawną ratę zastępuje wpis leasingowy na liście. Nie doliczamy jej ponownie.</p>}
    </>}
  </Card>;
}
