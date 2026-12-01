"use client";

import { useState } from "react";
import { formatZl } from "@/lib/business-logic";
import { parsePurchaseAmount, type PurchaseChange } from "@/lib/company-purchase-entry";

interface Props {
  amount: number;
  paymentDate?: string;
  period: string;
  locked: boolean;
  onSave: (change: PurchaseChange) => Promise<void>;
  onConvert: () => void;
}

export function MonthlyLeaseRow({ amount, paymentDate, period, locked, onSave, onConvert }: Props) {
  const [draft, setDraft] = useState<{ raw: string; date: string; original: number; originalDate?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error,setError] = useState("");
  const input = "mt-1 block min-h-11 w-full min-w-0 rounded-md border border-line bg-input px-2 text-base";
  async function submit() {
    if (!draft || saving || locked) return;
    const value = parsePurchaseAmount(draft.raw);
    if (value === null || value < 0) { setError("Podaj kwotę raty z dokładnością do grosza."); return; }
    if (value === 0 && draft.original > 0 && !window.confirm("Wyzerować tę ratę w rozliczeniu miesiąca?")) return;
    setSaving(true); setError("");
    try {
      await onSave({ kind:"legacy", original:draft.original, originalDate:draft.originalDate, amount:value, paymentDate:draft.date });
      setDraft(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Nie zapisano raty."); }
    finally { setSaving(false); }
  }
  return <section aria-label="Miesięczna rata leasingu" className="mb-3 border-b border-line pb-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-bold">Rata leasingu · {period}</h3>
      <strong className="tabular-nums">{formatZl(amount)}</strong>
    </div>
    {draft && !locked ? <form aria-label="Edycja miesięcznej raty" className="mt-2" onSubmit={e=>{e.preventDefault(); void submit();}}>
      <fieldset disabled={saving} className="grid min-w-0 grid-cols-2 gap-2">
        <label className="min-w-0 text-xs text-dim">Kwota raty (zł)<input className={input} inputMode="decimal" value={draft.raw} required onChange={e=>setDraft({...draft,raw:e.target.value})}/></label>
        <label className="min-w-0 text-xs text-dim">Data płatności<input className={input} type="date" value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})}/></label>
      </fieldset>
      <p className="mt-2 text-xs text-dim">Data płatności nie zmienia miesiąca rozliczenia.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="submit" disabled={saving} className="min-h-11 rounded-md bg-amber-brand px-3 text-sm font-bold text-amber-ink">{saving?"Zapisywanie…":"Zapisz zmiany"}</button>
        <button type="button" disabled={saving} className="min-h-11 px-3 text-sm" onClick={()=>setDraft(null)}>Anuluj</button>
      </div>
    </form> : <>
      <p className="text-xs text-dim">Data płatności: {paymentDate ? paymentDate.split("-").reverse().join(".") : "nie wpisano"}</p>
      {!locked && <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button type="button" className="min-h-11 text-sm font-bold text-amber-brand" onClick={()=>{setError(""); setDraft({raw:String(amount).replace(".",","),date:paymentDate ?? "",original:amount,originalDate:paymentDate});}}>Edytuj ratę</button>
        <details><summary className="cursor-pointer py-3 text-xs text-dim">Dokument leasingowy</summary>
          <p className="text-xs text-dim">Zastępuje miesięczną kwotę dokumentem z ustawieniami VAT. Nie dodaje drugiej raty.</p>
          <button type="button" className="min-h-11 text-sm text-amber-brand" onClick={onConvert}>Zamień na wpis</button>
        </details>
      </div>}
    </>}
  </section>;
}
