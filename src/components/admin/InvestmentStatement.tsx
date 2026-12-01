import { formatZl } from "@/lib/business-logic";
import { POLSKIE_MIESIACE } from "@/lib/dates";
import { investmentLabels, type investmentStatement } from "@/lib/investments";

type Props = { statement: ReturnType<typeof investmentStatement>; finalTestId?: string };

export function InvestmentStatement({ statement: s, finalTestId }: Props) {
  const row = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2";
  return <section aria-label="Wynik transportu i inwestycje" className="my-3 border-y border-line">
    <dl className="divide-y divide-line">
      <div className={row}>
        <dt className="text-sm font-bold">{investmentLabels.before}</dt>
        <dd className={`text-xl font-bold tabular-nums ${s.before < 0 ? "text-red-300" : "text-green-300"}`}>{formatZl(s.before)}</dd>
      </div>
      <div className={row}>
        <dt className="text-sm text-dim">{investmentLabels.invested}</dt>
        <dd className="font-semibold tabular-nums">{formatZl(s.invested)}</dd>
      </div>
      <div className={row}>
        <dt className="text-sm font-bold">{investmentLabels.after}</dt>
        <dd data-testid={finalTestId} className="text-lg font-bold tabular-nums">{formatZl(s.after)}</dd>
      </div>
    </dl>
    {s.before >= 0 && s.after < 0 && <p className="pb-2 text-sm text-amber-brand">Transport pokrył bieżące koszty i podatki. Minus pojawia się dopiero po odjęciu inwestycji.</p>}
    {s.items.length > 0 && <details className="border-t border-line text-sm">
      <summary className="cursor-pointer py-3 font-semibold text-amber-brand">Co zaliczono do inwestycji? ({s.items.length})</summary>
      <ul className="divide-y divide-line">{s.items.map(item => <li key={item.month + ":" + item.id} className={row}>
        <span className="min-w-0 break-words">{item.name} <small className="text-dim">· {POLSKIE_MIESIACE[item.month]}</small></span>
        <span className="tabular-nums">{formatZl(item.gross)}</span>
      </li>)}</ul>
    </details>}
    <p className="pb-2 text-xs text-dim">Szacunek z faktur, nie saldo konta. Oba wyniki uwzględniają te same podatki i składki.</p>
  </section>;
}
