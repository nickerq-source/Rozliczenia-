import type { FakturaWeek, MiesiącId, PDFImportAudit, PDFImportData, PDFImportDiagnosticRow, PDFImportFilter, PDFManualAddition, PDFRecordOverride, WorkspaceData } from "./types";
import { KIEROWCA, TYP_TRANSPORTU, VAT } from "./config";
import { ROK } from "./dates";
import { matchesInvoiceDriver, sharedInvoiceDrivers } from "./driver-identity";
import { applyInvoiceCorrection, checkInvoiceDocument, INVOICE_PARSER_VERSION, invoiceDate, invoiceRowKey, orderKey, resolveInvoiceOverrides, settleInvoiceRows, sumMoney } from "./invoice-settlement";

export interface InvoicePreview extends PDFImportAudit {
  filters?: PDFImportFilter;
  ileKolek: number; ileZlecen?: number;
  kolkaNetto?: number; kolkaBrutto?: number; zleceniaNetto?: number; zleceniaBrutto?: number;
  sumaKm: number; netto: number; brutto: number; sredniaKm: number; sredniaNetto: number; sredniaBrutto: number;
  zakresOd: string | null; zakresDo: string | null;
  includedRows?: PDFImportDiagnosticRow[]; rejectedRows?: PDFImportDiagnosticRow[]; sourceRows?: PDFImportDiagnosticRow[];
  recordOverrides?: PDFRecordOverride[];
  invoiceImportDateFrom?: string | null; invoiceImportDateTo?: string | null; manualDateRangeSelected?: boolean;
  komentarz?: string; dodatkiReczne?: PDFManualAddition[];
  courseNetto?: number; courseBrutto?: number; manualAdditionsNetto?: number; manualAdditionsBrutto?: number;
  totalNetto?: number; totalBrutto?: number;
  vehicleAssignmentRules?: unknown[]; settlementVehiclePlate?: string | null; settlementVehicleMode?: "none" | "plate";
}

export function invoiceSourceRows(base: InvoicePreview): PDFImportDiagnosticRow[] {
  return base.sourceRows?.length ? base.sourceRows : [...(base.includedRows ?? []), ...(base.rejectedRows ?? []), ...(base.reviewRows ?? [])];
}

export function additionInInvoiceRange(date: string, from?: string | null, to?: string | null): boolean {
  return !!invoiceDate(date) && (!from || date >= from) && (!to || date <= to);
}

export function invoiceDriverGroups(preview: InvoicePreview, mode: "draft" | "booked" = "draft") {
  return (preview.filters?.driverNames ?? []).map(driverName => {
    const belongs = (name: string) => matchesInvoiceDriver(name, { driverName });
    const rows = (preview.includedRows ?? []).filter(row => belongs(row.driverName));
    const additions = (preview.dodatkiReczne ?? []).filter(a => a.addToInvoice && belongs(a.driverName) &&
      (mode === "booked" || additionInInvoiceRange(a.date, preview.invoiceImportDateFrom ?? preview.filters?.dateFrom ?? preview.zakresOd,
        preview.invoiceImportDateTo ?? preview.filters?.dateTo ?? preview.zakresDo)));
    return { driverName, rows, additions, net: sumMoney([...rows.map(row => row.cost), ...additions.map(a => a.netto)]) };
  });
}

