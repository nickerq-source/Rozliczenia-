import type { DaneMiesiaca, MiesiącId, WpisInnegoKosztu } from "./types";
import { invoiceDate, parseMoneyCents } from "./invoice-settlement";

type Purchase = WpisInnegoKosztu;
export type PurchaseChange =
  | { kind: "save"; entry: Purchase; original?: Purchase; replaceLegacy?: number }
  | { kind: "remove"; original: Purchase }
  | { kind: "legacy"; original: number; amount: number };

export function parsePurchaseAmount(text: string): number | null {
  const cents = parseMoneyCents(text);
  return cents === null ? null : cents / 100;
}

export function applyPurchaseChange(month: DaneMiesiaca, id: MiesiącId, change: PurchaseChange): DaneMiesiaca {
  if (month.zamkniety?.locked) throw new Error("Ten miesiąc jest zamknięty.");
  if (change.kind === "legacy") {
    if (month.leasing !== change.original || !Number.isFinite(change.amount) || change.amount < 0)
      throw new Error("Sprawdź kwotę leasingu i spróbuj ponownie.");
    return { ...month, leasing: change.amount };
  }
  const key = change.kind === "remove" ? change.original.id : change.entry.id;
  const found = month.inneKoszty.find(p => p.id === key);
  if (JSON.stringify(found) !== JSON.stringify(change.original)) throw new Error("Ten wpis został zmieniony. Otwórz go ponownie.");
  if (change.kind === "remove") return { ...month, inneKoszty: month.inneKoszty.filter(p => p.id !== key) };
  const e = change.entry;
  if (!e.id || !e.nazwa.trim() || e.koszt === 0 || parsePurchaseAmount(String(e.koszt)) !== e.koszt)
    throw new Error("Podaj nazwę i niezerową kwotę zakupu.");
  if (!invoiceDate(e.data) || (!e.data.startsWith(`2026-${String(id).padStart(2, "0")}-`) && e.data !== found?.data))
    throw new Error("Podaj datę zakupu w wybranym miesiącu.");
  if (change.replaceLegacy !== undefined && (found || change.replaceLegacy !== month.leasing || e.kategoria !== "leasing"))
    throw new Error("Kwota leasingu zmieniła się. Sprawdź wpis przed zapisem.");
  const converting = change.replaceLegacy !== undefined;
  const entry: Purchase = { ...e, nazwa: e.nazwa.trim(), companyExpense: found ? found.companyExpense : converting ? undefined : true,
    driverId: converting ? "zenia" : found?.driverId };
  return { ...month, leasing: change.replaceLegacy === undefined ? month.leasing : 0,
    inneKoszty: found ? month.inneKoszty.map(p => p.id === key ? entry : p) : [...month.inneKoszty, entry] };
}
