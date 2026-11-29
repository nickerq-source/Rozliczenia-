import { domyslneDaneMiesiaca, obliczWynagrodzenie } from "./business-logic";
import { currentDayReport, dayVersion } from "./day-confirmation";
import { costDriver } from "./driver-costs";
import { fuelQueueUrl } from "./driver-access";
import { getDniMiesiaca, MIESIACE_ZAKRESU } from "./dates";
import { recalculateWorkspaceFuelChains } from "./recalculate-fuel-chain";
import type { MiesiącId, WorkspaceData } from "./types";

export type Approval =
  | { kind: "fuelDecision"; month: MiesiącId; id: string; decision: "approve" | "archive" | "reject"; target: MiesiącId; reason?: string }
  | { kind: "dayDecision"; month: MiesiącId; id: string; accept: boolean };

export class ApprovalError extends Error {}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApprovalError(message);
}

export function decide(source: WorkspaceData, command: Approval, at: string) {
  const data = structuredClone(source);
  check(command && MIESIACE_ZAKRESU.includes(command.month), "Nieprawidłowy miesiąc.");
  const month = data.miesiace[command.month];
  check(month && !month.zamkniety?.locked, "Nie można zmienić tego miesiąca.");
  if (command.kind === "dayDecision") {
    const row = month.zgloszenia?.find(z => z.id === command.id);
    check(row?.status === "zgloszony" && typeof command.accept === "boolean" && getDniMiesiaca(command.month).includes(row.dzien), "Zgłoszenie nie oczekuje na decyzję.");
    const amount = () => obliczWynagrodzenie(command.month, month.dni, data.miesiace).dniowki[row.dzien]?.dniowka ?? 0;
    // A stale request may be dismissed, never applied to a changed day.
    check(!command.accept || currentDayReport(row, month.dni[row.dzien], amount()), "Dzień zmienił się po zgłoszeniu. Potrzebne jest nowe potwierdzenie.");
    const before = { status: row.status, kolka: month.dni[row.dzien]?.kolka ?? 0 };
    if (command.accept && row.kolkaProponowane !== undefined) {
      check(Number.isInteger(row.kolkaProponowane) && row.kolkaProponowane >= 0, "Nieprawidłowa liczba kółek.");
      const previous = month.dni[row.dzien] ?? { data: row.dzien, szkolenie: 0 };
      month.dni[row.dzien] = { ...previous, kolka: row.kolkaProponowane, dayType: "pracujacy" };
    }
    row.status = command.accept ? "przyjety" : "odrzucony";
    row.rozwiazano = at;
    row.dayVersion = dayVersion(month.dni[row.dzien], amount());
    return { data, audit: { action: command.accept ? "zgloszenie_przyjete" : "zgloszenie_odrzucone", entity: "payroll_day", id: row.dzien,
      before, after: { status: row.status, kolka: month.dni[row.dzien]?.kolka ?? 0 }, description: `Zgłoszenie dnia ${row.dzien}: ${row.status}.`,
      url: `/admin?miesiac=${command.month}&zgloszenie=${encodeURIComponent(row.id)}&zakladka=koszty` } };
  }
  check(command.kind === "fuelDecision" && ["approve", "archive", "reject"].includes(command.decision), "Nieznana decyzja.");
  const row = month.tankowanie.find(t => t.id === command.id);
  check(row?.status === "pending", "Tankowanie nie oczekuje na decyzję.");
  check(MIESIACE_ZAKRESU.includes(command.target) && (command.decision === "approve" || command.target === command.month), "Nieprawidłowy miesiąc docelowy.");
  const target = data.miesiace[command.target] ??= domyslneDaneMiesiaca(command.target);
  check(!target.zamkniety?.locked, "Miesiąc docelowy jest zamknięty.");
  check(Object.values(data.miesiace).flatMap(m => m?.tankowanie ?? []).filter(t => t.id === row.id).length === 1, "Niejednoznaczny identyfikator tankowania.");
  const before = { status: row.status, month: command.month, includeInReports: row.includeInReports };
  row.status = command.decision === "reject" ? "rejected" : "approved";
  row.includeInReports = command.decision === "approve";
  row.rejectionReason = row.status === "rejected" ? command.reason?.trim().slice(0, 500) || "Odrzucone przez admina" : undefined;
  row.accountingMonth = command.target;
  row.accountingYear = 2026;
  row.updatedAt = at;
  if (target !== month) {
    month.tankowanie = month.tankowanie.filter(t => t.id !== row.id);
    target.tankowanie.push(row);
  }
  const label = { approve: "zatwierdzone", archive: "w archiwum", reject: "odrzucone" }[command.decision];
  const recalculated = recalculateWorkspaceFuelChains(data).data;
  for (const m of MIESIACE_ZAKRESU) {
    if (source.miesiace[m]?.zamkniety?.locked) recalculated.miesiace[m] = source.miesiace[m];
  }
  return { data: recalculated, audit: {
    action: { approve: "tankowanie_zatwierdzone", archive: "tankowanie_archiwum", reject: "tankowanie_odrzucone" }[command.decision],
    entity: "cost", id: row.id, before, after: { status: row.status, month: command.target, includeInReports: row.includeInReports, reason: row.rejectionReason },
    description: `Tankowanie ${row.data}, ${row.koszt} zł: ${label}.`, url: fuelQueueUrl(command.target, row.vehicleId, costDriver(row, data.vehicles))
  } };
}
