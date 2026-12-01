"use client";

import { useState, type ReactNode } from "react";
import { formatZl } from "@/lib/business-logic";
import { companySettlementTotals } from "@/lib/company-settlement";
import { POLSKIE_MIESIACE, formatDDMMYYYY, parseISODate } from "@/lib/dates";
import { sumMoney } from "@/lib/invoice-settlement";
import { parseTransferCents, transferBalance, transferDate, type OwnerTransferCommand } from "@/lib/owner-transfers";
import type { PodatkiMiesiaca } from "@/lib/tax";
import type { OwnerTransfer, WynikMiesiaca } from "@/lib/types";
import { IconPlus, IconReceipt } from "../ui/icons";

function Row({ label, amount, strong = false }: { label: ReactNode; amount: number; strong?: boolean }) {
  return <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-1.5 text-sm ${strong ? "font-bold" : ""}`}>
    <dt className={strong ? "" : "text-dim"}>{label}</dt><dd className="text-right tabular-nums">{formatZl(amount)}</dd>
  </div>;
}

export function TransportTaxPanel({ tax, result, entries = [], busy, save, legacyPaid }: {
  tax: PodatkiMiesiaca; result: WynikMiesiaca; entries?: OwnerTransfer[]; busy: boolean; legacyPaid: boolean;
  save: (command: OwnerTransferCommand) => Promise<boolean>;
}) {
  const [form, setForm] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [message, setMessage] = useState("");
  const m = tax.miesiac;
  const t = companySettlementTotals(tax, result);
  const b = transferBalance(t.taxLiabilities, entries);
  const settled = b.remaining === 0 && b.paid > 0;
  const last = entries.slice().reverse().find(entry => !entry.reversed);
  const undo = settled && last?.source === "alior_nest_checkbox" && last.cents > Math.round(b.excess * 100) ? last : undefined;
  const costs = sumMoney([t.driverPayouts, t.purchaseCosts]);

  return <section aria-label="Rozliczenie działu transportu" className="overflow-hidden rounded-lg border border-line bg-surface">
    <header className="flex items-center gap-3 border-b border-line px-4 py-3">
      <IconReceipt size={20} className="shrink-0 text-amber-brand" />
      <div><h2 className="text-base font-bold">{POLSKIE_MIESIACE[m]} 2026 · Transport</h2>
        <p className="text-xs text-dim">Żenia i Rafał</p></div>
    </header>
    <div className="border-b border-line bg-amber-brand/5 px-4 py-4">
      <h3 className="text-sm font-semibold">Pozostało do przelania właścicielowi</h3>
      <p data-testid="owner-remaining" className="mt-1 text-3xl font-bold tabular-nums text-amber-brand">{formatZl(b.remaining)}</p>
      <dl className="mt-2">
        <Row label="Naliczono na podatki i składki działu" amount={t.taxLiabilities} />
        <Row label="Już przekazano właścicielowi" amount={b.paid} />
        {b.excess > 0 && <Row label="Przekazano ponad naliczenie" amount={b.excess} strong />}
      </dl>
      <label className="mt-3 flex min-h-11 items-center gap-3 rounded-md border border-line bg-surface px-3 py-2 text-sm font-bold">
        <input type="checkbox" className="size-5 shrink-0 accent-amber-brand" checked={settled}
          disabled={busy || form || (b.remaining === 0 && !undo)}
          onChange={async () => {
            if (undo) {
              if (!window.confirm(`Cofnąć wpis Alior → Nest na ${formatZl(undo.cents / 100)}? Pozostałe wpisy zostaną bez zmian. Nie cofa to przelewu w banku.`)) return;
              const ok = await save({ kind: "reverseOwnerTransfer", month: m, id: undo.id });
              setMessage(ok ? "Cofnięto oznaczenie przelewu." : "Nie potwierdzono cofnięcia. Sprawdź historię przelewów.");
            } else if (b.remaining > 0) {
              const ok = await save({ kind: "ownerTransfer", month: m, cents: Math.round(b.remaining * 100),
                date: transferDate(), source: "alior_nest_checkbox" });
              setMessage(ok ? "Odnotowano przelew Alior → Nest." : "Nie potwierdzono zapisu. Sprawdź historię przelewów.");
            }
          }} />
        {settled && !undo ? "Cała kwota pokryta wpisami w historii" : "Przelano z Alior Banku na Nest Bank"}
      </label>
      <p className="mt-1 text-xs text-dim">{b.remaining > 0
        ? `Zaznacz po wysłaniu ${formatZl(b.remaining)}. Wpis otrzyma dzisiejszą datę.`
        : settled ? "Wpisy za ten miesiąc znajdziesz w historii przelewów." : "Za ten miesiąc nie ma kwoty do przekazania."}</p>
      {legacyPaid && <p className="mt-2 text-xs text-dim">W poprzednim widoku oznaczono podatki jako opłacone. Ten status nie jest potwierdzeniem przelewu właścicielowi.</p>}
      {!form ? <button type="button" disabled={busy} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md border border-amber-brand/50 px-3 text-sm font-bold text-amber-brand disabled:opacity-50"
        onClick={() => { setAmount(b.remaining > 0 ? b.remaining.toFixed(2).replace(".", ",") : ""); setDate(transferDate()); setMessage(""); setForm(true); }}>
        <IconPlus size={16} /> Odnotuj przelew</button> :
        <form className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2" onSubmit={async e => {
          e.preventDefault();
          const cents = parseTransferCents(amount);
          if (!cents) { setMessage("Podaj dodatnią kwotę z dokładnością do grosza."); return; }
          const ok = await save({ kind: "ownerTransfer", month: m, cents, date });
          if (ok) setForm(false);
          setMessage(ok ? "Przelew zapisany." : "Nie potwierdzono zapisu przelewu. Sprawdź komunikat zapisu.");
        }}>
          <label className="min-w-0 text-xs text-dim">Kwota przelewu (zł)
            <input required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className="mt-1 block min-h-10 w-full rounded border border-line bg-surface px-2 text-base text-ink" /></label>
          <label className="min-w-0 text-xs text-dim">Data przelewu
            <input required type="date" max={transferDate()} value={date} onChange={e => setDate(e.target.value)} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-line bg-surface px-2 text-base text-ink" /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button disabled={busy} className="min-h-10 rounded-md bg-amber-brand px-3 text-sm font-bold text-black disabled:opacity-50">{busy ? "Zapisywanie…" : "Zapisz przelew"}</button>
            <button type="button" disabled={busy} className="min-h-10 px-2 text-sm" onClick={() => { setForm(false); setMessage(""); }}>Anuluj</button>
          </div>
        </form>}
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
    </div>
    <div className="px-4 py-3">
      <h3 className="mb-1 text-sm font-bold">Rozliczenie z faktur</h3>
      <dl>
        <Row label="Sprzedaż transportu bez VAT" amount={tax.sprzedazNetto} />
        <Row label="Faktury brutto (razem z VAT)" amount={t.revenueGross} strong />
        <Row label="− Wypłaty kierowców i zakupy brutto" amount={costs} />
        <Row label="− Podatki i składki naliczone za miesiąc" amount={t.taxLiabilities} />
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 border-t border-line py-3 font-bold">
          <dt>{t.finalCash < 0 ? "Niedobór po kosztach i podatkach" : "Zostaje po kosztach i podatkach"}</dt>
          <dd data-testid="transport-final" className={`text-xl tabular-nums ${t.finalCash < 0 ? "text-red-300" : "text-green-300"}`}>{formatZl(t.finalCash)}</dd>
        </div>
      </dl>
      <details className="border-t border-line"><summary className="cursor-pointer py-3 text-sm font-semibold">Koszty i składniki przelewu</summary>
        <dl><Row label="Wypłata Żeni" amount={result.wynagrodzenieDoWyplaty} /><Row label="Wypłata Rafała" amount={tax.rafal.payout} />
          <Row label="Paliwo" amount={result.paliwo} /><Row label="Inne koszty" amount={result.inne} /><Row label="Leasing" amount={result.leasing} />
          <Row label="Razem wypłaty i zakupy brutto" amount={costs} strong />
          <Row label="VAT do rozliczenia po odliczeniach" amount={Math.max(0, tax.vatDoZaplaty)} />
          <Row label="Rezerwa na podatek dochodowy właściciela" amount={tax.pitMiesiac} />
          <Row label="Rezerwa na zdrowotną właściciela" amount={tax.zdrowotna} />
          <Row label="Podatek i składki Żeni" amount={tax.obciazeniaPracownika} /><Row label="Podatek i składki Rafała" amount={tax.rafal.charges} />
          <Row label="Razem naliczono dla właściciela" amount={t.taxLiabilities} strong /></dl>
        <p className="py-2 text-xs text-dim">Rezerwy dotyczą transportu, nie deklaracji całej firmy. Wynik z faktur nie jest saldem konta.</p>
      </details>
      {tax.rafal.incomplete && <p className="text-sm text-amber-brand">Rafał: niepełne dane dni lub rozliczenia.</p>}
      {entries.length > 0 && <details className="border-t border-line"><summary className="cursor-pointer py-3 text-sm font-semibold">Historia przelewów ({entries.length})</summary>
        <ul>{entries.slice().reverse().map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-sm">
          <div><strong>{formatZl(entry.cents / 100)}</strong> · {formatDDMMYYYY(parseISODate(entry.date))}
            <p className="text-xs text-dim">{entry.source === "alior_nest_checkbox" && "Alior → Nest · "}{entry.reversed ? `Cofnięty wpis · ${entry.reversed.by}` : entry.recorded.by}</p></div>
          {!entry.reversed && <button type="button" disabled={busy} className="min-h-10 px-2 text-xs underline" onClick={async () => {
            if (!window.confirm(`Cofnąć wpis przelewu ${formatZl(entry.cents / 100)}? Nie cofa to operacji w banku.`)) return;
            const ok = await save({ kind: "reverseOwnerTransfer", month: m, id: entry.id });
            setMessage(ok ? "Cofnięto wpis przelewu." : "Nie potwierdzono cofnięcia wpisu.");
          }}>Cofnij wpis</button>}
        </li>)}</ul></details>}
    </div>
  </section>;
}
