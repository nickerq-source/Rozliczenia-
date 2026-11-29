import { incomeTaxForBands } from "./income-tax-money.js";

export interface ScaleTaxContext {
  incomeTaxScope: "company_division" | "standalone";
  taxFreeAmount: number;
  firstTaxThreshold: number;
  firstTaxRate: number;
  secondTaxRate: number;
  taxReducingAmount: number;
}

export const STANDARD_DIVISION_SCALE = {
  firstTaxThreshold: 120_000, firstTaxRate: 0.12, secondTaxRate: 0.32,
} as const;

export function isStandardDivisionScale(context: Pick<ScaleTaxContext, keyof typeof STANDARD_DIVISION_SCALE>): boolean {
  return context.firstTaxThreshold === STANDARD_DIVISION_SCALE.firstTaxThreshold
    && context.firstTaxRate === STANDARD_DIVISION_SCALE.firstTaxRate
    && context.secondTaxRate === STANDARD_DIVISION_SCALE.secondTaxRate;
}

export function describeDivisionScale(context: Pick<ScaleTaxContext, "firstTaxThreshold" | "firstTaxRate" | "secondTaxRate">): string {
  const pl = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });
  const rate = new Intl.NumberFormat("pl-PL", { style: "percent", maximumSignificantDigits: 17 });
  return `${rate.format(context.firstTaxRate)} do ${pl.format(context.firstTaxThreshold)} zł, a ${rate.format(context.secondTaxRate)} od nadwyżki ponad ten próg.`;
}

/**
 * Liczy podatek na skali dla wyniku narastającego.
 * Moduł będący częścią tej samej firmy nie otrzymuje osobnej kwoty wolnej.
 */
export function calculateScaleTaxYtd(
  incomeYtd: number,
  context: ScaleTaxContext
): number {
  const cents = Math.round(incomeYtd * 100);
  const standalone = context.incomeTaxScope === "standalone";
  if (cents <= 0 || (standalone && cents <= Math.round(context.taxFreeAmount * 100))) return 0;
  const lower = Math.min(cents, Math.max(0, Math.round(context.firstTaxThreshold * 100)));
  const reduction = standalone ? Math.round(context.taxReducingAmount * 100) : 0;
  return incomeTaxForBands(lower, context.firstTaxRate, cents - lower, context.secondTaxRate, reduction);
}
