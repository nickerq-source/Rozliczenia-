"use client";

import { useState } from "react";
import type { WpisInnegoKosztu as Purchase, UstawieniaPodatkowe, KosztPayer, KategoriaKosztu, DocumentStatus, VatRate, MiesiącId } from "@/lib/types";
import { domyslnyVatKategorii, purchaseDocumentInfo, rozbijWpis } from "@/lib/purchase-amounts";
import { KATEGORIE } from "@/lib/tax";
import { expensePurpose } from "@/lib/investments";
import { kategoryzujLokalnie, dobierzVatLokalnie } from "@/lib/categorize";
import { formatZl } from "@/lib/business-logic";
import { fileToZalacznik } from "@/lib/purchase-attachments";
import { POLSKIE_MIESIACE } from "@/lib/dates";
import { parsePurchaseAmount, purchaseDateError, type PurchaseChange } from "@/lib/company-purchase-entry";
import { ZalacznikPreview } from "../ZalacznikPreview";
import { IconCheck, IconPaperclip, IconTrash } from "../ui/icons";

export type PurchaseDraft = { initial: Purchase; original?: Purchase; replaceLegacy?: number; originalLegacyDate?: string; file?: File; warning?: string };
const input = "mt-1 block min-h-11 w-full min-w-0 rounded-md border border-line bg-input px-3 text-base text-ink";
const label = "block min-w-0 text-xs font-medium text-dim";
const action = "min-h-11 rounded-md border border-line px-3 text-sm font-semibold";
const rates: [VatRate, string][] = [["0.23","23%"],["0.08","8%"],["0.05","5%"],["0","0%"],["zw","Zwolnione"],["np","Nie podlega"]];

