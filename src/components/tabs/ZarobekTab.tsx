"use client";

// Zakładka Zarobek — faktury tygodniowe + import PDF

import { useRef, useState, useMemo } from "react";
import {
  DaneMiesiaca,
  FakturaWeek,
  InvoiceStatus,
  MiesiącId,
  PDFImportData,
  UstawieniaPodatkowe,
  WorkspaceData,
} from "@/lib/types";
import { logChange } from "@/lib/audit";
import { obliczPrzychod, formatZlCaly, formatZl, parseNum } from "@/lib/business-logic";
import {
  getWeeksOfMonth,
  findBestWeekForRange,
  formatRangeShort,
  formatRangeLabel,
  toISODate,
  POLSKIE_MIESIACE,
} from "@/lib/dates";
import { KIEROWCA, TYP_TRANSPORTU } from "@/lib/config";
import { FLEET_DRIVERS, invoiceDriverLabel } from "@/lib/driver-identity";
import { NumInput } from "../ui/NumInput";
import { CardTitle } from "../ui/Card";
import { IconPaperclip, IconCheck, IconX, IconLoader } from "../ui/icons";
import { ImportModal, ImportModalProps } from "../ImportModal";
import {
  createAdditionalInvoiceId,
  isEmptyInvoiceSlot,
  normalizeMonthInvoices,
} from "@/lib/invoice-weeks";
import { calculateInvoiceAmounts } from "@/lib/invoice-amounts";
import { findWorkspaceInvoiceConflict, invoiceImportError, restoreInvoiceEdits, sameInvoiceDocumentRange, savedInvoicePreview, saveInvoicePreview } from "@/lib/invoice-import";

interface Props {
  months: WorkspaceData["miesiace"];
  sharedDrivers?: boolean;
  miesiac: MiesiącId;
  dane: DaneMiesiaca;
  onUpdate: (updater: (prev: DaneMiesiaca) => DaneMiesiaca) => void;
  token: string;
  userName: string;
  ustawienia: UstawieniaPodatkowe;
}

interface ModalState {
  mode: "preview" | "confirm";
  fakturaId: string;
  fileName: string;
  invoiceNumber: string | null;
  filtered: ImportModalProps["filtered"];
  message?: string;
  isOverwrite: boolean;
  // Auto-wybrany tydzień docelowy (na podstawie dat z PDF)
  targetIdx: number;
  targetRecordId: string | null;
  replaceExisting: boolean;
  targetLabel: string;
  targetWeekNumber: number;
  monthName: string;
  customRange: { od: string; do: string } | null;
}

// Kolory i etykiety statusów faktur
const STATUSY: { id: InvoiceStatus; label: string; cls: string }[] = [
  { id: "do_wystawienia", label: "do wystawienia", cls: "text-dim border-line" },
  { id: "wystawiona", label: "wystawiona", cls: "text-blue-300 border-blue-500/40" },
  { id: "wyslana", label: "wysłana", cls: "text-purple-300 border-purple-500/40" },
  { id: "oplacona", label: "opłacona", cls: "text-green-300 border-green-500/40" },
  { id: "opozniona", label: "opóźniona", cls: "text-red-300 border-red-500/40" },
];

