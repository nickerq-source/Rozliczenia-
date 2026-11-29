import type { FakturaWeek, MiesiącId, PDFImportAudit, PDFImportData, PDFImportDiagnosticRow, PDFImportFilter, PDFManualAddition, PDFRecordOverride, WorkspaceData } from "./types";
import { KIEROWCA, TYP_TRANSPORTU, VAT } from "./config";
import { ROK } from "./dates";
import { matchesInvoiceDriver, sharedInvoiceDrivers } from "./driver-identity";
import { applyInvoiceCorrection, checkInvoiceDocument, invoiceDate, orderKey, settleInvoiceRows, sumMoney } from "./invoice-settlement";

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

export function invoiceDriverGroups(preview: InvoicePreview) {
  return (preview.filters?.driverNames ?? []).map(driverName => {
    const belongs = (name: string) => matchesInvoiceDriver(name, { driverName });
    const rows = (preview.includedRows ?? []).filter(row => belongs(row.driverName));
    const additions = (preview.dodatkiReczne ?? []).filter(a => a.addToInvoice && belongs(a.driverName));
    return { driverName, rows, additions, net: sumMoney([...rows.map(row => row.cost), ...additions.map(a => a.netto)]) };
  });
}

export function recalculateInvoiceImport(base: InvoicePreview, params: {
  dateFrom: string | null; dateTo: string | null; overrides: PDFRecordOverride[];
  manualDateRangeSelected: boolean; comment: string; additions: PDFManualAddition[];
}): InvoicePreview {
  const sourceRows = invoiceSourceRows(base);
  if (!sourceRows.length) return base;
  const result = settleInvoiceRows(sourceRows, {
    driverName: base.filters?.driverName || KIEROWCA, driverNames: base.filters?.driverNames, driverPolicy: base.filters?.driverPolicy, vehicleType: base.filters?.vehicleType || TYP_TRANSPORTU,
    dateFrom: params.dateFrom, dateTo: params.dateTo, settlementVehicleMode: "none", settlementVehiclePlate: null,
  }, params.overrides, base.vatRate ?? VAT);
  const additions = params.additions.filter(addition => addition.addToInvoice);
  const manualAdditionsNetto = sumMoney(additions.map(addition => addition.netto));
  const manualAdditionsBrutto = sumMoney(additions.map(addition => addition.brutto));
  const totalNetto = sumMoney([result.netto, manualAdditionsNetto]);
  const totalBrutto = sumMoney([result.brutto, manualAdditionsBrutto]);
  return { ...base, ...result, recordOverrides: params.overrides,
    invoiceImportDateFrom: params.dateFrom, invoiceImportDateTo: params.dateTo, manualDateRangeSelected: params.manualDateRangeSelected,
    settlementVehicleMode: "none", settlementVehiclePlate: null, komentarz: params.comment, dodatkiReczne: params.additions,
    courseNetto: result.netto, courseBrutto: result.brutto, manualAdditionsNetto, manualAdditionsBrutto, totalNetto, totalBrutto,
    netto: totalNetto, brutto: totalBrutto,
    documentCheck: base.documentCheck ? checkInvoiceDocument(sourceRows.map(row => applyInvoiceCorrection(row, params.overrides)),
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
  return !!number && number === saved.numerFaktury &&
    (saved.invoiceImportDateFrom ?? saved.filters?.dateFrom ?? saved.zakresOd) === (preview.invoiceImportDateFrom ?? preview.filters?.dateFrom ?? preview.zakresOd) &&
    (saved.invoiceImportDateTo ?? saved.filters?.dateTo ?? saved.zakresDo) === (preview.invoiceImportDateTo ?? preview.filters?.dateTo ?? preview.zakresDo);
}

/** Same date range is NOT identity: a main invoice and supplement may coexist. */
export function findInvoiceImportConflict(invoices: FakturaWeek[], number: string | null, preview: InvoicePreview, ignoreId?: string) {
  const keys = new Set((preview.includedRows ?? []).map(row => orderKey(row.orderNumber)));
  return invoices.find(invoice => {
    const saved = invoice.pdfImport;
    if (!saved || invoice.id === ignoreId) return false;
    return sameInvoiceDocumentRange(saved, number, preview) || (saved.pozycjeUwzglednione ?? []).some(row => keys.has(orderKey(row.orderNumber)));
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
  if (preview.filters?.driverPolicy === "shared-fleet" && preview.dodatkiReczne?.some(a => a.addToInvoice && !matchesInvoiceDriver(a.driverName, sharedInvoiceDrivers()))) {
    return "Każdy doliczony dodatek musi być przypisany do Żeni lub Rafała.";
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
