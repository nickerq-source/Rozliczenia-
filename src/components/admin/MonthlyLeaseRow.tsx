"use client";

import { formatZl } from "@/lib/business-logic";

interface Props {
  amount: number;
  paymentDate?: string;
  period: string;
  locked: boolean;
  onEdit: () => void;
  onClear: () => void;
}

export function MonthlyLeaseRow({ amount, paymentDate, period, locked, onEdit, onClear }: Props) {
  return <section aria-label="Miesięczna rata leasingu" className="mb-3 border-b border-line pb-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-bold">Rata leasingu · {period}</h3>
      <strong className="tabular-nums">{formatZl(amount)}</strong>
    </div>
    <p className="text-xs text-dim">Stary wpis bez rozbicia VAT.{paymentDate && " Data płatności: "+paymentDate.split("-").reverse().join(".")+"."}</p>
    {!locked && <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="min-h-11 text-sm font-bold text-amber-brand" onClick={onEdit}>Edytuj ratę</button>
      {amount > 0 && <button type="button" className="min-h-11 text-xs text-dim" onClick={()=>{
        if (window.confirm("Wyzerować tę ratę w rozliczeniu miesiąca?")) onClear();
      }}>Wyzeruj ratę</button>}
    </div>}
  </section>;
}
