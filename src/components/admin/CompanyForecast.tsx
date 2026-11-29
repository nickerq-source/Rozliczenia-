import { companyTaxLiabilities, type CompanyPeriod } from "@/lib/company-settlement";
import { formatZl } from "@/lib/business-logic";
import { POLSKIE_MIESIACE } from "@/lib/dates";

export function CompanyForecast({ period }: { period: CompanyPeriod }) {
  if (!period.future.length) return null;
  return (
    <details className="rounded-lg border border-line bg-surface px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">Prognoza do końca 2026 roku</summary>
      <p className="my-2 text-xs text-dim">Późniejsze miesiące według zapisanych faktur, kosztów i umów. Nie wchodzą do wyniku ani zobowiązań za wybrany okres.</p>
      <table className="w-full text-right text-xs tabular-nums">
        <thead className="text-dim"><tr><th scope="col" className="py-2 text-left">Miesiąc</th><th scope="col">Podatki i składki</th><th scope="col">Wynik po kosztach i podatkach</th></tr></thead>
        <tbody>{period.future.map(row => <tr key={row.miesiac} className="border-t border-line">
          <th scope="row" className="py-2 text-left font-normal">{POLSKIE_MIESIACE[row.miesiac]}</th>
          <td>{formatZl(companyTaxLiabilities(row))}</td><td>{formatZl(row.cashflowPoPodatkach)}</td>
        </tr>)}</tbody>
        {period.future.length > 1 && <tfoot><tr className="border-t border-line">
          <th scope="row" className="py-2 text-left">Późniejsze miesiące razem</th>
          <td>{formatZl(period.forecast.liabilities)}</td><td>{formatZl(period.forecast.finalCash)}</td>
        </tr></tfoot>}
      </table>
      <div className="mt-2 flex justify-between gap-3 border-t border-line pt-2 text-sm font-bold">
        <span>Wynik z prognozą na koniec roku</span><span className="text-right tabular-nums">{formatZl(period.projectedYearCash)}</span>
      </div>
    </details>
  );
}
