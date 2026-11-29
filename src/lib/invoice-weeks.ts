import { getWeeksOfMonth, findBestWeekForRange } from "./dates";
import type { FakturaWeek, MiesiącId } from "./types";
import { orderAndNumberInvoiceSlots } from "./invoice-ordering";
import { splitMonthInvoiceKinds } from "./invoice-premium";

function isValidWeekIndex(value: unknown, weekCount: number): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) < weekCount;
}

/**
 * Zwraca tydzień faktury z zachowaniem zgodności ze starymi danymi, w których
 * tydzień wynikał wyłącznie z pozycji rekordu w tablicy.
 */
export function getInvoiceWeekIndex(
  invoice: FakturaWeek,
  arrayIndex: number,
  miesiac: MiesiącId
): number {
  const weeks = getWeeksOfMonth(miesiac);
  if (isValidWeekIndex(invoice.weekIndex, weeks.length)) return invoice.weekIndex;

  // Stare rekordy bazowe były zapisane dokładnie w kolejności tygodni.
  if (arrayIndex >= 0 && arrayIndex < weeks.length) return arrayIndex;

  const od = invoice.customRange?.od ?? invoice.pdfImport?.zakresOd;
  const do_ = invoice.customRange?.do ?? invoice.pdfImport?.zakresDo;
  if (od && do_) {
    const matched = findBestWeekForRange(weeks, od, do_);
    if (matched >= 0) return matched;
  }

  return Math.max(0, weeks.length - 1);
}

/**
 * Normalizuje miesiąc do modelu "wiele faktur na jeden tydzień" i dodaje
 * brakujące puste wiersze kalendarzowe. Nie scala wpisów o tych samych datach.
 */
export function normalizeMonthInvoices(
  savedInvoices: FakturaWeek[] | undefined,
  miesiac: MiesiącId
): FakturaWeek[] {
  const weeks = getWeeksOfMonth(miesiac);
  const { regularInvoices, premiumInvoices } = splitMonthInvoiceKinds(
    savedInvoices ?? [],
    miesiac
  );
  const usedIds = new Set(premiumInvoices.map(invoice => invoice.id));

  const normalized = regularInvoices.map((invoice, arrayIndex) => {
    const weekIndex = getInvoiceWeekIndex(invoice, arrayIndex, miesiac);
    const customRange = invoice.customRange ?? null;
    const baseId = invoice.id || `w${miesiac}-${weekIndex}-legacy-${arrayIndex}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
    usedIds.add(id);

    return {
      ...invoice,
      id,
      weekIndex,
      customRange,
      label: invoice.label,
      __order: arrayIndex,
    };
  });

  for (let weekIndex = 0; weekIndex < weeks.length; weekIndex++) {
    if (normalized.some((invoice) => invoice.weekIndex === weekIndex)) continue;

    let id = `w${miesiac}-${weekIndex}`;
    let suffix = 2;
    while (usedIds.has(id)) id = `w${miesiac}-${weekIndex}-${suffix++}`;
    usedIds.add(id);
    normalized.push({
      id,
      weekIndex,
      label: "",
      kwota: 0,
      customRange: null,
      __order: Number.MAX_SAFE_INTEGER,
    });
  }

  const regularNormalized = orderAndNumberInvoiceSlots(
    normalized.map((invoice) => ({
      ...invoice,
      empty: isEmptyInvoiceSlot(invoice),
      sourceOrder: invoice.__order,
    }))
  ).map(({ __order, empty, sourceOrder, displayLabel, ...invoice }) => {
      void __order;
      void empty;
      void sourceOrder;
      return { ...invoice, label: displayLabel };
    });

  return [...regularNormalized, ...premiumInvoices];
}

export function isEmptyInvoiceSlot(invoice: FakturaWeek): boolean {
  if (invoice.rodzaj === "premiowana") return false;
  return !invoice.pdfImport
    && Number(invoice.kwota ?? 0) === 0
    && Number(invoice.premiowanaKwotaNetto ?? 0) === 0;
}

export function createAdditionalInvoiceId(miesiac: MiesiącId, weekIndex: number): string {
  const unique = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `w${miesiac}-${weekIndex}-${unique}`;
}
