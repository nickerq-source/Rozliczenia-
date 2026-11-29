import type {
  FakturaWeek,
  FakturaZlecenLog,
  PDFImportData,
  PDFImportDiagnosticRow,
  ZlecenieLog,
} from "./types";
import { applyInvoiceCorrection, isAdditionalInvoiceRow, orderKey, settleInvoiceRows } from "./invoice-settlement";

import { ARTUR, ARTUR_OLD, NEW_ROSTER_MONTH, RAFAL, ZENIA } from "./logistyk-auta";
import { ARTUR_INVOICE_NAME, fleetDriverKey, FLEET_DRIVERS } from "./driver-identity";
type AutomaticDriver = { plate: string; kierowca: string };

function normalize(value: string | undefined | null): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function resolveAuto(row: PDFImportDiagnosticRow, month: number): AutomaticDriver | null {
  const artur = month >= NEW_ROSTER_MONTH ? ARTUR : ARTUR_OLD;
  const name = fleetDriverKey(row.driverName);
  if (name === FLEET_DRIVERS[0]) return ZENIA;
  if (name === FLEET_DRIVERS[1]) return month >= NEW_ROSTER_MONTH ? RAFAL : null;
  if (name === ARTUR_INVOICE_NAME) return artur;
  if (row.source) return null;
  const driver = normalize(row.driverName);
  const route = normalize(row.route);

  if (driver.includes("YEVHENII") && driver.includes("PITIANIN")) return ZENIA;
  if (driver.includes("ARTUR") && driver.includes("SZADY")) return artur;

  // Parser starszych PDF-ów potrafił przesunąć fragment trasy do nazwiska,
  // np. "SZADY KRAKÓW" przy trasie "KRAKÓW ARTUR".
  if (driver.startsWith("SZADY ") && /(^| )ARTUR($| )/.test(route)) return artur;

  return null;
}

function inSelectedRange(pdf: PDFImportData, date: string): boolean {
  const from = pdf.filters?.dateFrom ?? pdf.invoiceImportDateFrom ?? pdf.zakresOd;
  const to = pdf.filters?.dateTo ?? pdf.invoiceImportDateTo ?? pdf.zakresDo;
  return (!from || date >= from) && (!to || date <= to);
}

function automaticId(invoiceId: string, row: PDFImportDiagnosticRow): string {
  const orderNumber = orderKey(row.orderNumber).replace(/[^A-Z0-9]/g, "");
  return orderNumber
    ? `pdf:${orderNumber}`
    : `pdf:${invoiceId}:${row.date}:${Math.round(Number(row.cost) * 100)}`;
}

function isDateOnlyNote(value: string): boolean {
  return /^\d{1,2}[./-]\d{1,2}[.,]?(?:\s*[-–—,])?$/.test(value.trim());
}

function isDriverIdentityOnly(value: string, row: PDFImportDiagnosticRow): boolean {
  const noteTokens = normalize(value).split(" ").filter(Boolean);
  if (noteTokens.length === 0) return true;
  const identity = new Set(
    normalize(`${row.driverName} YEVHENII PITIANIN ARTUR SZADY`).split(" ").filter(Boolean)
  );
  return noteTokens.every((token) => identity.has(token));
}

function addonExclusionReason(row: PDFImportDiagnosticRow): string | null {
  const text = normalize(
    `${row.notes ?? ""} ${row.additionalDescription ?? ""} ${row.rawText ?? ""}`
  );
  const hasAddon = /\bDODATEK\b/.test(text);
  const hasSunday = /\bNIEDZIEL[A-Z]*\b/.test(text);
  const hasMandate = /\bMANDAT[A-Z]*\b/.test(text);
  if (hasMandate) return "Opis zawiera słowo „mandat” — to rozliczenie, nie zlecenie";
  if (hasAddon && hasSunday) return "Opis zawiera słowa „dodatek” i „niedziela”";
  if (hasAddon) return "Opis zawiera słowo „dodatek”";
  if (hasSunday) return "Opis zawiera odmianę słowa „niedziela”";
  return null;
}