export function CompanyPurchaseEditor({ draft, settings, month, otherLeaseMonths, save, close, locked }: {
  draft: PurchaseDraft; settings: UstawieniaPodatkowe; month: MiesiącId; locked: boolean; otherLeaseMonths: (string | undefined)[];
  save: (change: PurchaseChange) => Promise<void>; close: () => void;
}) {
  const [entry, setEntry] = useState(draft.initial);
  const [raw, setRaw] = useState(entry.koszt ? String(entry.koszt).replace(".", ",") : "");
  const [files, setFiles] = useState<File[]>(draft.file ? [draft.file] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const patch = (p: Partial<Purchase>) => setEntry(old => ({ ...old, ...p }));
  const amount = parsePurchaseAmount(raw);
  const doc = purchaseDocumentInfo(entry, settings);
  const mode = entry.amountMode ?? settings.defaultCostAmountMode;
  const category = entry.kategoria ?? "inne";
  const defs = domyslnyVatKategorii(category, settings);
  const rate = entry.vatRate ?? defs.vatRate;
  const percent = (entry.vatDeductible ?? defs.vatDeductible) ? (entry.vatDeductionPercent ?? defs.vatDeductionPercent) : 0;
  const totals = rozbijWpis({ ...entry, koszt: amount ?? 0 }, settings);
  const editing = !!draft.original || draft.replaceLegacy !== undefined;
  const readonly = locked;
  const prefix = "2026-" + String(month).padStart(2, "0");
  const dirty = JSON.stringify(entry) !== JSON.stringify(draft.initial) || (amount ?? 0) !== draft.initial.koszt || files.length > 0;
  function cancel() {
    if (!busy && (!dirty || window.confirm("Porzucić niezapisane zmiany kosztu?"))) close();
  }
  async function submit() {
    if (busy || readonly) return;
    if (!entry.nazwa.trim()) { setError("Podaj nazwę pozycji."); return; }
    if (amount === null || amount === 0) { setError("Podaj niezerową kwotę z dokładnością do grosza."); return; }
    if (draft.replaceLegacy !== undefined && amount < 0) { setError("Kwota miesięcznej raty musi być dodatnia."); return; }
    const invalidDate = purchaseDateError(entry, month, draft.original);
    if (invalidDate) { setError(invalidDate); return; }
    setBusy(true); setError("");
    try {
      let attachments = [...(entry.zalaczniki ?? [])];
      for (const file of files) {
        const uploaded = await fileToZalacznik(file, "dokument");
        attachments = [...attachments, uploaded];
        patch({ zalaczniki: attachments });
        setFiles(old => old.filter(f => f !== file));
      }
      await save({ kind: "save", original: draft.original, replaceLegacy: draft.replaceLegacy, originalLegacyDate: draft.originalLegacyDate,
        entry: { ...entry, koszt: amount, ...(attachments.length || entry.zalaczniki ? {zalaczniki: attachments} : {}) } });
      close();
    } catch (e) { setError(e instanceof Error ? e.message : "Nie zapisano kosztu. Spróbuj ponownie."); }
    finally { setBusy(false); }
  }
  async function suggest() {
    if (busy || !entry.nazwa.trim()) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/categorize-cost", {method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({name:entry.nazwa, amount:amount ?? 0, date:entry.data})});
      if (!response.ok) throw new Error();
      const p = await response.json();
      if (p.source === "fallback" || !KATEGORIE.some(c => c.id === p.category) || !rates.some(([r]) => r === p.vat_rate)) throw new Error();
      if (draft.replaceLegacy !== undefined && p.category !== "leasing") throw new Error();
      patch({ kategoria:p.category, vatRate:p.vat_rate, kategoriaZrodlo:p.source === "ai" ? "ai":"rule",
        vatZrodlo:p.source === "ai" ? "ai":"rule", kategoriaPotwierdzona:false });
    } catch { setError("Brak sugestii. Sprawdź kategorię i VAT na dokumencie."); } finally {setBusy(false);}
  }
  return <form aria-label="Formularz kosztu firmy" onSubmit={e=>{ e.preventDefault(); void submit(); }} className="space-y-3">
    <h3 className="font-bold">{category === "leasing" ? (editing ? "Rata leasingu" : "Nowa rata leasingu") : editing ? (readonly ? "Szczegóły zakupu" : "Edycja kosztu") : "Nowy koszt firmy"}</h3>
    <p className="text-sm text-dim">Rozliczenie: <strong>{POLSKIE_MIESIACE[month]} 2026.</strong>{" "}
      {category === "leasing" ? "Data płatności może być z innego miesiąca." : "Data zakupu to data z dokumentu, nie dzień wpisywania zmian."}</p>
    {category === "leasing" && <p className="text-xs text-dim">{doc.included ? `Odliczenie VAT: ${percent}%.` : "Ten wpis nie jest rozliczany podatkowo."} Ubezpieczenie zwolnione z VAT wpisz osobno.</p>}
    {draft.warning && <p className="text-sm text-amber-brand">{draft.warning}</p>}
    <fieldset disabled={busy || readonly} className="min-w-0 space-y-3">
      <label className={label}>Nazwa zakupu<input className={input} value={entry.nazwa} onChange={e=>patch({nazwa:e.target.value})}
        onBlur={()=>{ if (!draft.original && !entry.kategoriaZrodlo && !entry.vatZrodlo) {
          const k = kategoryzujLokalnie(entry.nazwa);
          if (k) patch({kategoria:k, kategoriaZrodlo:"rule", vatRate:dobierzVatLokalnie(entry.nazwa,k).vatRate, vatZrodlo:"rule"});
        } }} placeholder="np. Tuleje do auta" required /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>Kwota {mode}<input className={input} inputMode="decimal" value={raw} onChange={e=>setRaw(e.target.value)} placeholder="0,00" required /></label>
        <label className={label}>{category === "leasing" ? "Data płatności" : "Data zakupu"}<input className={input} type="date" value={entry.data} onChange={e=>patch({data:e.target.value})} required={category !== "leasing" && (!draft.original || !!draft.original.data || draft.original.kategoria === "leasing")} /></label>
        <label className={label}>Stawka VAT<select aria-label="Stawka VAT" className={input} value={rate} onChange={e=>patch({vatRate:e.target.value as VatRate, vatZrodlo:"manual"})}>
          {rates.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
        <label className={label}>Dokument<select aria-label="Dokument" className={input} value={doc.status} onChange={e=>patch({documentStatus:e.target.value as DocumentStatus,hasInvoice:e.target.value!=="brak"})}>
          <option value="faktura">Faktura</option><option value="paragon">Paragon</option><option value="brak">Brak dokumentu</option></select></label>
      </div>
      <details className="border-y border-line"><summary className="cursor-pointer py-3 text-sm font-semibold text-amber-brand">Płatnik, odliczenia i szczegóły</summary>
        <div className="grid gap-3 pb-3 sm:grid-cols-2">
          <label className={label}>Kto zapłacił?<select aria-label="Kto zapłacił?" className={input} value={entry.paidBy ?? "Firma"} onChange={e=>patch({paidBy:e.target.value as KosztPayer})}>
            {["Firma","Artur","Damian"].map(v=><option key={v}>{v}</option>)}</select></label>
          <label className={label}>Rodzaj wydatku<select aria-label="Rodzaj wydatku" className={input} value={expensePurpose(entry)} onChange={e=>patch({spendingPurpose:e.target.value as Purchase["spendingPurpose"]})}>
            <option value="operating">Bieżący</option><option value="investment">Inwestycja</option></select></label>
          {(entry.paidBy === "Artur" || entry.paidBy === "Damian") && <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={entry.includeInSplit ?? true} onChange={e=>patch({includeInSplit:e.target.checked})}/>Rozlicz między wspólnikami 50/50</label>
            <label className={label}>Notatka do 50/50<input className={input} value={entry.splitNote ?? ""} onChange={e=>patch({splitNote:e.target.value})}/></label>
          </>}
          <label className={label}>Kwota wpisana jako<select aria-label="Kwota wpisana jako" className={input} value={mode} onChange={e=>patch({amountMode:e.target.value as "netto"|"brutto"})}><option value="brutto">Brutto</option><option value="netto">Netto</option></select></label>
          <label className={label}>Odliczenie VAT<select aria-label="Odliczenie VAT" className={input} disabled={!doc.included} value={percent} onChange={e=>patch({vatDeductionPercent:Number(e.target.value),vatDeductible:Number(e.target.value)>0,vatZrodlo:"manual"})}>
            {[...new Set([0,50,100,percent])].map(v=><option key={v} value={v}>{v}%</option>)}</select></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={doc.status==="brak"} checked={doc.included} onChange={e=>patch({hasInvoice:e.target.checked,documentStatus:doc.status})}/>Rozlicz podatkowo</label>
          <label className={label}>Kategoria<select aria-label="Kategoria" className={input} value={category} disabled={draft.replaceLegacy !== undefined} onChange={e=>{
            const k=e.target.value as KategoriaKosztu; patch({kategoria:k,kategoriaZrodlo:"manual",...(entry.vatZrodlo==="manual"?{}:domyslnyVatKategorii(k,settings))});
          }}>{KATEGORIE.map(k=><option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
          <button type="button" className={action} disabled={!entry.nazwa.trim()} onClick={()=>void suggest()}>Zaproponuj kategorię i VAT</button>
          {(entry.kategoriaPotwierdzona===false || (entry.kategoriaZrodlo==="ai" && !entry.kategoriaPotwierdzona)) && <button type="button" className={action} onClick={()=>patch({kategoriaPotwierdzona:true})}>Potwierdź sugestię</button>}
          {category==="leasing" && <label className={label}>Okres leasingu<input type="month" className={input} value={entry.leasingMonth ?? prefix} onChange={e=>patch({leasingMonth:e.target.value})}/></label>}
          {category==="leasing" && otherLeaseMonths.includes(entry.leasingMonth ?? prefix) && <p className="text-xs text-amber-brand">Jest już wpis leasingowy za ten okres. Sprawdź, czy to osobna opłata.</p>}
          {([["Numer faktury","invoiceNumber"],["Sprzedawca","supplierName"],["NIP","supplierNip"],["Uwagi","opis"]] as const).map(([text,key])=><label key={key} className={label}>{text}<input className={input} value={entry[key] ?? ""} onChange={e=>patch({[key]:e.target.value})}/></label>)}
          <div className="sm:col-span-2">
            {(entry.zalaczniki ?? []).map(z=><div key={z.id} className="flex items-center gap-2"><ZalacznikPreview zalaczniki={[z]} label={z.nazwa} compact/><button type="button" title="Usuń załącznik" aria-label={"Usuń załącznik "+z.nazwa} onClick={()=>{if(window.confirm("Odłączyć ten dokument od wpisu po zapisaniu zmian?")) patch({zalaczniki:entry.zalaczniki?.filter(a=>a.id!==z.id)});}}><IconTrash size={16}/></button></div>)}
            {files.map((f,i)=><div key={i} className="flex items-center gap-2 text-xs"><span>{f.name}</span><button type="button" aria-label={"Usuń plik "+f.name} onClick={()=>setFiles(old=>old.filter(x=>x!==f))}><IconTrash size={16}/></button></div>)}
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-amber-brand"><IconPaperclip size={16}/>Dodaj dokument<input type="file" accept="image/*,.heic,.heif" className="sr-only" onChange={e=>{const f=e.target.files?.[0]; if(f)setFiles(old=>[...old,f]); e.target.value="";}}/></label>
          </div>
        </div>
      </details>
    </fieldset>
    <dl aria-label="Rozliczenie zakupu" className="divide-y divide-line border-b border-line text-sm">
      {([["Wydatek brutto",totals.brutto],["VAT do odliczenia",totals.vatDoOdliczenia],["Koszt do podatku dochodowego",totals.kosztPit]] as const).map(([k,v])=><div key={k} className="flex justify-between gap-3 py-2"><dt>{k}</dt><dd className="shrink-0 font-bold tabular-nums">{amount===null?"–":formatZl(v)}</dd></div>)}
    </dl>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <div className="flex items-center gap-2">
      {!readonly && <button type="submit" disabled={busy} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md bg-amber-brand px-3 font-bold text-amber-ink"><IconCheck size={17}/>{busy?"Przetwarzanie…":editing ? "Zapisz zmiany" : "Zapisz"}</button>}
      <button className={action} type="button" disabled={busy} onClick={cancel}>{readonly?"Zamknij":"Anuluj"}</button>
    </div>
  </form>;
}
