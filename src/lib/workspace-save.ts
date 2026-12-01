import { isDeepStrictEqual as equal } from "node:util";
import { preserveOwnerTransfers } from "./owner-transfers";
import { invoiceDate } from "./invoice-settlement";
import { validLeaveBook } from "./rafal-leave";
import { finalizePeriodLocks } from "./closed-periods";
import { domyslneDaneMiesiaca } from "./business-logic";
import { invoiceImportError, recalculateInvoiceImport, savedInvoicePreview } from "./invoice-import";
import { getFuelVehicles, recalculateWorkspaceFuelChains } from "./recalculate-fuel-chain";
import type { DaneMiesiaca, MiesiącId, WorkspaceData, WpisTankowania } from "./types";

export class WorkspaceSaveError extends Error {}

// A normal save is not an approval. Queue transitions require the revision-checked
// decision transaction so the audit, notification and financial result agree.
export function checkDecisionTransitions(current: WorkspaceData, candidate: WorkspaceData) {
  for (const [key, stored] of Object.entries(current.miesiace)) {
    const next = candidate.miesiace[Number(key) as MiesiącId];
    for (const row of stored?.tankowanie ?? []) {
      if (row.status !== "pending") continue;
      const entry = next?.tankowanie?.find(e => e.id === row.id);
      if (!entry || entry.status !== "pending" || entry.includeInReports !== row.includeInReports)
        throw new WorkspaceSaveError("Zmień status tankowania w kolejce zatwierdzania.");
    }
    for (const row of stored?.zgloszenia ?? []) {
      if (row.status !== "zgloszony") continue;
      if (next?.zgloszenia?.find(e => e.id === row.id)?.status !== row.status)
        throw new WorkspaceSaveError("Rozpatrz zgłoszenie dnia w kolejce zatwierdzania.");
    }
  }
}

// The browser recalculates these fields even on a save to a different month.
// Compare inputs, then retain the original closed ledger, including its derived values.
function fuelInputs(entry: WpisTankowania, defaultVehicle?: string) {
  const copy = { ...entry, isFullTank: entry.isFullTank ?? true, vehicleId: entry.vehicleId || defaultVehicle };
  for (const key of ["previousOdometerKm", "kmSinceLastFuel", "fuelBeforeRefuelLiters", "costPerKmGross",
    "costPerKmNet", "fuelConsumptionLPer100Km", "needsReview", "fuelStatus", "reviewReasons"] as const) delete copy[key];
  return copy;
}

function checkClosedMonth(month: MiesiącId, stored: DaneMiesiaca, next: DaneMiesiaca | undefined, defaultVehicle?: string) {
  const error = new WorkspaceSaveError(`Miesiąc ${month} jest zamknięty. Aby zmienić rozliczenie, najpierw odblokuj i zapisz miesiąc.`);
  if (!next) throw error;
  const { zamkniety: lock, tankowanie: fuel = [], ...ledger } = stored;
  const { zamkniety: nextLock, tankowanie: nextFuel = [], ...nextLedger } = next;
  // A previously queued browser save can predate the server's close confirmation.
  const comparedLock = nextLock?.locked && lock?.rozliczenie && !nextLock.rozliczenie
    ? { ...nextLock, rozliczenie: lock.rozliczenie } : nextLock;
  if (!equal(lock, comparedLock) && !(nextLock?.locked === false && nextLock.saldo5050 == null)) throw error;
  const defaults = domyslneDaneMiesiaca(month);
  if (!equal({ ...defaults, ...ledger }, { ...defaults, ...nextLedger })) throw error;
  const ids = new Set(fuel.map(entry => entry.id));
  const existing = nextFuel.filter(entry => ids.has(entry.id));
  if (!equal(fuel.map(entry => fuelInputs(entry, defaultVehicle)), existing.map(entry => fuelInputs(entry, defaultVehicle)))) throw error;
  const pending = nextFuel.filter(entry => !ids.has(entry.id));
  if (pending.some(entry => entry.status !== "pending" || !entry.id)) throw error;
  return { ...stored, zamkniety: comparedLock, tankowanie: [...fuel, ...pending] };
}

