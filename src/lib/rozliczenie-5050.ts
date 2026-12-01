// Wspólna logika rozliczenia 50/50 Artur / Damian.
// Firma płaci "z firmy" i NIE tworzy prywatnego długu.
// net = (zapłacił Artur − zapłacił Damian) / 2:
//   net > 0 → Damian oddaje Arturowi net
//   net < 0 → Artur oddaje Damianowi |net|
//   net = 0 → rozliczone
// Zamknięcie miesiąca = Artur i Damian rozliczyli się przy zamknięciu, więc
// pozycje z zamkniętych miesięcy NIE liczą się do bieżącego salda (są widoczne
// na liście jako "rozliczone"). Odemknięcie miesiąca przywraca jego saldo.

import {
  DaneMiesiaca,
  KategoriaKosztu,
  KosztPayer,
  KosztVatInfo,
  MonthLock,
  PartnerClearing,
  MiesiącId,
  UstawieniaPodatkowe,
} from "./types";
import { rozbijWpis } from "./tax";
import { czyTankowanieWliczane, parseNum } from "./business-logic";

export type Zrodlo5050 = "tankowanie" | "koszt" | "leasing";

export interface Pozycja5050 {
  id: string;
  miesiac: MiesiącId;
  data: string;
  nazwa: string;
  kategoria: KategoriaKosztu;
  zrodlo: Zrodlo5050;
  paidBy: KosztPayer;
  brutto: number;
  netto: number;
  vat: number;
  includeInSplit: boolean;
  splitNote?: string;
  status?: string;
  zamknietyMiesiac: boolean; // miesiąc zamknięty → pozycja rozliczona, poza saldem
}

export interface Saldo5050 {
  liczba: number;
  kosztyRazem: number; // brutto pozycji wchodzących do 50/50 (tylko otwarte miesiące)
  arturPaid: number;
  damianPaid: number;
  firmaPaid: number; // wydatki firmy pokazywane informacyjnie, zawsze poza 50/50
  udzialArtura: number;
  udzialDamiana: number;
  net: number; // (arturPaid - damianPaid) / 2
  kto: "damian_arturowi" | "artur_damianowi" | "rozliczone";
  ile: number; // |net|
  rozliczoneZamkniete: number; // brutto pozycji 50/50 z zamkniętych miesięcy (saldo 0)
}

function normalizePayer(v: unknown): KosztPayer {
  return v === "Artur" || v === "Damian" || v === "Firma" ? v : "Firma";
}

