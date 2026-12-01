import { MIESIACE_ZAKRESU } from "./dates";
import { companyTaxLiabilities } from "./company-settlement";
import { podatkiMiesiaca } from "./tax";
import type { MiesiącId, OwnerTransfer, WorkspaceData } from "./types";

export type OwnerTransferCommand =
  | { kind: "ownerTransfer"; month: MiesiącId; cents: number; date: string; source?: "alior_nest_checkbox" }
  | { kind: "reverseOwnerTransfer"; month: MiesiącId; id: string };

export function transferDate(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function parseTransferCents(input: string): number | null {
  const parts = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(input.trim());
  if (!parts) return null;
  const cents = Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

export function transferBalance(accrued: number, entries: readonly OwnerTransfer[] = []) {
  const paid = entries.reduce((sum, entry) => sum + (entry.reversed ? 0 : entry.cents), 0);
  const difference = Math.round(accrued * 100) - paid;
  return { paid: paid / 100, remaining: Math.max(0, difference) / 100, excess: Math.max(0, -difference) / 100 };
}

export class OwnerTransferError extends Error {}

/** Ordinary workspace updates cannot edit or erase the separate transfer journal. */
export function preserveOwnerTransfers(stored: WorkspaceData, proposed: WorkspaceData): WorkspaceData {
  const data = { ...proposed };
  if (stored.ownerTransfers) data.ownerTransfers = stored.ownerTransfers;
  else delete data.ownerTransfers;
  return data;
}

export function applyOwnerTransfer(data: WorkspaceData, command: OwnerTransferCommand, by: string, at: string, id: string): WorkspaceData {
  if (!command || !MIESIACE_ZAKRESU.includes(command.month)) throw new OwnerTransferError("Nieprawidłowy miesiąc rozliczenia.");
  const entries = data.ownerTransfers?.[command.month] ?? [];
  let next: OwnerTransfer[];
  if (command.kind === "ownerTransfer") {
    if (!Number.isSafeInteger(command.cents) || command.cents <= 0 || command.cents > 99_999_999_999) {
      throw new OwnerTransferError("Podaj dodatnią kwotę przelewu z dokładnością do grosza.");
    }
    const day = new Date(command.date + "T12:00:00Z");
    if (typeof command.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(command.date) || !Number.isFinite(day.getTime())
      || day.toISOString().slice(0, 10) !== command.date || command.date > transferDate(new Date(at))) {
      throw new OwnerTransferError("Podaj poprawną datę wykonanego przelewu, nie późniejszą niż dziś.");
    }
    const quick = command.source === "alior_nest_checkbox";
    if (quick) {
      const due = companyTaxLiabilities(podatkiMiesiaca(data, command.month));
      if (command.cents !== Math.round(transferBalance(due, entries).remaining * 100)) {
        throw new OwnerTransferError("Kwota do przelania uległa zmianie. Sprawdź bieżące saldo i historię przelewów.");
      }
    }
    next = [...entries, { id, cents: command.cents, date: command.date, recorded: { by, at },
      ...(quick ? { source: "alior_nest_checkbox" as const } : {}) }];
  } else if (command.kind === "reverseOwnerTransfer") {
    if (!entries.some(entry => entry.id === command.id && !entry.reversed)) throw new OwnerTransferError("Nie znaleziono aktywnego wpisu przelewu za ten miesiąc.");
    next = entries.map(entry => entry.id === command.id ? { ...entry, reversed: { by, at } } : entry);
  } else {
    throw new OwnerTransferError("Nieznana operacja na przelewie.");
  }
  return { ...data, ownerTransfers: { ...data.ownerTransfers, [command.month]: next } };
}
