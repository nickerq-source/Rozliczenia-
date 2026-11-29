import type { ZlecenieLog } from "./types";

const damian = { plate: "KK8108N", kierowca: "Damian" };
export const ZENIA = { plate: "KK9848Y", kierowca: "Żenia" };
export const ARTUR_OLD = { plate: "KK2063A", kierowca: "Artur" };
export const ARTUR = { plate: "KK186EL", kierowca: "Artur" };
export const RAFAL = { plate: "KK2063A", kierowca: "Rafał Gustab" };
export const NEW_ROSTER_MONTH = 12; // December 2026, the first settlement with four vehicles.
export function logisticsCars(month: number) {
  return month >= NEW_ROSTER_MONTH ? [damian, ARTUR, ZENIA, RAFAL] : [damian, ARTUR_OLD, ZENIA];
}

// Old manual records include the driver's name. Never transfer Artur's earnings to Rafał by plate.
export function orderForPeriod(order: ZlecenieLog, month: number): ZlecenieLog {
  return month >= NEW_ROSTER_MONTH && order.plate === ARTUR_OLD.plate && order.kierowca === ARTUR_OLD.kierowca
    ? { ...order, plate: ARTUR.plate } : order;
}
