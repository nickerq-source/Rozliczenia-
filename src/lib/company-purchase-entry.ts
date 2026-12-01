import type { DaneMiesiaca, MiesiącId, WpisInnegoKosztu } from "./types";
import { invoiceDate, parseMoneyCents } from "./invoice-settlement";
import { obliczLeasingLegacy } from "./business-logic";

type Purchase = WpisInnegoKosztu;
export type PurchaseChange =
  | { kind: "save"; entry: Purchase; original?: Purchase; replaceLegacy?: number; originalLegacyDate?: string }
  | { kind: "remove"; original: Purchase }
  | { kind: "legacy"; original: number; originalDate?: string; amount: number; paymentDate: string };

export function parsePurchaseAmount(text: string): number | null {
  const cents = parseMoneyCents(text);
  return cents === null ? null : cents / 100;
}

export function purchaseDateError(entry: Purchase, month: MiesiącId, original?: Purchase): string | null {
  if (entry.kategoria === "leasing") {
    return entry.data && !invoiceDate(entry.data) ? "Podaj poprawną datę płatności." : null;
  }
  if (!entry.data && original && !original.data && original.kategoria !== "leasing") return null;
  if (!invoiceDate(entry.data)) return "Podaj poprawną datę zakupu.";
  const period = `2026-${String(month).padStart(2, "0")}`;
  if (!entry.data.startsWith(period + "-") && entry.data !== original?.data)
    return `Wybrany miesiąc rozliczenia: ${String(month).padStart(2, "0")}.2026. Podaj datę zakupu z tego miesiąca, a nie dzisiejszą datę. Jeśli dokument dotyczy innego miesiąca, wybierz go w menu.`;
  return null;
}

export function applyPurchaseChange(month: DaneMiesiaca, id: MiesiącId, change: PurchaseChange): DaneMiesiaca {
  if (month.zamkniety?.locked) throw new Error("Ten miesiąc jest zamknięty.");
  if (change.kind === "legacy") {
    if (month.leasing !== change.original || month.leasingPaymentDate !== change.originalDate)
      throw new Error("Rata zmieniła się. Otwórz ją ponownie.");
    if (change.amount < 0 || parsePurchaseAmount(String(change.amount)) !== change.amount)
      throw new Error("Podaj poprawną kwotę raty z dokładnością do grosza.");
    if (change.paymentDate && !invoiceDate(change.paymentDate)) throw new Error("Podaj poprawną datę płatności.");
    return { ...month, leasing: change.amount, leasingPaymentDate: change.paymentDate };
  }
  const key = change.kind === "remove" ? change.original.id : change.entry.id;
  const found = month.inneKoszty.find(p => p.id === key);
  if (JSON.stringify(found) !== JSON.stringify(change.original)) throw new Error("Ten wpis został zmieniony. Otwórz go ponownie.");
  function updatedCosts(inneKoszty: Purchase[], converting = false): DaneMiesiaca {
    // Removing the final replacement must not bring its old monthly amount back.
    const revivesOldAmount = month.leasing > 0 && obliczLeasingLegacy(month) === 0 &&
      obliczLeasingLegacy({ leasing:month.leasing, inneKoszty }) > 0;
    return { ...month, ...(converting || revivesOldAmount ? {leasing:0, leasingPaymentDate:undefined} : {}), inneKoszty };
  }
  if (change.kind === "remove") return updatedCosts(month.inneKoszty.filter(p => p.id !== key));
  const e = change.entry;
  if (!e.id || !e.nazwa.trim() || e.koszt === 0 || parsePurchaseAmount(String(e.koszt)) !== e.koszt)
    throw new Error("Podaj nazwę i niezerową kwotę zakupu.");
  const invalidDate = purchaseDateError(e, id, found);
  if (invalidDate) throw new Error(invalidDate);
  if (change.replaceLegacy !== undefined && (found || change.replaceLegacy !== month.leasing ||
      change.replaceLegacy !== obliczLeasingLegacy(month) ||
      change.originalLegacyDate !== month.leasingPaymentDate || e.kategoria !== "leasing" || e.koszt <= 0))
    throw new Error("Rata leasingu zmieniła się. Sprawdź wpis przed zapisem.");
  const converting = change.replaceLegacy !== undefined;
  const entry: Purchase = { ...e, nazwa: e.nazwa.trim(), companyExpense: found ? found.companyExpense : converting ? undefined : true,
    driverId: converting ? "zenia" : found?.driverId };
  return updatedCosts(found ? month.inneKoszty.map(p => p.id === key ? entry : p) : [...month.inneKoszty, entry], converting);
}