function checkChangedImports(current: WorkspaceData, proposed: WorkspaceData) {
  for (const [key, next] of Object.entries(proposed.miesiace)) {
    const month = Number(key) as MiesiącId;
    const previous = current.miesiace[month]?.faktury ?? [];
    const invoices = next?.faktury ?? [];
    if (equal(previous, invoices)) continue;
    const ids = new Set<string>();
    for (const invoice of invoices) {
      if (!invoice.pdfImport) continue;
      if (!invoice.id || ids.has(invoice.id)) throw new WorkspaceSaveError("Powtórzony lub brakujący identyfikator importu.");
      ids.add(invoice.id);
      const saved = invoice.pdfImport;
      if (equal(previous.find(f => f.id === invoice.id)?.pdfImport, saved)) continue;
      const input = savedInvoicePreview(saved);
      const checked = recalculateInvoiceImport(input, {
        dateFrom: input.invoiceImportDateFrom ?? input.filters?.dateFrom ?? input.zakresOd,
        dateTo: input.invoiceImportDateTo ?? input.filters?.dateTo ?? input.zakresDo,
        overrides: input.recordOverrides ?? [], manualDateRangeSelected: !!input.manualDateRangeSelected,
        comment: input.komentarz ?? "", additions: input.dodatkiReczne ?? [],
      });
      const error = invoiceImportError(proposed.miesiace, month, saved.numerFaktury, checked, invoice.id);
      if (error) throw new WorkspaceSaveError(error);
      if (input.reviewRows?.length || !equal(checked.includedRows?.map(row => row.orderNumber), input.includedRows?.map(row => row.orderNumber))
        || checked.netto !== saved.netto || checked.brutto !== saved.brutto) {
        throw new WorkspaceSaveError("Wynik importu nie zgadza się z pozycjami źródłowymi. Sprawdź fakturę przed zapisem.");
      }
    }
  }
}

function fuelIdCounts(data: WorkspaceData) {
  const counts = new Map<string, number>();
  for (const m of Object.values(data.miesiace)) {
    for (const entry of m?.tankowanie ?? []) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  }
  return counts;
}

/** Called after the revision check. Both validation and fuel recalculation precede the same conditional write. */
export function prepareWorkspaceSave(current: WorkspaceData, proposed: WorkspaceData, actor?: string): WorkspaceData {
  const candidate = preserveOwnerTransfers(current, { ...proposed, miesiace: { ...proposed.miesiace }, fleetHistory: current.fleetHistory });
  if (candidate.rafalLeave === undefined && current.rafalLeave) candidate.rafalLeave = current.rafalLeave;
  if (candidate.rafalLeave !== undefined && !validLeaveBook(candidate.rafalLeave)) throw new WorkspaceSaveError("Sprawdź wymiar urlopu, daty i kwoty w planie Rafała.");
  const closed: WorkspaceData["miesiace"] = {};
  // Settlement history is server-owned, including when an old client saves its month.
  for (const key of new Set([...Object.keys(current.miesiace), ...Object.keys(candidate.miesiace)])) {
    const month = Number(key) as MiesiącId;
    const history = current.miesiace[month]?.partnerClearings;
    const next = candidate.miesiace[month];
    if (next?.leasingPaymentDate !== undefined && next.leasingPaymentDate !== "" &&
        (typeof next.leasingPaymentDate !== "string" || !invoiceDate(next.leasingPaymentDate)))
      throw new WorkspaceSaveError("Podaj poprawną datę płatności leasingu.");
    if (history?.length && !next) throw new WorkspaceSaveError("Nie można usunąć miesiąca z rozliczeniem wspólników.");
    if (!next || (!history && !("partnerClearings" in next))) continue;
    const copy = { ...next };
    if (history) copy.partnerClearings = history;
    else delete copy.partnerClearings;
    candidate.miesiace[month] = copy;
  }
  const vehicles = getFuelVehicles(current).filter(v => v.active !== false);
  const defaultVehicle = vehicles.length === 1 ? vehicles[0].id : undefined;
  for (const [key, stored] of Object.entries(current.miesiace)) {
    const month = Number(key) as MiesiącId;
    const next = candidate.miesiace[month];
    if (stored?.zamkniety?.locked) {
      closed[month] = checkClosedMonth(month, stored, next, defaultVehicle);
      candidate.miesiace[month] = closed[month];
    } else if (stored?.rafal) {
      if (!next) throw new WorkspaceSaveError("Nie można usunąć miesiąca z danymi Rafała.");
      candidate.miesiace[month] = { ...next, rafal: stored.rafal };
    }
  }
  const previousCounts = fuelIdCounts(current);
  for (const [id, count] of fuelIdCounts(candidate)) {
    if (count > 1 && count > (previousCounts.get(id) ?? 0)) {
      throw new WorkspaceSaveError("Identyfikator tankowania występuje więcej niż raz.");
    }
  }
  checkChangedImports(current, candidate);
  const result = recalculateWorkspaceFuelChains(candidate).data;
  return finalizePeriodLocks(current, { ...result, miesiace: { ...result.miesiace, ...closed } }, actor);
}
