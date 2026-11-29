import { MIESIACE_ZAKRESU } from "./dates";
import type { WorkspaceData } from "./types";

/** Only the server-created part of the same lock may land in a newer local draft. */
export function mergeConfirmedMonthLocks(local: WorkspaceData, confirmed?: WorkspaceData): WorkspaceData {
  let result = (confirmed?.archivedTaxClosings?.length ?? 0) > (local.archivedTaxClosings?.length ?? 0)
    ? { ...local, miesiace: { ...local.miesiace }, archivedTaxClosings: confirmed!.archivedTaxClosings } : local;
  for (const month of MIESIACE_ZAKRESU) {
    const m = local.miesiace[month];
    const lock = m?.zamkniety;
    const saved = confirmed?.miesiace?.[month]?.zamkniety;
    if (!m || !lock?.locked || lock.rozliczenie || !saved?.locked || !saved.rozliczenie
      || lock.lockedAt !== saved.lockedAt || lock.lockedBy !== saved.lockedBy) continue;
    if (result === local) result = { ...local, miesiace: { ...local.miesiace } };
    result.miesiace[month] = { ...m, zamkniety: { ...lock, rozliczenie: saved.rozliczenie } };
  }
  return result;
}