export function isPrivateSplit(row: Pick<KosztVatInfo, "paidBy" | "includeInSplit">): boolean {
  return (row.paidBy === "Artur" || row.paidBy === "Damian") && (row.includeInSplit ?? true);
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** The indivisible grosz goes to Damian; both shares always add to the outlay. */
export function splitPrivateCost(gross: number) {
  const cents = Math.round(gross * 100);
  const artur = Math.floor(cents / 2);
  return { artur: artur / 100, damian: (cents - artur) / 100 };
}

/** Wyciąga pozycje kosztów danego miesiąca w postaci znormalizowanej do 50/50. */
export function zbierzPozycjeMiesiaca(
  dane: DaneMiesiaca,
  ustawienia: UstawieniaPodatkowe,
  miesiac: MiesiącId
): Pozycja5050[] {
  const rows: Pozycja5050[] = [];
  const zamknietyMiesiac = !!dane.zamkniety?.locked;

  for (const t of dane.tankowanie ?? []) {
    if (!czyTankowanieWliczane(t)) continue; // tylko approved + include_in_reports
    if (parseNum(t.koszt) <= 0) continue;
    const wpis: KosztVatInfo & { koszt: number } = {
      ...t,
      kategoria: t.kategoria ?? "paliwo_adblue",
    };
    const r = rozbijWpis(wpis, ustawienia, "paliwo_adblue");
    rows.push({
      id: t.id,
      miesiac,
      data: t.expenseDate ?? t.data,
      nazwa: t.stationName ?? t.supplierName ?? "Tankowanie",
      kategoria: r.kategoria,
      zrodlo: "tankowanie",
      paidBy: normalizePayer(t.paidBy),
      brutto: r.brutto,
      netto: r.netto,
      vat: r.vat,
      includeInSplit: isPrivateSplit(t),
      splitNote: t.splitNote,
      status: t.status,
      zamknietyMiesiac,
    });
  }

  for (const k of dane.inneKoszty ?? []) {
    if (parseNum(k.koszt) <= 0) continue;
    const r = rozbijWpis(k, ustawienia, "inne");
    rows.push({
      id: k.id,
      miesiac,
      data: k.data,
      nazwa: k.nazwa || "Koszt",
      kategoria: r.kategoria,
      zrodlo: r.kategoria === "leasing" ? "leasing" : "koszt",
      paidBy: normalizePayer(k.paidBy),
      brutto: r.brutto,
      netto: r.netto,
      vat: r.vat,
      includeInSplit: isPrivateSplit(k),
      splitNote: k.splitNote,
      status: undefined,
      zamknietyMiesiac,
    });
  }

  return rows;
}

/** Zbiera pozycje z wielu miesięcy (rozliczenie narastająco). */
export function zbierzPozycje(
  miesiace: Partial<Record<MiesiącId, DaneMiesiaca>>,
  ustawienia: UstawieniaPodatkowe,
  zakres: MiesiącId[]
): Pozycja5050[] {
  const out: Pozycja5050[] = [];
  for (const m of zakres) {
    const dane = miesiace[m];
    if (dane) out.push(...zbierzPozycjeMiesiaca(dane, ustawienia, m));
  }
  return out;
}

/**
 * Saldo 50/50 z listy pozycji (liczy tylko includeInSplit z OTWARTYCH miesięcy).
 * Zamknięty miesiąc = rozliczony przy zamknięciu → jego pozycje mają saldo 0.
 */
export function openClearings(month?: DaneMiesiaca) {
  return month?.zamkniety?.locked ? [] : month?.partnerClearings ?? [];
}

export function podsumujSaldo(pozycje: Pozycja5050[], clearings: readonly PartnerClearing[] = []): Saldo5050 {
  const wszystkieSplit = pozycje.filter(isPrivateSplit);
  const split = wszystkieSplit.filter((p) => !p.zamknietyMiesiac);
  const rozliczoneZamkniete = r2(
    wszystkieSplit.filter((p) => p.zamknietyMiesiac).reduce((s, p) => s + p.brutto, 0)
  );
  const suma = (payer: KosztPayer) =>
    split.filter((p) => p.paidBy === payer).reduce((s, p) => s + p.brutto, 0);

  const arturPaid = r2(suma("Artur"));
  const damianPaid = r2(suma("Damian"));
  const firmaPaid = r2(pozycje.reduce((s, p) => s + (p.paidBy === "Firma" && !p.zamknietyMiesiac ? p.brutto : 0), 0));
  const prywatneRazem = arturPaid + damianPaid;
  // Keep each explicitly settled month's indivisible grosz in that month.
  // Unsettled months retain the historical pooled rounding.
  const confirmed = new Set(clearings.map(c => c.month));
  const grouped = new Map<number, number>();
  for (const p of split) {
    const group = confirmed.has(p.miesiac) ? p.miesiac : 0;
    grouped.set(group, (grouped.get(group) ?? 0) + Math.round(p.brutto * 100));
  }
  const arturShare = [...grouped.values()].reduce((s, cents) => s + Math.floor(cents / 2), 0) / 100;
  const shares = { artur: arturShare, damian: r2(prywatneRazem - arturShare) };
  const offsetCents = clearings.reduce((s, entry) => s + entry.signedCents, 0);
  const net = (Math.round(arturPaid * 100) - Math.round(shares.artur * 100) - offsetCents) / 100;
  const kto = Math.abs(net) < 0.01 ? "rozliczone" : net > 0 ? "damian_arturowi" : "artur_damianowi";

  return {
    liczba: split.length,
    kosztyRazem: r2(split.reduce((s, p) => s + p.brutto, 0)),
    arturPaid,
    damianPaid,
    firmaPaid,
    udzialArtura: shares.artur,
    udzialDamiana: shares.damian,
    net,
    kto,
    ile: Math.abs(net),
    rozliczoneZamkniete,
  };
}

/** Zdanie podsumowujące, kto komu oddaje. */
export function tekstSalda(saldo: Saldo5050, formatZl: (n: number) => string): string {
  if (saldo.kto === "rozliczone") return "Rozliczone — nikt nikomu nie oddaje.";
  if (saldo.kto === "damian_arturowi") return `Damian oddaje Arturowi: ${formatZl(saldo.ile)}`;
  return `Artur oddaje Damianowi: ${formatZl(saldo.ile)}`;
}

export function tekstRozliczeniaMiesiaca(lock: MonthLock | undefined, saldo: Saldo5050, formatZl: (n: number) => string): string {
  if (!lock?.locked) return tekstSalda(saldo, formatZl);
  const saved = lock.saldo5050;
  if (!saved || saved.kto === "rozliczone") return "Rozliczenie 50/50 zamknięte. Brak przelewu do wykonania.";
  const transfer = saved.kto === "damian_arturowi" ? "Damian oddał Arturowi" : "Artur oddał Damianowi";
  return `Rozliczenie 50/50 zamknięte. ${transfer} ${formatZl(saved.ile)}.`;
}

/** Alternate odd cents in a stable order so the detail rows reconcile with the total. */
export function allocateShares(rows: Pozycja5050[], clearings: readonly PartnerClearing[] = []) {
  const confirmed = new Set(clearings.map(c => c.month));
  const allocated = new Map<Pozycja5050, ReturnType<typeof splitPrivateCost>>();
  const carry = new Map<string, number>();
  for (const row of [...rows].sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id))) {
    if (!isPrivateSplit(row)) continue;
    const group = row.zamknietyMiesiac || confirmed.has(row.miesiac) ? String(row.miesiac) : "open";
    const previous = carry.get(group) ?? 0;
    const cents = Math.round(row.brutto * 100);
    const artur = Math.floor((cents + previous) / 2);
    allocated.set(row, { artur: artur / 100, damian: (cents - artur) / 100 });
    carry.set(group, (cents + previous) % 2);
  }
  return allocated;
}

/** Co dana pozycja oznacza dla drugiej osoby (udział 50%). */
export function udzialDrugiej(p: Pozycja5050, shares = splitPrivateCost(p.brutto)): { tekst: string; kwota: number } {
  if (p.paidBy === "Firma") return { tekst: "Firma — bez prywatnego rozliczenia", kwota: 0 };
  if (!isPrivateSplit(p)) return { tekst: "poza 50/50", kwota: 0 };
  if (p.zamknietyMiesiac) return { tekst: "Udział rozliczony", kwota: p.paidBy === "Artur" ? shares.damian : shares.artur };
  if (p.paidBy === "Artur") return { tekst: "Udział Damiana", kwota: shares.damian };
  return { tekst: "Udział Artura", kwota: shares.artur };
}