// Termin płatności: data wystawienia + 21 dni → "DD.MM.YYYY"
function terminPlatnosci(issueDate: string): string {
  const d = new Date(issueDate + "T12:00:00");
  d.setDate(d.getDate() + 21);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

export function ZarobekTab({
  months,
  miesiac,
  dane,
  onUpdate,
  token,
  userName,
  ustawienia,
  sharedDrivers = false,
}: Props) {
  const weeks = useMemo(() => getWeeksOfMonth(miesiac), [miesiac]);

  // Każdy tydzień ma co najmniej jeden wiersz, ale może mieć wiele
  // niezależnych faktur (np. fakturę główną i fakturę z dodatkiem).
  const faktury = useMemo(
    () => normalizeMonthInvoices(dane.faktury, miesiac),
    [dane.faktury, miesiac]
  );
  const fakturyStandardowe = useMemo(
    () => faktury.filter((faktura) => faktura.rodzaj !== "premiowana"),
    [faktury]
  );
  const fakturyPremiowane = useMemo(
    () => faktury.filter((faktura) => faktura.rodzaj === "premiowana"),
    [faktury]
  );

  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [importDriverName, setImportDriverName] = useState(KIEROWCA);
  const [importBothDrivers, setImportBothDrivers] = useState(sharedDrivers);
  const [importVehicleType, setImportVehicleType] = useState(TYP_TRANSPORTU);
  const [importDateFrom, setImportDateFrom] = useState("");
  const [importDateTo, setImportDateTo] = useState("");
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const uploadIntent = useRef<{ fakturaId: string; replaceExisting: boolean } | null>(null);
  const notifiedInvoiceValues = useRef<Record<string, number>>({});
  const notifiedPremiumValues = useRef<Record<string, number>>({});
  const premiumDescriptionBeforeEdit = useRef<Record<string, string>>({});

  // ─── WGRYWANIE PDF ─────────────────────────────────────────────────────────

  function triggerFileInput(fakturaId: string, replaceExisting = false) {
    uploadIntent.current = { fakturaId, replaceExisting };
    fileInputRefs.current[fakturaId]?.click();
  }

  // Wybierz tydzień docelowy na podstawie dat z PDF (max overlap).
  // customRange ustawiany, gdy zakres z PDF ≠ pełny zakres tygodnia.
  function resolveTargetWeek(
    filtered: ImportModalProps["filtered"],
    clickedIdx: number
  ): { idx: number; label: string; customRange: { od: string; do: string } | null } {
    const fallbackIdx = clickedIdx >= 0 ? clickedIdx : 0;

    if (!filtered?.zakresOd || !filtered?.zakresDo) {
      return { idx: fallbackIdx, label: weeks[fallbackIdx].label, customRange: null };
    }

    const od = filtered.zakresOd;
    const do_ = filtered.zakresDo;
    const best = findBestWeekForRange(weeks, od, do_);
    if (best < 0) return { idx: -1, label: "Zakres poza wybranym miesiącem", customRange: { od, do: do_ } };
    const idx = best;
    const week = weeks[idx];

    // Zakres PDF dokładnie pokrywa tydzień → standardowa etykieta
    if (od === toISODate(week.start) && do_ === toISODate(week.end)) {
      return { idx, label: week.label, customRange: null };
    }
    // Fragment tygodnia lub przekroczenie granic → etykieta z PDF
    return { idx, label: formatRangeLabel(od, do_), customRange: { od, do: do_ } };
  }

  async function handleFileChange(
    e: React.ChangeEvent<HTMLInputElement>,
    fakturaId: string
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    // Wyczyść input, żeby można było wgrać ten sam plik ponownie
    e.target.value = "";

    setUploadingId(fakturaId);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", importBothDrivers ? "fleet" : "sale-driver");
      formData.append("driverName", importDriverName.trim() || KIEROWCA);
      formData.append("vehicleType", importVehicleType.trim() || TYP_TRANSPORTU);
      if (importDateFrom) formData.append("dateFrom", importDateFrom);
      if (importDateTo) formData.append("dateTo", importDateTo);

      const res = await fetch("/api/import-invoice", {
        method: "POST",
        body: formData,
      });

      const json = await res.json();

      if (!res.ok) {
        const detail = json._reason ? `\n\nSzczegóły: ${json._reason}` : "";
        alert(`Błąd importu: ${json.error ?? "Nieznany błąd"}${detail}`);
        return;
      }

      let filteredFromApi: ImportModalProps["filtered"] = json.filtered
        ? {
            ...json.filtered,
            invoiceImportDateFrom: importDateFrom || json.filtered.invoiceImportDateFrom || json.filtered.filters?.dateFrom,
            invoiceImportDateTo: importDateTo || json.filtered.invoiceImportDateTo || json.filtered.filters?.dateTo,
            manualDateRangeSelected: Boolean(importDateFrom || importDateTo),
          }
        : null;
      const clickedIdx = faktury.findIndex((f) => f.id === fakturaId);
      const clicked = faktury[clickedIdx];
      const target = resolveTargetWeek(filteredFromApi, clicked?.weekIndex ?? 0);
      const intent = uploadIntent.current?.fakturaId === fakturaId
        ? uploadIntent.current
        : { fakturaId, replaceExisting: false };
      const match = filteredFromApi ? findWorkspaceInvoiceConflict(months, miesiac, json.invoiceNumber ?? null, filteredFromApi,
        intent.replaceExisting ? fakturaId : undefined) : undefined;
      if (match && match.month !== miesiac) {
        alert(`Pozycje są już zapisane w miesiącu: ${POLSKIE_MIESIACE[match.month]}. Otwórz fakturę w tym miesiącu.`); return;
      }
      const duplicate = match?.invoice;
      if (duplicate && (intent.replaceExisting || !duplicate.pdfImport || !filteredFromApi ||
        !sameInvoiceDocumentRange(duplicate.pdfImport, json.invoiceNumber ?? null, filteredFromApi))) {
        alert("Te zlecenia są już rozliczone w innej fakturze. Sprawdź zapisane pozycje przed ponownym importem."); return;
      }
      const previous = duplicate?.pdfImport ?? (intent.replaceExisting ? clicked?.pdfImport : undefined);
      if (filteredFromApi) filteredFromApi = restoreInvoiceEdits(filteredFromApi, previous, json.invoiceNumber ?? null);
      const preferredTarget = duplicate ?? (intent.replaceExisting
        ? clicked
        : clicked && clicked.weekIndex === target.idx && isEmptyInvoiceSlot(clicked)
          ? clicked
          : faktury.find((invoice) => invoice.weekIndex === target.idx && isEmptyInvoiceSlot(invoice)));

      setModal({
        mode: "confirm",
        fakturaId: duplicate?.id ?? fakturaId,
        fileName: file.name,
        invoiceNumber: json.invoiceNumber ?? null,
        filtered: filteredFromApi,
        message: duplicate ? "Ten PDF jest już rozliczony. Zapis zaktualizuje istniejącą fakturę bez dodawania drugiej kopii. Zachowano komentarz, dodatki i korekty administratora." : json.message,
        isOverwrite: !!duplicate || (intent.replaceExisting && !!clicked?.pdfImport),
        targetIdx: target.idx,
        targetRecordId: preferredTarget?.id ?? null,
        replaceExisting: !!duplicate || intent.replaceExisting,
        targetLabel: target.label,
        targetWeekNumber: target.idx + 1,
        monthName: POLSKIE_MIESIACE[miesiac],
        customRange: target.customRange,
      });
    } catch {
      alert("Błąd połączenia — sprawdź, czy serwer działa.");
    } finally {
      uploadIntent.current = null;
      setUploadingId(null);
    }
  }

  // ─── ZAPISZ IMPORT DO STANU ────────────────────────────────────────────────

  function handleConfirmImport(nextFiltered?: ImportModalProps["filtered"] | null) {
    if (!modal?.filtered && !nextFiltered) return;

    const { fileName, invoiceNumber } = modal!;
    const filtered = nextFiltered ?? modal!.filtered;
    if (!filtered) return;
    const isPreviewUpdate = modal!.mode === "preview";
    const clickedIdx = faktury.findIndex((f) => f.id === modal!.fakturaId);
    const clicked = faktury[clickedIdx];
    const target = resolveTargetWeek(filtered, clicked?.weekIndex ?? modal!.targetIdx);
    const importError = invoiceImportError(months, miesiac, invoiceNumber, filtered,
      isPreviewUpdate || modal!.replaceExisting ? modal!.fakturaId : undefined);
    if (importError) { alert(importError); return; }
    if (!isPreviewUpdate && modal!.replaceExisting && !window.confirm("Zastąpić dotychczasowy import tym odczytem?")) return;

    const pdfImport: PDFImportData = saveInvoicePreview(filtered, fileName, invoiceNumber);

    const preferred = modal!.targetRecordId
      ? faktury.find((invoice) => invoice.id === modal!.targetRecordId)
      : undefined;
    const available = faktury.find(
      (invoice) => invoice.weekIndex === target.idx && isEmptyInvoiceSlot(invoice)
    );
    const canReusePreferred = preferred
      && preferred.weekIndex === target.idx
      && isEmptyInvoiceSlot(preferred);
    const destinationId = isPreviewUpdate || modal!.replaceExisting
      ? modal!.fakturaId
      : canReusePreferred
        ? preferred.id
        : available?.id ?? createAdditionalInvoiceId(miesiac, target.idx);

    // Zapis do auto-wybranego tygodnia. Gdy tydzień ma już fakturę,
    // tworzymy osobny rekord zamiast nadpisywać istniejący import.
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const destinationIdx = newFaktury.findIndex((invoice) => invoice.id === destinationId);
      const current = destinationIdx >= 0
        ? newFaktury[destinationIdx]
        : {
            id: destinationId,
            weekIndex: target.idx,
            label: target.label,
            kwota: 0,
            status: "do_wystawienia" as InvoiceStatus,
          };
      const updated: FakturaWeek = {
        ...current,
        weekIndex: target.idx,
        label: target.label,
        kwota: filtered.brutto,
        amountMode: "brutto",
        vatRate: current.premiowanaKwotaNetto ? current.vatRate : filtered.vatRate ?? 0.23,
        pdfImport,
        customRange: target.customRange,
      };

      if (destinationIdx >= 0) newFaktury[destinationIdx] = updated;
      else newFaktury.push(updated);

      return { ...prev, faktury: normalizeMonthInvoices(newFaktury, miesiac) };
    });

    logChange({
      workspaceId: token,
      userName,
      action: "faktura_zapisana",
      entity: "invoice",
      entityId: destinationId,
      newValue: {
        amount: filtered.brutto,
        source: "pdf",
        invoiceNumber,
        fileName,
        week: target.idx + 1,
        includedRows: filtered.includedRows?.length ?? 0,
        rejectedRows: filtered.rejectedRows?.length ?? 0,
        reviewRows: filtered.reviewRows?.length ?? 0,
        parserVersion: filtered.parserVersion,
        documentCheck: filtered.documentCheck,
        recordOverrides: filtered.recordOverrides,
        comment: pdfImport.komentarz,
        manualAdditionsBrutto: pdfImport.manualAdditionsBrutto ?? 0,
      },
      description: isPreviewUpdate
        ? `${userName} zaktualizował komentarz/import PDF: ${formatZlCaly(filtered.brutto)} (tydzień ${target.idx + 1})`
        : `${userName} dodał fakturę z PDF: ${formatZlCaly(filtered.brutto)} (tydzień ${target.idx + 1}, ${filtered.includedRows?.length ?? 0} poz.)`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });

    window.setTimeout(() => {
      if (isPreviewUpdate) {
        alert("Zapisano zmiany w imporcie PDF.");
        return;
      }
      const zakres =
        filtered.zakresOd && filtered.zakresDo
          ? `${formatRangeShort(filtered.zakresOd, filtered.zakresDo).replace("–", " – ")}`
          : "wybrany zakres";
      const lines = [`Zapisano ${filtered.ileKolek} kółek z zakresu ${zakres}.`];
      if ((filtered.manualAdditionsBrutto ?? 0) > 0) {
        lines.push(`Dodano dodatki ręczne: ${formatZl(filtered.manualAdditionsBrutto ?? 0)} brutto.`);
      }
      if ((filtered.rejectedRows?.length ?? 0) > 0) {
        lines.push(`Odrzucono ${filtered.rejectedRows?.length ?? 0} pozycji — zobacz powody.`);
      }
      alert(lines.join("\n"));
    }, 50);

    setModal(null);
  }

  // ─── USUŃ IMPORT ───────────────────────────────────────────────────────────

  function removeImport(fakturaId: string) {
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((f) => f.id === fakturaId);
      if (idx >= 0) {
        // Usuń import oraz customRange — etykieta wraca do standardowego tygodnia
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { pdfImport: _, customRange: __, ...rest } = newFaktury[idx];
        newFaktury[idx] = rest;
      }
      return { ...prev, faktury: newFaktury };
    });
  }

  // ─── PODGLĄD ZAPISANEGO IMPORTU ────────────────────────────────────────────

  // Otwórz modal w trybie preview, czytając dane z zapisanego stanu tygodnia
  function openPreview(fakturaId: string) {
    const f = faktury.find((invoice) => invoice.id === fakturaId);
    if (!f) return;
    const imp = f.pdfImport;
    if (!imp) return;
    const weekIndex = f.weekIndex ?? 0;

    setModal({
      mode: "preview",
      fakturaId: f.id,
      fileName: imp.nazwaPliku,
      invoiceNumber: imp.numerFaktury,
      filtered: savedInvoicePreview(imp),
      isOverwrite: false,
      targetIdx: weekIndex,
      targetRecordId: f.id,
      replaceExisting: true,
      targetLabel: f.label,
      targetWeekNumber: weekIndex + 1,
      monthName: POLSKIE_MIESIACE[miesiac],
      customRange: f.customRange ?? null,
    });
  }

  function handlePreviewRemove() {
    if (!modal) return;
    if (!window.confirm("Na pewno usunąć import?")) return;
    removeImport(modal.fakturaId);
    setModal(null);
  }

  function handlePreviewReupload() {
    if (!modal) return;
    const id = modal.fakturaId;
    setModal(null);
    triggerFileInput(id, true);
  }

  // ─── EDYCJA RĘCZNA KWOTY ───────────────────────────────────────────────────

  function setKwota(fakturaId: string, kwota: number) {
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((invoice) => invoice.id === fakturaId);
      if (idx >= 0) newFaktury[idx] = { ...newFaktury[idx], kwota };
      return { ...prev, faktury: newFaktury };
    });
  }

  function notifyManualInvoice(fakturaId: string, kwota: number) {
    if (!Number.isFinite(kwota)) return;
    const faktura = faktury.find((invoice) => invoice.id === fakturaId);
    if (!faktura || notifiedInvoiceValues.current[faktura.id] === kwota) return;
    notifiedInvoiceValues.current[faktura.id] = kwota;
    const weekNumber = (faktura.weekIndex ?? 0) + 1;

    logChange({
      workspaceId: token,
      userName,
      action: "faktura_zapisana",
      entity: "invoice",
      entityId: faktura.id,
      newValue: { amount: kwota, source: "manual", week: weekNumber },
      description: `${userName} dodał fakturę: ${formatZlCaly(kwota)} (tydzień ${weekNumber})`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });
  }

  function updatePremiumInvoice(
    id: string,
    patch: Pick<Partial<FakturaWeek>, "kwota" | "opisPremiowanej">
  ) {
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((invoice) => invoice.id === id && invoice.rodzaj === "premiowana");
      if (idx >= 0) {
        newFaktury[idx] = {
          ...newFaktury[idx],
          ...patch,
        };
      }
      return { ...prev, faktury: normalizeMonthInvoices(newFaktury, miesiac) };
    });
  }

  function notifyPremiumInvoice(fakturaPremiowana: FakturaWeek, kwota: number) {
    const normalized = Math.max(0, kwota);
    if (notifiedPremiumValues.current[fakturaPremiowana.id] === normalized) return;
    notifiedPremiumValues.current[fakturaPremiowana.id] = normalized;

    logChange({
      workspaceId: token,
      userName,
      action: "faktura_kwota_premiowana",
      entity: "invoice",
      entityId: fakturaPremiowana.id,
      newValue: { kwotaNetto: normalized },
      description: `${userName} ustawił fakturę premiowaną: ${formatZl(normalized)} netto`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });
  }

  function notifyPremiumDescription(fakturaPremiowana: FakturaWeek, description: string) {
    const normalized = description.trim();
    const previous = premiumDescriptionBeforeEdit.current[fakturaPremiowana.id] ?? "";
    if (previous === normalized) return;
    premiumDescriptionBeforeEdit.current[fakturaPremiowana.id] = normalized;

    logChange({
      workspaceId: token,
      userName,
      action: "faktura_premiowana_opis",
      entity: "invoice",
      entityId: fakturaPremiowana.id,
      oldValue: { opis: previous },
      newValue: { opis: normalized },
      description: `${userName} zmienił opis faktury premiowanej`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });
  }

  // ─── STATUS FAKTURY ────────────────────────────────────────────────────────

  function setStatus(fakturaId: string, status: InvoiceStatus) {
    const faktura = faktury.find((invoice) => invoice.id === fakturaId);
    if (!faktura) return;
    const stary = faktura.status ?? "do_wystawienia";
    const weekNumber = (faktura.weekIndex ?? 0) + 1;
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((invoice) => invoice.id === fakturaId);
      if (idx >= 0) newFaktury[idx] = { ...newFaktury[idx], status };
      return { ...prev, faktury: newFaktury };
    });
    logChange({
      workspaceId: token,
      userName,
      action: "faktura_status",
      entity: "invoice",
      entityId: faktura.id,
      oldValue: { status: stary },
      newValue: { status },
      description: `${userName} zmienił status faktury (tydzień ${weekNumber}) na ${STATUSY.find((s) => s.id === status)?.label}`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });
  }

  function setIssueDate(fakturaId: string, issueDate: string) {
    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((invoice) => invoice.id === fakturaId);
      if (idx >= 0) {
        newFaktury[idx] = { ...newFaktury[idx], issueDate: issueDate || undefined };
      }
      return { ...prev, faktury: newFaktury };
    });
  }

  function setTransferredToAlior(fakturaId: string, transferredToAlior: boolean) {
    const faktura = faktury.find((invoice) => invoice.id === fakturaId);
    if (!faktura) return;
    const weekNumber = (faktura.weekIndex ?? 0) + 1;

    onUpdate((prev) => {
      const newFaktury = normalizeMonthInvoices(prev.faktury, miesiac);
      const idx = newFaktury.findIndex((invoice) => invoice.id === fakturaId);
      if (idx >= 0) {
        newFaktury[idx] = { ...newFaktury[idx], transferredToAlior };
      }
      return { ...prev, faktury: newFaktury };
    });

    logChange({
      workspaceId: token,
      userName,
      action: transferredToAlior
        ? "faktura_przelana_na_alior"
        : "faktura_cofnieto_przelew_na_alior",
      entity: "invoice",
      entityId: faktura.id,
      oldValue: { transferredToAlior: faktura.transferredToAlior ?? false },
      newValue: { transferredToAlior },
      description: transferredToAlior
        ? `${userName} oznaczył fakturę (tydzień ${weekNumber}) jako przelaną na konto Alior Bank`
        : `${userName} cofnął oznaczenie przelewu faktury (tydzień ${weekNumber}) na konto Alior Bank`,
      url: `/admin?miesiac=${miesiac}&zakladka=zarobek`,
    });
  }

  const sumaFaktur = obliczPrzychod(faktury, ustawienia);

  return (
    <>
      <div className="space-y-4">
        <CardTitle className="mb-0">Faktury tygodniowe</CardTitle>

        <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
          <div>
            <p className="text-sm font-bold text-white">Filtry importu PDF</p>
            <p className="text-xs text-dim">
              Parser liczy tylko rekordy z kolumn: kierowca, typ transportu i data załadunku.
            </p>
          </div>
          {sharedDrivers && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={importBothDrivers} onChange={e => setImportBothDrivers(e.target.checked)} />Żenia i Rafał · wspólna faktura</label>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-xs text-dim space-y-1">
              Kierowca
              <select
                disabled={importBothDrivers}
                value={importBothDrivers ? "fleet" : importDriverName}
                onChange={(e) => setImportDriverName(e.target.value)}
                className="w-full bg-input border border-line rounded-[10px] px-3 py-2.5 text-[15px] text-ink focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/20"
              >
                {importBothDrivers && <option value="fleet">Żenia i Rafał</option>}
                {FLEET_DRIVERS.map(name => <option key={name} value={name}>{invoiceDriverLabel(name)}</option>)}
              </select>
            </label>
            <label className="text-xs text-dim space-y-1">
              Typ transportu
              <input
                value={importVehicleType}
                onChange={(e) => setImportVehicleType(e.target.value)}
                className="w-full bg-input border border-line rounded-[10px] px-3 py-2.5 text-[15px] text-ink focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/20"
              />
            </label>
            <label className="text-xs text-dim space-y-1">
              Data od
              <input
                type="date"
                value={importDateFrom}
                onChange={(e) => setImportDateFrom(e.target.value)}
                className="w-full bg-input border border-line rounded-[10px] px-3 py-2.5 text-[15px] text-ink focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/20"
              />
            </label>
            <label className="text-xs text-dim space-y-1">
              Data do
              <input
                type="date"
                value={importDateTo}
                onChange={(e) => setImportDateTo(e.target.value)}
                className="w-full bg-input border border-line rounded-[10px] px-3 py-2.5 text-[15px] text-ink focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/20"
              />
            </label>
          </div>
        </div>

        <div className="space-y-3">
          {fakturyStandardowe.map((faktura) => (
            <div
              key={faktura.id}
              className="rounded-2xl border border-line border-l-4 border-l-amber-brand bg-surface p-4 space-y-3"
            >
              {/* Etykieta + przycisk PDF */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-bold text-white leading-tight">
                    {faktura.label}
                  </p>
                  {faktura.pdfImport?.zakresOd && faktura.pdfImport?.zakresDo && (
                    <p className="mt-1 text-xs font-semibold text-amber-brand">
                      {formatRangeShort(
                        faktura.pdfImport.zakresOd,
                        faktura.pdfImport.zakresDo
                      )}
                    </p>
                  )}
                  <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-dim">
                    {faktura.pdfImport
                      ? "Kwota brutto z PDF"
                      : `Kwota ${
                          faktura.amountMode ?? ustawienia.invoiceAmountMode
                        }`}
                  </p>
                </div>
                <button
                  onClick={() => triggerFileInput(faktura.id)}
                  disabled={uploadingId === faktura.id}
                  title={faktura.pdfImport ? "Dodaj kolejną fakturę PDF dla tego tygodnia" : "Dodaj fakturę PDF"}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-xl text-xs font-medium
                    border border-amber-brand/60 text-amber-brand bg-transparent
                    hover:bg-amber-brand/10
                    disabled:opacity-50 disabled:cursor-not-allowed
                    transition-all duration-150"
                >
                  {uploadingId === faktura.id ? (
                    <IconLoader size={14} />
                  ) : (
                    <IconPaperclip size={14} />
                  )}
                  {uploadingId === faktura.id ? "Parsowanie…" : "+ Dodaj PDF"}
                </button>

                {/* Ukryty input pliku */}
                <input
                  ref={(el) => { fileInputRefs.current[faktura.id] = el; }}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => handleFileChange(e, faktura.id)}
                />
              </div>

              {/* Pole kwoty — readonly jeśli z PDF */}
              {faktura.pdfImport ? (
                <div className="relative">
                  <div className="w-full bg-input border border-amber-brand/30 rounded-[10px] pl-3 pr-12 py-3 text-right text-amber-brand font-semibold tabular-nums text-xl">
                    {formatZlCaly(faktura.kwota).replace(/\s*zł$/, "")}
                  </div>
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-dim">
                    zł
                  </span>
                </div>
              ) : (
                <div className="relative">
                  <NumInput
                    value={faktura.kwota}
                    min={undefined}
                    step={0.01}
                    onFocus={() => { notifiedInvoiceValues.current[faktura.id] = faktura.kwota; }}
                    onChange={(val) => setKwota(faktura.id, val)}
                    onBlur={(e) => notifyManualInvoice(faktura.id, parseNum(e.currentTarget.value))}
                    placeholder="0"
                    className="!text-xl !py-3 !pr-12"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-dim pointer-events-none">
                    zł
                  </span>
                </div>
              )}

              {!!faktura.premiowanaKwotaNetto && (
                <p className="text-xs text-dim">Premia Żeni na tej fakturze: {formatZl(faktura.premiowanaKwotaNetto)} netto</p>
              )}

              {/* Status faktury + data wystawienia + termin płatności */}
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <select
                  value={faktura.status ?? "do_wystawienia"}
                  onChange={(e) => setStatus(faktura.id, e.target.value as InvoiceStatus)}
                  className={`bg-input border rounded-lg px-2 py-1.5 ${STATUSY.find((s) => s.id === (faktura.status ?? "do_wystawienia"))?.cls}`}
                >
                  {STATUSY.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={faktura.issueDate ?? ""}
                  onChange={(e) => setIssueDate(faktura.id, e.target.value)}
                  title="Data wystawienia"
                  className="bg-input border border-line rounded-lg px-2 py-1.5 text-dim tabular-nums"
                />
                {faktura.issueDate && (
                  <span className="text-dim/70 tabular-nums">
                    płatność do <span className="text-ink">{terminPlatnosci(faktura.issueDate)}</span>{" "}
                    <span className="text-dim/50">(auto, 21 dni)</span>
                  </span>
                )}
              </div>

              <label
                className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                  faktura.transferredToAlior
                    ? "border-green-500/50 bg-green-soft text-green-200"
                    : "border-line bg-surface2 text-ink hover:border-amber-brand/50"
                }`}
              >
                <input
                  type="checkbox"
                  checked={faktura.transferredToAlior ?? false}
                  onChange={(e) => setTransferredToAlior(faktura.id, e.target.checked)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-brand peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface ${
                    faktura.transferredToAlior
                      ? "border-green-400 bg-green-500 text-black"
                      : "border-dim bg-input text-transparent"
                  }`}
                >
                  <IconCheck size={14} />
                </span>
                <span className="text-sm font-semibold">Przelane na konto Alior Bank</span>
              </label>

              {/* Podpis importu PDF — zielona pill, klik otwiera podgląd */}
              {faktura.pdfImport && (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openPreview(faktura.id)}
                    title="Pokaż podgląd importu PDF"
                    className="group flex items-center gap-1.5 min-w-0 text-left cursor-pointer
                      px-3 py-1.5 rounded-full bg-green-soft border border-green-500/40
                      hover:border-green-400/70 transition-all duration-150"
                  >
                    <span className="shrink-0 text-green-400">
                      <IconCheck size={14} />
                    </span>
                    <span className="text-xs text-green-200 leading-snug truncate">
                      Z PDF:{" "}
                      {faktura.pdfImport.zakresOd && faktura.pdfImport.zakresDo && (
                        <>
                          {formatRangeShort(faktura.pdfImport.zakresOd, faktura.pdfImport.zakresDo)}
                          {" · "}
                        </>
                      )}
                      {faktura.pdfImport.ileKolek} kółek
                      {(faktura.pdfImport.ileZlecen ?? 0) > 0 && (
                        <> {" · "}{faktura.pdfImport.ileZlecen} zlec.</>
                      )}
                      {" · "}
                      {faktura.pdfImport.sumaKm} km
                      {" · netto "}
                      {formatZl(faktura.pdfImport.netto)}
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm("Na pewno usunąć import PDF?")) removeImport(faktura.id);
                    }}
                    title="Usuń import PDF"
                    className="shrink-0 p-1.5 rounded-lg text-dim hover:text-red-400 hover:bg-red-soft transition-all duration-150"
                  >
                    <IconX size={16} />
                  </button>
                </div>
              )}

              {faktura.pdfImport?.komentarz && (
                <button
                  type="button"
                  onClick={() => openPreview(faktura.id)}
                  className="w-full text-left rounded-xl border border-line bg-surface2 px-3 py-2 text-xs text-dim hover:border-amber-brand/50 hover:text-ink transition-colors"
                >
                  <span className="text-amber-brand font-semibold">Komentarz:</span>{" "}
                  {faktura.pdfImport.komentarz}
                </button>
              )}
            </div>
          ))}

          {fakturyPremiowane.map(fakturaPremiowana => {
            const kwotyFakturyPremiowanej = calculateInvoiceAmounts(fakturaPremiowana, ustawienia);
            return <div key={fakturaPremiowana.id} className="space-y-3 rounded-2xl border border-amber-brand/60 border-l-4 border-l-amber-brand bg-amber-brand/10 p-4">
              <div>
                <p className="text-[15px] font-bold leading-tight text-amber-brand">
                  Faktura premiowana
                </p>
                <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-dim">
                  Dodatkowy przychód Żeni · kwota netto
                </p>
              </div>

              <label className="block text-xs font-semibold text-ink">
                Kwota netto
                <div className="relative mt-1">
                  <NumInput
                    value={fakturaPremiowana.kwota}
                    onChange={(kwota) => updatePremiumInvoice(fakturaPremiowana.id, { kwota: Math.max(0, kwota) })}
                    onBlur={(e) => notifyPremiumInvoice(fakturaPremiowana, parseNum(e.currentTarget.value))}
                    placeholder="0,00"
                    className="!py-3 !pr-12 !text-xl"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-dim">
                    zł
                  </span>
                </div>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Opis
                <textarea
                  value={fakturaPremiowana.opisPremiowanej ?? ""}
                  onFocus={(e) => {
                    premiumDescriptionBeforeEdit.current[fakturaPremiowana.id] = e.currentTarget.value.trim();
                  }}
                  onChange={(e) => updatePremiumInvoice(fakturaPremiowana.id, { opisPremiowanej: e.target.value })}
                  onBlur={(e) => notifyPremiumDescription(fakturaPremiowana, e.currentTarget.value)}
                  rows={3}
                  placeholder="np. premia Żeni za dodatkowy okres"
                  className="mt-1 w-full resize-y rounded-[10px] border border-line bg-input px-3 py-2.5 text-sm text-ink placeholder:text-dim/50 focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/20"
                />
              </label>

              {kwotyFakturyPremiowanej && kwotyFakturyPremiowanej.netto > 0 && (
                <div className="grid grid-cols-2 gap-2 border-t border-amber-brand/25 pt-3 text-xs">
                  <div className="flex items-center justify-between gap-2 text-dim">
                    <span>VAT</span>
                    <span className="tabular-nums text-ink">{formatZl(kwotyFakturyPremiowanej.vat)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-dim">
                    <span>Brutto</span>
                    <span className="tabular-nums font-bold text-green-300">{formatZl(kwotyFakturyPremiowanej.brutto)}</span>
                  </div>
                </div>
              )}
            </div>;
          })}
        </div>

        {/* Suma */}
        <div className="flex items-center justify-between px-4 py-4 rounded-2xl bg-surface border border-amber-brand/40">
          <span className="text-sm font-bold text-white">Przychód brutto miesiąca</span>
          <span className="text-2xl font-extrabold text-amber-brand tabular-nums">
            {formatZlCaly(sumaFaktur)}
          </span>
        </div>
      </div>

      {/* Modal importu PDF */}
      {modal && (
        <ImportModal
          mode={modal.mode}
          invoiceNumber={modal.invoiceNumber}
          filtered={modal.filtered}
          message={modal.message}
          fileName={modal.fileName}
          isOverwrite={modal.isOverwrite}
          targetInfo={modal.targetIdx < 0 ? undefined : {
            label: modal.targetLabel,
            weekNumber: modal.targetWeekNumber,
            monthName: modal.monthName,
          }}
          onConfirm={handleConfirmImport}
          onCancel={() => setModal(null)}
          onRemove={handlePreviewRemove}
          onReupload={handlePreviewReupload}
        />
      )}
    </>
  );
}