export function recalculateInvoiceImport(base: InvoicePreview, params: {
  dateFrom: string | null; dateTo: string | null; overrides: PDFRecordOverride[];
  manualDateRangeSelected: boolean; comment: string; additions: PDFManualAddition[];
}): InvoicePreview {
  const sourceRows = invoiceSourceRows(base);
  if (!sourceRows.length) return base;
  // This recalculation is for company sales only (including server-side workspace saves).
  // Driver selection narrows the fleet; it never changes who can generate sales.
  const driverName = base.filters?.driverName || KIEROWCA;
  const result = settleInvoiceRows(sourceRows, {
    driverName, driverNames: base.filters?.driverNames?.length ? base.filters.driverNames : [driverName],
    driverPolicy: "shared-fleet", vehicleType: base.filters?.vehicleType || TYP_TRANSPORTU,
    dateFrom: params.dateFrom, dateTo: params.dateTo, settlementVehicleMode: "none", settlementVehiclePlate: null,
  }, params.overrides, base.vatRate ?? VAT);
  const additions = params.additions.filter(a => a.addToInvoice && additionInInvoiceRange(a.date,
    params.dateFrom ?? result.zakresOd, params.dateTo ?? result.zakresDo));
  const manualAdditionsNetto = sumMoney(additions.map(addition => addition.netto));
  const manualAdditionsBrutto = sumMoney(additions.map(addition => addition.brutto));
  const totalNetto = sumMoney([result.netto, manualAdditionsNetto]);
  const totalBrutto = sumMoney([result.brutto, manualAdditionsBrutto]);
  const decisions = resolveInvoiceOverrides(sourceRows, params.overrides);
  return { ...base, ...result, recordOverrides: decisions.ambiguousKeys.size ? params.overrides : decisions.overrides,
    invoiceImportDateFrom: params.dateFrom, invoiceImportDateTo: params.dateTo, manualDateRangeSelected: params.manualDateRangeSelected,
    settlementVehicleMode: "none", settlementVehiclePlate: null, komentarz: params.comment, dodatkiReczne: params.additions,
    courseNetto: result.netto, courseBrutto: result.brutto, manualAdditionsNetto, manualAdditionsBrutto, totalNetto, totalBrutto,
    netto: totalNetto, brutto: totalBrutto,
    documentCheck: base.documentCheck ? checkInvoiceDocument(sourceRows.map(row => applyInvoiceCorrection(row, decisions.overrides)),
      base.documentCheck.declaredNetCents, base.documentCheck.warnings) : undefined };
}

export function savedInvoicePreview(saved: PDFImportData): InvoicePreview {
  return { ...saved, includedRows: saved.pozycjeUwzglednione, rejectedRows: saved.pozycjeOdrzucone };
}

export function saveInvoicePreview(preview: InvoicePreview, name: string, number: string | null): PDFImportData {
  const { includedRows, rejectedRows, vehicleAssignmentRules: _legacyRules, ...rest } = preview;
  void _legacyRules;
  return { ...rest, nazwaPliku: name, numerFaktury: number, pozycjeUwzglednione: includedRows, pozycjeOdrzucone: rejectedRows };
}

export function sameInvoiceDocumentRange(saved: PDFImportData, number: string | null, preview: InvoicePreview): boolean {
  return sameKnownInvoiceNumber(saved, number) &&
    (saved.invoiceImportDateFrom ?? saved.filters?.dateFrom ?? saved.zakresOd) === (preview.invoiceImportDateFrom ?? preview.filters?.dateFrom ?? preview.zakresOd) &&
    (saved.invoiceImportDateTo ?? saved.filters?.dateTo ?? saved.zakresDo) === (preview.invoiceImportDateTo ?? preview.filters?.dateTo ?? preview.zakresDo);
}

export function sameKnownInvoiceNumber(saved: PDFImportData, number: string | null): boolean {
  return !!number?.trim() && number === saved.numerFaktury;
}

export function restoreInvoiceEdits(preview: InvoicePreview, saved: PDFImportData | undefined, number: string | null) {
  if (!saved || !sameKnownInvoiceNumber(saved, number)) return preview;
  return recalculateInvoiceImport(preview, {
    dateFrom: preview.filters?.dateFrom ?? null, dateTo: preview.filters?.dateTo ?? null,
    overrides: saved.recordOverrides ?? [], manualDateRangeSelected: !!preview.manualDateRangeSelected,
    comment: saved.komentarz ?? "", additions: saved.dodatkiReczne ?? [],
  });
}

