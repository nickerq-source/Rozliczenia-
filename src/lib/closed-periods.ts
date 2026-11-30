import { isDeepStrictEqual } from "node:util";
import { getUstawienia, podatkiRoku } from "./tax";
import { MIESIACE_ZAKRESU, POLSKIE_MIESIACE } from "./dates";
import type { WorkspaceData } from "./types";

export class ClosedPeriodError extends Error {}

/** Check the underlying inputs too: an edit to an earlier open month can change
 * the opening VAT, income tax or payroll of a later closed month. */
export function checkClosedPeriodImpact(current: WorkspaceData, next: WorkspaceData) {
  for (const m of MIESIACE_ZAKRESU) {
    if (!current.miesiace[m]?.zamkniety?.locked || !next.miesiace[m]?.zamkniety?.locked) continue;
    const prior = podatkiRoku(current, m).find(row => row.miesiac === m);
    const updated = podatkiRoku(next, m).find(row => row.miesiac === m);
    if (!isDeepStrictEqual(prior, updated))
      throw new ClosedPeriodError(`Zmiana wpłynęłaby na rozliczenie zamkniętego miesiąca: ${POLSKIE_MIESIACE[m]}. Najpierw świadomie odblokuj ten miesiąc.`);
  }
}

/** Populate new locks only. Never invent a historic snapshot for an old lock. */
export function finalizePeriodLocks(current: WorkspaceData, next: WorkspaceData, actor?: string): WorkspaceData {
  const result = { ...next, miesiace: { ...next.miesiace } };
  if (current.archivedTaxClosings) result.archivedTaxClosings = current.archivedTaxClosings;
  else delete result.archivedTaxClosings;
  for (const m of MIESIACE_ZAKRESU) {
    const month = result.miesiace[m];
    if (!month?.zamkniety) continue;
    const lock = { ...month.zamkniety };
    delete lock.rozliczenie;
    const previous = current.miesiace[m]?.zamkniety;
    if (!lock.locked && previous?.locked) {
      if (!isDeepStrictEqual(current.ustawienia ?? {}, result.ustawienia ?? {}))
        throw new ClosedPeriodError("Odblokowanie zapisz osobno, przed zmianą ustawień podatkowych.");
      result.archivedTaxClosings = [...(result.archivedTaxClosings ?? []), {
        month: m, reopenedAt: new Date().toISOString(), reopenedBy: actor, closed: previous,
      }];
    }
    if (lock.locked && previous?.locked && previous.rozliczenie) lock.rozliczenie = previous.rozliczenie;
    result.miesiace[m] = { ...month, zamkniety: lock };
  }
  const newLocks = MIESIACE_ZAKRESU.filter(m => result.miesiace[m]?.zamkniety?.locked && !current.miesiace[m]?.zamkniety?.locked);
  if (newLocks.length) {
    // Capture the open calculations, including default leave amounts, before freezing them.
    const open = { ...result, miesiace: { ...result.miesiace } };
    for (const m of newLocks) open.miesiace[m] = { ...result.miesiace[m]!, zamkniety: undefined };
    const year = podatkiRoku(open);
    for (const m of newLocks) {
      result.miesiace[m]!.zamkniety!.rozliczenie = { version: 1, settings: getUstawienia(result), tax: year.find(row => row.miesiac === m)! };
    }
  }
  checkClosedPeriodImpact(current, result);
  return result;
}
