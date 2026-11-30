import type {
  FakturaWeek,
  FakturaZlecenLog,
  PDFImportData,
  PDFImportDiagnosticRow,
  ZlecenieLog,
} from "./types";
import { applyInvoiceCorrection, invoiceRowKey, isAdditionalInvoiceRow, orderKey, resolveInvoiceOverrides, settleInvoiceRows } from "./invoice-settlement";

import { ARTUR, ARTUR_OLD, NEW_ROSTER_MONTH, RAFAL, rafalForPeriod, ZENIA } from "./logistyk-auta";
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
  if (name === FLEET_DRIVERS[1]) return rafalForPeriod(month);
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
  const number = orderKey(row.orderNumber).replace(/[^A-Z0-9]/g, "");
  return number ? `pdf:${number}` : `pdf:${invoiceId}:${row.date}:${Math.round(Number(row.cost) * 100)}`;
}

function documentDecisions(pdf: PDFImportData) {
  const rows = pdf.sourceRows?.length ? pdf.sourceRows : [...(pdf.pozycjeUwzglednione ?? []), ...(pdf.pozycjeOdrzucone ?? []), ...(pdf.reviewRows ?? [])];
  return resolveInvoiceOverrides(rows, pdf.recordOverrides ?? []);
}
const ambiguousReason = "Niejednoznaczny historyczny numer zlecenia. Sprawdź pozycję w dokumencie.";

/** A transport order follows its driver across documents and roster/plate changes. */
export function logisticsOrderKey(order: ZlecenieLog): string | undefined {
  const number = invoiceRowKey(order.sourceOrderNumber ?? "");
  return number ? JSON.stringify([normalize(order.kierowca), number]) : undefined;
}

export function documentOrderKey(order: ZlecenieLog): string {
  return JSON.stringify([order.sourceInvoiceId, logisticsOrderKey(order) ?? order.id]);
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
  const documentKey = documentOrderKey(order);
  const exclusionReason = manualReason || (row.needsReview ? "Odczyt PDF wymaga sprawdzenia" : addonExclusionReason(row));
  if (exclusionReason) {
    excludedById.set(documentKey, { ...order, sourceExclusionReason: exclusionReason });
    includedById.delete(documentKey);
  } else if (!excludedById.has(documentKey)) {
    includedById.set(documentKey, order);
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
    const { overrides, ambiguousKeys } = documentDecisions(pdf);
    // The saved list is authoritative, including an explicitly empty list.
    const booked = pdf.pozycjeUwzglednione ?? (pdf.sourceRows && pdf.filters
      ? settleInvoiceRows(pdf.sourceRows, pdf.filters, pdf.recordOverrides).includedRows : []);
    const bookedOrders = new Map(booked.filter(isAdditionalInvoiceRow)
      .map(r => [invoiceRowKey(r.orderNumber), r]));
    const fallbackRows = settlementMonth !== undefined && settlementMonth >= NEW_ROSTER_MONTH
      ? [...booked, ...(pdf.pozycjeOdrzucone ?? [])] : booked;
    for (const original of (pdf.sourceRows?.length ? pdf.sourceRows : fallbackRows)) {
      const corrected = applyInvoiceCorrection(original, overrides);
      const month = settlementMonth ?? Number(corrected.date?.slice(5, 7));
      const auto = resolveAuto(corrected, month);
      const key = invoiceRowKey(corrected.orderNumber);
      const isCompanyDriver = auto === ZENIA || auto?.kierowca === RAFAL.kierowca;
      const sale = isCompanyDriver ? bookedOrders.get(key) : undefined;
      const row = sale ?? corrected;
      const override = overrides.find(item => invoiceRowKey(item.transportOrderId) === key);
      const date = row.date ?? "";
      const amount = Number(row.cost);
      if (!isOrderRow(row) || !date || !Number.isFinite(amount) || amount <= 0 || !auto) continue;
      if (!inSelectedRange(pdf, date)) continue;
      const typeMismatch = row.source && pdf.filters?.vehicleType && row.vehicleType !== pdf.filters.vehicleType;
      if (isCompanyDriver && (!sale || !(pdf.netto > 0)) && !typeMismatch && !row.needsReview && !ambiguousKeys.has(key) && override?.includeInSettlement !== false) continue;

      registerOrder(
        includedById,
        excludedById,
        invoice.id,
        pdf.nazwaPliku,
        row,
        auto,
        ambiguousKeys.has(key) ? ambiguousReason : override && !override.includeInSettlement ? override.exclusionReason || "Ręcznie wykluczono"
          : typeMismatch ? "Inny typ transportu niż wybrany w rozliczeniu PDF" : undefined
      );
    }
  }

  for (const invoice of dedicatedInvoices) {
    const auto = { plate: invoice.plate, kierowca: invoice.kierowca };
    const { overrides, ambiguousKeys } = documentDecisions(invoice.pdfImport);
    for (const original of invoice.pdfImport.sourceRows ?? []) {
      const row = applyInvoiceCorrection(original, overrides);
      const override = overrides.find(item => invoiceRowKey(item.transportOrderId) === invoiceRowKey(row.orderNumber));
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
        ambiguousKeys.has(invoiceRowKey(row.orderNumber)) ? ambiguousReason :
          override && !override.includeInSettlement ? override.exclusionReason || "Ręcznie wykluczono" : undefined
      );
    }
  }

  const sortOrders = (orders: ZlecenieLog[]) => orders.sort(
    (a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id)
  );
  // Apply exclusions within a document first. Only accepted rows compete across documents.
  const accepted = new Map<string, ZlecenieLog>();
  for (const order of includedById.values()) {
    const key = logisticsOrderKey(order) ?? order.id;
    if (!accepted.has(key)) accepted.set(key, order);
  }
  return {
    included: sortOrders([...accepted.values()]),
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
  const linked = new Set(manual.map(logisticsOrderKey).filter(k => k !== undefined));
  const seen = new Set<string>();
  const available = new Map<string, number>();
  for (const order of automatic) {
    const number = logisticsOrderKey(order);
    if (number) seen.add(number);
    // Reserve exact matches before matching anonymous legacy copies by date and amount.
    if (number && linked.has(number)) continue;
    const key = duplicateKey(order);
    available.set(key, (available.get(key) ?? 0) + 1);
  }

  const included: ZlecenieLog[] = [];
  const duplicates: ZlecenieLog[] = [];
  for (const order of manual) {
    const number = logisticsOrderKey(order);
    if (number) {
      (seen.has(number) ? duplicates : included).push(order);
      seen.add(number);
      continue;
    }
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
