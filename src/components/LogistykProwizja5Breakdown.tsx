import { formatZl } from "@/lib/business-logic";
import type { LogisticsProfit, RozliczenieLogistyka } from "@/lib/logistyk";
import { NEW_ROSTER_MONTH, RAFAL } from "@/lib/logistyk-auta";

export function LogistykProwizja5Breakdown({
  rozliczenie,
  details,
}: {
  rozliczenie: LogisticsProfit & Pick<RozliczenieLogistyka, "miesiac" | "ustawienia">;
  details?: RozliczenieLogistyka["rafalProfit"];
}) {
  if (!rozliczenie.ustawienia.liczProwizjeNaCzysto || !rozliczenie.ustawienia.prowizjaNaCzystoProcent) return null;

  const stawkaNaCzysto = rozliczenie.ustawienia.prowizjaNaCzystoProcent;
  const stawkaZlecen = rozliczenie.ustawienia.prowizjaZlecenProcent;
  const rafal = rozliczenie.miesiac >= NEW_ROSTER_MONTH;

  return (
    <div className="my-2 border-y border-line/60 py-2.5">
      <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-amber-brand">
        {rafal ? `Bonus logistyka · Rafał Gustab (${RAFAL.plate}) · ${stawkaNaCzysto}%` : `Jak liczymy prowizję ${stawkaNaCzysto}%`}
      </p>
      <div className="space-y-1.5 text-xs">
        {rafal && details && <details className="mb-2">
          <summary className="cursor-pointer py-1 text-ink">Przychód, koszty i podatki auta</summary>
          <div className="space-y-1.5 py-2">
            <BreakdownRow label="Pozycje Rafała z faktur brutto" value={details.gross} />
            <BreakdownRow label="Wypłata Rafała i składki z umowy" value={-(details.costs.salary + details.costs.charges)} />
            <BreakdownRow label="Paliwo" value={-details.costs.fuel} />
            <BreakdownRow label="Leasing" value={-details.costs.leasing} />
            <BreakdownRow label="Inne koszty auta" value={-details.costs.other} />
            <BreakdownRow label="Wpływ VAT na wynik" value={-details.vat} />
            <BreakdownRow label="Wpływ podatku dochodowego" value={-details.incomeTax} />
            <BreakdownRow label="Wpływ zdrowotnej właściciela" value={-details.health} />
            <p className="text-dim">Część podatków auta to różnica między rozliczeniem miesiąca z Rafałem i bez jego pozycji. Wcześniejsze miesiące pozostają bez zmian.</p>
          </div>
        </details>}
        <BreakdownRow
          label={rafal ? "Na czysto z auta Rafała po kosztach i podatkach" : "Na czysto po wszystkich kosztach i podatkach"}
          value={rozliczenie.naCzysto}
        />
        <BreakdownRow
          label={rozliczenie.ustawienia.liczProwizjeZlecen && stawkaZlecen > 0
            ? `Minus zlecenia ${rafal ? "Rafała" : "Żeni"} objęte już prowizją ${stawkaZlecen}%`
            : "Prowizja od zleceń wyłączona — bez pomniejszenia"}
          value={rafal ? rozliczenie.zleceniaRafalaOdjeteOdPodstawy ?? 0 : rozliczenie.zleceniaZeniOdjeteOdPodstawy}
          prefix="−"
        />
        <BreakdownRow label={`Podstawa prowizji ${stawkaNaCzysto}%`} value={rozliczenie.podstawa5} strong />
        <BreakdownRow label={`${stawkaNaCzysto}% dla logistyka`} value={rozliczenie.prowizja5} accent strong />
        <p className="text-dim">Samo naliczenie tej premii nie pomniejsza jej podstawy.</p>
        {rozliczenie.premiaSzacunkowa && <p className="text-amber-brand">Premia i suma z premią są wstępne. Rozliczenie miesiąca jest niepełne.</p>}
      </div>
    </div>
  );
}

function BreakdownRow({
  label,
  value,
  prefix,
  strong = false,
  accent = false,
}: {
  label: string;
  value: number;
  prefix?: string;
  strong?: boolean;
  accent?: boolean;
}) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 ${strong ? "font-bold" : ""}`}>
      <span className={strong ? "text-ink" : "text-dim"}>{label}</span>
      <span className={`tabular-nums ${accent ? "text-amber-brand" : "text-white"}`}>
        {prefix ? `${prefix} ` : ""}{formatZl(value || 0)}
      </span>
    </div>
  );
}
