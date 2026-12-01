import type { ReactNode } from "react";
import { formatZl } from "@/lib/business-logic";
import { sumMoney } from "@/lib/invoice-settlement";
import type { currentPurchases, investmentStatement } from "@/lib/investments";
import { InvestmentStatement } from "./InvestmentStatement";

type Props = {
  revenue: number;
  wages: number;
  purchases: ReturnType<typeof currentPurchases>;
  taxes: number;
  investment: ReturnType<typeof investmentStatement>;
  finalTestId?: string;
  children?: ReactNode;
};

function Line({ label, value }: { label: string; value: number }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-b border-line py-2 text-sm">
    <dt>{label}</dt><dd className="whitespace-nowrap font-semibold tabular-nums">{formatZl(value)}</dd>
  </div>;
}

export function TransportStatement({ revenue, wages, purchases, taxes, investment, finalTestId, children }: Props) {
  const difference = sumMoney([investment.before, -revenue, wages, purchases.total, taxes]);
  return <>
    {children ?? <dl>
      <Line label="Sprzedaż brutto z faktur" value={revenue} />
      <Line label="− Wypłaty kierowców" value={wages} />
      <Line label="− Bieżące zakupy i leasing" value={purchases.total} />
      <Line label="− Podatki i składki łącznie" value={taxes} />
    </dl>}
    {difference !== 0 && <p role="note" className="py-2 text-sm text-amber-brand">
      Pozycje różnią się od zapisanego wyniku o {formatZl(difference)}. Poniżej pokazano wynik rozliczenia.
    </p>}
    <InvestmentStatement statement={investment} finalTestId={finalTestId} />
  </>;
}
