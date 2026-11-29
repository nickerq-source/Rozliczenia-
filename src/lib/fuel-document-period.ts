import { MIESIACE_ZAKRESU, ROK } from "./dates";
import type { MiesiącId } from "./types";

function inRange(month: number): month is MiesiącId {
  return MIESIACE_ZAKRESU.some(value => value === month);
}

/** Document date and the accounting bucket are deliberately independent for archived fuel. */
export function fuelDocumentPeriod(iso: unknown, requestedMonth?: unknown) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(iso + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  const month = date.getUTCMonth() + 1;
  const isHistorical = date.getUTCFullYear() !== ROK || !inRange(month);
  const requested = typeof requestedMonth === "number" || typeof requestedMonth === "string" ? Number(requestedMonth) : NaN;
  const accountingMonth = isHistorical && inRange(requested) ? requested : inRange(month) ? month : MIESIACE_ZAKRESU[0];
  return { iso, isHistorical, accountingMonth, accountingYear: ROK, includeInReports: !isHistorical };
}
