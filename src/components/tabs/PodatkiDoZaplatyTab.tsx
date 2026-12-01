"use client";

// The legacy tax-payment marker and transfers to the owner describe separate events.

import { useMemo, useState } from "react";
import type { OwnerTransferCommand } from "@/lib/owner-transfers";
import { TransportTaxPanel } from "../admin/TransportTaxPanel";
import { WorkspaceData, MiesiącId } from "@/lib/types";
import { getUstawienia } from "@/lib/tax";
import { transportPurchaseDocuments } from "@/lib/transport-purchase-documents";
import { domyslneDaneMiesiaca, formatZl, obliczWynikMiesiaca } from "@/lib/business-logic";
import { companyTaxLiabilities, type CompanyPeriod } from "@/lib/company-settlement";
import { sumMoney } from "@/lib/invoice-settlement";
import { CompanyForecast } from "../admin/CompanyForecast";
import { CompanyTaxSummary } from "../admin/CompanyTaxSummary";
import { POLSKIE_MIESIACE } from "@/lib/dates";
import { Card, CardTitle } from "../ui/Card";
import { IconMoneybag, IconCheck } from "../ui/icons";
import { cn } from "@/lib/utils";

const r2 = (n: number) => Math.round(n * 100) / 100;

export function PodatkiDoZaplatyTab({
  data,
  onToggle,
  period,
  saveTransfer, busy,
}: {
  data: WorkspaceData;
  period: CompanyPeriod;
  saveTransfer: (command: OwnerTransferCommand) => Promise<boolean>;
  busy: boolean;
  onToggle: (miesiac: MiesiącId, oplacono: boolean) => void;
}) {
  const { months: podatki, through: miesiac } = period;
  const [legacy, setLegacy] = useState(false);
  const wybrany = podatki.at(-1)!;
  const archived = data.archivedTaxClosings?.filter(entry => entry.month === miesiac);
  const month = data.miesiace[miesiac] ?? domyslneDaneMiesiaca(miesiac);
  const settings = getUstawienia(data, miesiac);
  const wynik = obliczWynikMiesiaca(miesiac, month, settings, data.miesiace);
  const wiersze = useMemo(() => {
    return podatki
      .map((p) => {
        // VAT gdyby bez przeniesienia nadwyżki (sam ten miesiąc):
        const vatBezNadwyzki = Math.max(0, r2(p.vatNalezny - p.vatNaliczony));
        // z przeniesieniem nadwyżki z poprzednich miesięcy:
        const vatDoZaplaty = Math.max(0, p.vatDoZaplaty);
        const uzytaNadwyzka = Math.max(0, r2(vatBezNadwyzki - vatDoZaplaty)); // ile nadwyżka zmniejszyła VAT
        return {
          miesiac: p.miesiac,
          razem: companyTaxLiabilities(p),
          nadwyzkaVatDalej: p.vatNadwyzkaDoPrzeniesienia,
          uzytaNadwyzka,
          oplacono: !!data.podatkiOplacone?.[p.miesiac]?.oplacono,
        };
      })
      .filter((w) => w.razem > 0 || w.nadwyzkaVatDalej > 0 || w.uzytaNadwyzka > 0);
  }, [data, podatki]);

  const sumaWszystko = period.totals.liabilities;
  const sumaOplacone = sumMoney(wiersze.filter(w => w.oplacono).map(w => w.razem));
  const sumaDoZaplaty = r2(sumaWszystko - sumaOplacone);

  return (
    <div className="space-y-4">
    <div role="group" aria-label="Widok podatków" className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface p-1">
      {([false, true] as const).map(previous => <button type="button" key={String(previous)} aria-pressed={legacy === previous}
        onClick={() => setLegacy(previous)} className={cn("min-h-10 rounded-md px-2 text-sm font-semibold", legacy === previous ? "bg-surface2 text-amber-brand" : "text-dim")}>
        {previous ? "Poprzedni widok" : "Rozliczenie transportu"}</button>)}
    </div>
    {!legacy && <p className="px-1 text-sm text-dim">
      Szacunek za miesiąc: <strong>{POLSKIE_MIESIACE[miesiac]} 2026</strong>. Kwotę do przekazania pomniejszają
      przelewy odnotowane w rejestrze. Wpis nie zleca przelewu ani nie potwierdza zapłaty podatku.
    </p>}
    {!!archived?.length && <details className="rounded-lg border border-line bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Poprzednie zamknięcia: {POLSKIE_MIESIACE[miesiac]}</summary>
      <ul className="mt-2 space-y-2">{archived.map((entry, index) => <li key={index} className="flex flex-wrap justify-between gap-2">
        <span>Przed odblokowaniem {new Date(entry.reopenedAt).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw" })}</span>
        <strong>{entry.closed.rozliczenie ? formatZl(companyTaxLiabilities(entry.closed.rozliczenie.tax)) : "Brak historycznej kwoty"}</strong>
      </li>)}</ul>
    </details>}
    {!legacy ? <TransportTaxPanel key={miesiac} tax={wybrany} result={wynik} investments={period.investments.items.filter(item => item.month === miesiac)} entries={data.ownerTransfers?.[miesiac]}
      documents={transportPurchaseDocuments(month, settings, wynik.leasingLegacy)}
      busy={busy} save={saveTransfer} legacyPaid={!!data.podatkiOplacone?.[miesiac]?.oplacono} /> : <>
    <CompanyTaxSummary tax={wybrany} result={wynik} />
    <Card>
      <div className="mb-3 flex items-start gap-2">
        <IconMoneybag size={18} className="mt-0.5 text-amber-brand" />
        <div className="min-w-0 flex-1">
          <CardTitle className="mb-1">Podatki i składki narastająco · {period.label}</CardTitle>
          <p className="text-[11px] text-dim">
            Naliczenia transportu za wybrany okres, bez późniejszych miesięcy z prognozy.
            Status opłacenia miesiąca jest oznaczany ręcznie, niezależnie od przelewów do właściciela.
          </p>
        </div>
      </div>

      {/* Podsumowanie */}
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface2 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-dim">Naliczono za okres</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-white">{formatZl(sumaWszystko)}</p>
        </div>
        <div className="rounded-2xl border border-green-500/35 bg-green-soft p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-green-300">Oznaczone jako opłacone</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-green-200">{formatZl(sumaOplacone)}</p>
        </div>
        <div className="rounded-2xl border border-amber-brand/40 bg-amber-brand/10 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-brand">Bez oznaczenia opłacenia</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-amber-brand">{formatZl(sumaDoZaplaty)}</p>
        </div>
      </div>

      {/* Lista miesięcy — miesiąc + kwota + status */}
      {wiersze.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface2/60 px-3 py-6 text-center text-sm text-dim">
          W wybranym okresie nie ma naliczeń ani nadwyżki VAT do wykazania.
        </p>
      ) : (
        <div className="space-y-2">
          {wiersze.map((w) => (
            <button
              key={w.miesiac}
              data-testid={`tax-liability-${w.miesiac}`}
              aria-pressed={w.oplacono}
              aria-label={`${POLSKIE_MIESIACE[w.miesiac]} 2026: ${formatZl(w.razem)}. Oznaczenie opłacenia miesiąca`}
              type="button"
              onClick={() => onToggle(w.miesiac, !w.oplacono)}
              className={cn(
                "flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition-colors",
                w.oplacono
                  ? "border-green-500/40 bg-green-soft/50 hover:bg-green-soft"
                  : "border-line bg-surface2 hover:border-amber-brand/50"
              )}
            >
              <span
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border",
                  w.oplacono
                    ? "border-green-500/50 bg-green-500/20 text-green-300"
                    : "border-line text-dim"
                )}
              >
                {w.oplacono ? <IconCheck size={16} /> : ""}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-extrabold text-white">{POLSKIE_MIESIACE[w.miesiac]} 2026</span>
                {w.uzytaNadwyzka > 0 && (
                  <span className="block text-[10px] font-semibold text-green-300">
                    VAT −{formatZl(w.uzytaNadwyzka)} (nadwyżka z poprzedniego miesiąca)
                  </span>
                )}
                {w.nadwyzkaVatDalej > 0 && (
                  <span className="block text-[10px] text-dim">
                    nadwyżka VAT na kolejny miesiąc: {formatZl(w.nadwyzkaVatDalej)}
                  </span>
                )}
              </span>
              <span className="text-right">
                <span
                  className={cn(
                    "block text-lg font-extrabold tabular-nums",
                    w.oplacono ? "text-green-300 line-through" : "text-amber-brand"
                  )}
                >
                  {formatZl(w.razem)}
                </span>
                <span className={cn("text-[10px] font-bold uppercase tracking-wide", w.oplacono ? "text-green-300" : "text-dim")}>
                  {w.oplacono ? "oznaczono jako opłacone" : "brak oznaczenia"}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Card>
    <CompanyForecast period={period} />
    </>}
    </div>
  );
}