function buildAutomaticOrder(
  sourceInvoiceId: string,
  sourceFileName: string | undefined,
  row: PDFImportDiagnosticRow,
  auto: AutomaticDriver
): ZlecenieLog {
  const notes = String(row.notes ?? "").trim();
  const fullDescription = String(row.additionalDescription ?? "").trim();
  const usableNotes = !isDateOnlyNote(notes) && !isDriverIdentityOnly(notes, row) ? notes : "";
  const orderLabel = row.orderNumber ? `Zlecenie ${row.orderNumber}` : "Zlecenie z faktury";

  return {
    id: automaticId(sourceInvoiceId, row),
    data: row.date ?? "",
    plate: auto.plate,
    kierowca: auto.kierowca,
    wartoscNetto: Math.round(Number(row.cost) * 100) / 100,
    opis: fullDescription || usableNotes || orderLabel,
    source: "pdf",
    sourceInvoiceId,
    sourceOrderNumber: row.orderNumber || undefined,
    sourceNotes: notes || undefined,
    sourceDescription: fullDescription || undefined,
    sourceFileName,
  };
}

export interface AutomaticLogisticsOrdersResult {
  included: ZlecenieLog[];
  excluded: ZlecenieLog[];
}

function isOrderRow(row: PDFImportDiagnosticRow): boolean {
  if (row.source || row.orderKind) return isAdditionalInvoiceRow(row);
  const notes = String(row.notes ?? "").trim();
  const description = String(row.additionalDescription ?? "").trim();
  return row.isAdditional === true || notes.length > 0 || description.length > 0;
}

function registerOrder(
  includedById: Map<string, ZlecenieLog>,
  excludedById: Map<string, ZlecenieLog>,
  sourceInvoiceId: string,
  sourceFileName: string | undefined,
  row: PDFImportDiagnosticRow,
  auto: AutomaticDriver,
  manualReason?: string
) {
  const order = buildAutomaticOrder(sourceInvoiceId, sourceFileName, row, auto);
  const exclusionReason = manualReason || (row.needsReview ? "Odczyt PDF wymaga sprawdzenia" : addonExclusionReason(row));
  if (exclusionReason) {
    excludedById.set(order.id, { ...order, sourceExclusionReason: exclusionReason });
    includedById.delete(order.id);
  } else if (!excludedById.has(order.id)) {
    includedById.set(order.id, order);
  }
}

