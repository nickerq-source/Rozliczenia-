import { getUstawienia, type PodatkiMiesiaca } from "./tax";
import type { MiesiącId, WorkspaceData, WynikMiesiaca } from "./types";
import { investmentStatement, investmentLabels, monthInvestments } from "./investments";
import { POLSKIE_MIESIACE } from "./dates";
import { sumMoney } from "./invoice-settlement";

/** Shared by the monthly statement and the annual list of liabilities. VAT carry comes from the tax engine. */
export function companyTaxLiabilities(tax: PodatkiMiesiaca): number {
  return sumMoney([
    Math.max(0, tax.vatDoZaplaty), tax.pitMiesiac, tax.zdrowotna,
    tax.obciazeniaPracownika, tax.rafal.charges,
  ]);
}

function sumPeriod(rows: PodatkiMiesiaca[]) {
  // Sum the posted monthly amounts, not the annual tax recalculated from income.
  return {
    incomeTax: sumMoney(rows.map(r => r.pitMiesiac)),
    liabilities: sumMoney(rows.map(companyTaxLiabilities)),
    finalCash: sumMoney(rows.map(r => r.cashflowPoPodatkach)),
  };
}

export function companyPeriod(year: PodatkiMiesiaca[], through: MiesiącId, data: WorkspaceData) {
  const months = year.filter(r => r.miesiac <= through);
  const future = year.filter(r => r.miesiac > through);
  const totals = sumPeriod(months);
  const forecast = sumPeriod(future);
  const label = through === 6 ? "Czerwiec 2026" : `Czerwiec – ${POLSKIE_MIESIACE[through]} 2026`;
  const items = months.flatMap(({ miesiac }) => monthInvestments(miesiac, data.miesiace[miesiac]?.inneKoszty ?? [], getUstawienia(data, miesiac)));
  return { through, label, months, future, totals, forecast, investments: investmentStatement(totals.finalCash, items),
    projectedYearCash: sumMoney([totals.finalCash, forecast.finalCash]) };
}

export type CompanyPeriod = ReturnType<typeof companyPeriod>;

export function cumulativeStatementRows(period: CompanyPeriod): [string, number][] {
  const prefix = `Narastająco (${period.label})`;
  return [
    [`${prefix}: podatek dochodowy`, period.totals.incomeTax],
    [`${prefix}: podatki i składki`, period.totals.liabilities],
    [`${prefix}: wynik po kosztach i podatkach`, period.totals.finalCash],
    [`${prefix}: ${investmentLabels.before}`, period.investments.before],
    [`${prefix}: ${investmentLabels.invested}`, period.investments.invested],
  ];
}

export function companySettlementTotals(tax: PodatkiMiesiaca, result: WynikMiesiaca) {
  const driverPayouts = sumMoney([result.wynagrodzenieDoWyplaty, tax.rafal.payout]);
  const employeeCharges = sumMoney([tax.obciazeniaPracownika, tax.rafal.charges]);
  return {
    driverPayouts,
    employeeCharges,
    employmentCosts: sumMoney([driverPayouts, employeeCharges]),
    taxableEmploymentCosts: sumMoney([tax.wynagrodzeniePodatkowe, tax.rafal.taxCost]),
    purchaseCosts: sumMoney([result.paliwo, result.inne, result.leasing]),
    taxLiabilities: companyTaxLiabilities(tax),
    revenueGross: sumMoney([tax.sprzedazNetto, tax.vatNalezny]),
    finalCash: tax.cashflowPoPodatkach,
  };
}