/** Same date range is NOT identity: a main invoice and supplement may coexist. */
export function findInvoiceImportConflict(invoices: FakturaWeek[], number: string | null, preview: InvoicePreview, ignoreId?: string) {
  const keys = new Set((preview.includedRows ?? []).map(row => invoiceRowKey(row.orderNumber)));
  // Historical rows without a suffix cannot disambiguate a route and a supplement.
  const bases = new Set([...keys].map(orderKey));
  return invoices.find(invoice => {
    const saved = invoice.pdfImport;
    if (!saved || invoice.id === ignoreId) return false;
    return sameInvoiceDocumentRange(saved, number, preview) || (saved.pozycjeUwzglednione ?? []).some(row => {
      const key = invoiceRowKey(row.orderNumber), base = orderKey(key);
      return keys.has(key) || keys.has(base) || (base === key && bases.has(base));
    });
  });
}

export function findWorkspaceInvoiceConflict(months: WorkspaceData["miesiace"], month: MiesiącId,
  number: string | null, preview: InvoicePreview, ignoreId?: string) {
  for (const [key, other] of Object.entries(months)) {
    const invoice = findInvoiceImportConflict(other?.faktury ?? [], number, preview, Number(key) === month ? ignoreId : undefined);
    if (invoice) return { month: Number(key), invoice };
  }
}

export function invoiceReviewError(preview: InvoicePreview): string | null {
  const check = preview.documentCheck;
  if ((check?.differenceCents != null && check.differenceCents !== 0) ||
    (preview.parserVersion === INVOICE_PARSER_VERSION && !check?.matched)) {
    return "Nie uzgodniono sumy całego PDF. Sprawdź pozycje i sumę kontrolną albo wgraj kompletny dokument.";
  }
  if (preview.dodatkiReczne?.some(a => a.addToInvoice && !additionInInvoiceRange(a.date,
    preview.invoiceImportDateFrom ?? preview.filters?.dateFrom ?? preview.zakresOd,
    preview.invoiceImportDateTo ?? preview.filters?.dateTo ?? preview.zakresDo))) {
    return "Dodatek do faktury ma datę poza zakresem. Zmień zakres lub usuń ten dodatek przed zapisem.";
  }
  if (preview.includedRows?.some(row => !matchesInvoiceDriver(row.driverName, sharedInvoiceDrivers()))) {
    return "Do sprzedaży firmowej można wliczyć tylko pozycje Żeni i Rafała.";
  }
  if (preview.dodatkiReczne?.some(a => a.addToInvoice && !matchesInvoiceDriver(a.driverName, sharedInvoiceDrivers()))) {
    return "Każdy doliczony dodatek musi być przypisany do Żeni lub Rafała.";
  }
  if (preview.dodatkiReczne?.some(a => a.addToInvoice && preview.filters && !matchesInvoiceDriver(a.driverName, preview.filters))) {
    return "Kierowca doliczonego dodatku nie pasuje do wybranego filtra sprzedaży.";
  }
  if (preview.reviewRows?.length) return "Najpierw popraw lub wyklucz pozycje wymagające sprawdzenia.";
  if (!preview.includedRows?.length && !preview.dodatkiReczne?.some(a => a.addToInvoice)) return "Brak zaakceptowanych pozycji faktury.";
  return null;
}

export function invoiceImportError(months: WorkspaceData["miesiace"], month: MiesiącId,
  number: string | null, preview: InvoicePreview, ignoreId?: string): string | null {
  const review = invoiceReviewError(preview);
  if (review) return review;
  const conflict = findWorkspaceInvoiceConflict(months, month, number, preview, ignoreId);
  if (conflict) return `Te pozycje są już zapisane: ${conflict.invoice.label}, miesiąc ${conflict.month}. Otwórz istniejącą fakturę zamiast dodawać kopię.`;
  const from = invoiceDate(preview.zakresOd), to = invoiceDate(preview.zakresDo);
  const period = `${ROK}-${String(month).padStart(2, "0")}`;
  if (!from || !to || from > to || from.slice(0, 7) > period || to.slice(0, 7) < period) {
    return "Zakres rozliczanych pozycji nie pokrywa wybranego miesiąca. Zmień miesiąc lub zakres importu.";
  }
  return null;
}
