import type { ZlecenieLog } from "./types";

const damian = { plate: "KK8108N", kierowca: "Damian" };
export const ZENIA = { plate: "KK9848Y", kierowca: "Żenia" };
export const ARTUR_OLD = { plate: "KK2063A", kierowca: "Artur" };
export const ARTUR = { plate: "KK186EL", kierowca: "Artur" };
export const RAFAL = { plate: "KK2063A", kierowca: "Rafał Gustab" };
const RAFAL_BEFORE_PLATE = { ...RAFAL, plate: "" };
export const RAFAL_ORDERS_START = 11;
export const NEW_ROSTER_MONTH = 12; // December 2026, the first settlement with four vehicles.
export function rafalForPeriod(month: number) {
  return month >= NEW_ROSTER_MONTH ? RAFAL : month >= RAFAL_ORDERS_START ? RAFAL_BEFORE_PLATE : null;
}

export function profitShareScope(month: number) {
  return month >= NEW_ROSTER_MONTH ? "rafal" : month >= RAFAL_ORDERS_START ? "none" : "legacy";
}

export function logisticsCars(month: number) {
  const rafal = rafalForPeriod(month);
  return [damian, month >= NEW_ROSTER_MONTH ? ARTUR : ARTUR_OLD, ZENIA, ...(rafal ? [rafal] : [])];
}

// Old manual records include the driver's name. Never transfer Artur's earnings to Rafał by plate.
export function orderForPeriod(order: ZlecenieLog, month: number): ZlecenieLog {
  if (month === RAFAL_ORDERS_START && order.kierowca === RAFAL.kierowca) return { ...order, plate: RAFAL_BEFORE_PLATE.plate };
  return month >= NEW_ROSTER_MONTH && order.plate === ARTUR_OLD.plate && order.kierowca === ARTUR_OLD.kierowca
    ? { ...order, plate: ARTUR.plate } : order;
}