/** Shared sales and Artur's logistics-only rows; Damian has dedicated invoices. */
export function extractAutomaticLogisticsOrderResult(
  invoices: FakturaWeek[],
  dedicatedInvoices: FakturaZlecenLog[] = [],
  settlementMonth?: number
): AutomaticLogisticsOrdersResult {
  const includedById = new Map<string, ZlecenieLog>();
  const excludedById = new Map<string, ZlecenieLog>();

  for (const invoice of invoices) {
    const pdf = invoice.pdfImport;
    if (!pdf) continue;
    const overrides = pdf.recordOverrides ?? [];
    // The saved list is authoritative, including an explicitly empty list.
    const booked = pdf.pozycjeUwzglednione ?? (pdf.sourceRows && pdf.filters
      ? settleInvoiceRows(pdf.sourceRows, pdf.filters, overrides).includedRows : []);
    const bookedOrders = new Map(booked.filter(isAdditionalInvoiceRow)
      .map(r => [orderKey(r.orderNumber), r]));
    const fallbackRows = settlementMonth !== undefined && settlementMonth >= NEW_ROSTER_MONTH
      ? [...booked, ...(pdf.pozycjeOdrzucone ?? [])] : booked;
    for (const original of (pdf.sourceRows?.length ? pdf.sourceRows : fallbackRows)) {
      const corrected = applyInvoiceCorrection(original, overrides);
      const month = settlementMonth ?? Number(corrected.date?.slice(5, 7));
      const auto = resolveAuto(corrected, month);
      const key = orderKey(corrected.orderNumber);
      const isCompanyDriver = auto === ZENIA || auto === RAFAL;
      const sale = isCompanyDriver ? bookedOrders.get(key) : undefined;
      const row = sale ?? corrected;
      const override = overrides.find(item => orderKey(item.transportOrderId) === key);
      const date = row.date ?? "";
      const amount = Number(row.cost);
      if (!isOrderRow(row) || !date || !Number.isFinite(amount) || amount <= 0 || !auto) continue;
      if (!inSelectedRange(pdf, date)) continue;
      const typeMismatch = row.source && pdf.filters?.vehicleType && row.vehicleType !== pdf.filters.vehicleType;
      if (isCompanyDriver && (!sale || !(pdf.netto > 0)) && !typeMismatch && !row.needsReview && override?.includeInSettlement !== false) continue;

      registerOrder(
        includedById,
        excludedById,
        invoice.id,
        pdf.nazwaPliku,
        row,
        auto,
        override && !override.includeInSettlement ? override.exclusionReason || "Ręcznie wykluczono"
          : typeMismatch ? "Inny typ transportu niż wybrany w rozliczeniu PDF" : undefined
      );
    }
  }

  for (const invoice of dedicatedInvoices) {
    const auto = { plate: invoice.plate, kierowca: invoice.kierowca };
    for (const original of invoice.pdfImport.sourceRows ?? []) {
      const row = applyInvoiceCorrection(original, invoice.pdfImport.recordOverrides ?? []);
      const override = invoice.pdfImport.recordOverrides?.find(item => orderKey(item.transportOrderId) === orderKey(row.orderNumber));
      const date = row.date ?? "";
      const amount = Number(row.cost);
      if (!isOrderRow(row) || !date || !Number.isFinite(amount) || amount <= 0) continue;
      if (!inSelectedRange(invoice.pdfImport, date)) continue;

      registerOrder(
        includedById,
        excludedById,
        invoice.id,
        invoice.nazwaPliku,
        row,
        auto,
        override && !override.includeInSettlement ? override.exclusionReason || "Ręcznie wykluczono" : undefined
      );
    }
  }

  const sortOrders = (orders: ZlecenieLog[]) => orders.sort(
    (a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id)
  );
  return {
    included: sortOrders([...includedById.values()]),
    excluded: sortOrders([...excludedById.values()]),
  };
}

export function extractAutomaticLogisticsOrders(
  invoices: FakturaWeek[],
  dedicatedInvoices: FakturaZlecenLog[] = []
): ZlecenieLog[] {
  return extractAutomaticLogisticsOrderResult(invoices, dedicatedInvoices).included;
}

function duplicateKey(order: ZlecenieLog): string {
  return `${normalize(order.kierowca)}|${order.plate}|${order.data}|${Math.round(Number(order.wartoscNetto) * 100)}`;
}

/**
 * Usuwa z obliczeń stare ręczne kopie pozycji, które są już pobierane z PDF.
 * Licznik kluczy obsługuje kilka zleceń tego samego dnia za tę samą kwotę.
 */
export function splitManualOrderDuplicates(
  manual: ZlecenieLog[],
  automatic: ZlecenieLog[]
): { included: ZlecenieLog[]; duplicates: ZlecenieLog[] } {
  const available = new Map<string, number>();
  for (const order of automatic) {
    const key = duplicateKey(order);
    available.set(key, (available.get(key) ?? 0) + 1);
  }

  const included: ZlecenieLog[] = [];
  const duplicates: ZlecenieLog[] = [];
  for (const order of manual) {
    const key = duplicateKey(order);
    const count = available.get(key) ?? 0;
    if (count > 0) {
      available.set(key, count - 1);
      duplicates.push(order);
    } else {
      included.push(order);
    }
  }

  return { included, duplicates };
}
