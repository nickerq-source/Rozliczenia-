import { sumMoney } from "./invoice-settlement";
import { rozbijWpis, type CostSettings } from "./purchase-amounts";
import type { MiesiącId, WpisInnegoKosztu } from "./types";

type Purpose = NonNullable<WpisInnegoKosztu["spendingPurpose"]>;

function plain(value = "") {
  return value.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—:;,-]/g, " ").replace(/\s+/g, " ").trim();
}

export function expensePurpose(entry: WpisInnegoKosztu): Purpose {
  if (entry.spendingPurpose) return entry.spendingPurpose;
  const name = plain(entry.nazwa), note = plain(entry.opis);
  const lease = entry.kategoria === "leasing" || /\bleasing\w*\b/.test(name);
  if (!lease || /\b(?:bez|nie|rata|raty|ratami|rat\w* miesieczn\w*)\b|\+/.test(name + " " + note)) return "operating";
  // Only an explicitly named initial lease payment is inferred; never infer from payer or amount.
  const initial = /^(?:leasing\s+)?(?:wplata (?:poczatkowa|wstepna)|oplata (?:poczatkowa|wstepna)|czynsz inicjalny)\b/;
  return initial.test(name) || initial.test(note) ? "investment" : "operating";
}

export function monthInvestments(month: MiesiącId, entries: WpisInnegoKosztu[], settings?: CostSettings) {
  return entries.filter(entry => expensePurpose(entry) === "investment").map(entry => ({
    id: entry.id, month, lease: entry.kategoria === "leasing", name: entry.nazwa?.trim() || "Zakup firmowy", gross: rozbijWpis(entry, settings).brutto,
  })).filter(item => item.gross !== 0);
}

export type InvestmentItem = ReturnType<typeof monthInvestments>[number];

export function currentPurchases(costs: { paliwo: number; inne: number; leasing: number }, items: InvestmentItem[]) {
  const netOfInvestments = (gross: number, lease: boolean) => sumMoney([gross, ...items.filter(i => i.lease === lease).map(i => -i.gross)]);
  const other = netOfInvestments(costs.inne, false);
  const lease = netOfInvestments(costs.leasing, true);
  return { fuel: costs.paliwo, other, lease, total: sumMoney([costs.paliwo, other, lease]) };
}

export function investmentStatement(finalCash: number, items: InvestmentItem[]) {
  const invested = sumMoney(items.map(item => item.gross));
  return { before: sumMoney([finalCash, invested]), invested, after: finalCash, items };
}

export const investmentLabels = {
  before: "Wynik transportu po podatkach, przed inwestycjami",
  invested: "Inwestycje brutto (po korektach)",
  after: "Wynik po inwestycjach",
} as const;
