export const FLEET_DRIVERS = ["YEVHENII PITIANIN", "RAFAL GUSTAB"] as const;
export const ARTUR_INVOICE_NAME = "ARTUR SZADY";
export function invoiceDriverLabel(name: string) {
  const key = fleetDriverKey(name);
  return key === FLEET_DRIVERS[0] ? "Żenia · Yevhenii Pitianin" : key === FLEET_DRIVERS[1] ? "Rafał Gustab" : name;
}
export function sharedInvoiceDrivers() {
  return { driverName: FLEET_DRIVERS[0], driverNames: [...FLEET_DRIVERS], driverPolicy: "shared-fleet" as const };
}

export function fleetDriverKey(name: string): string {
  const key = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/gi, "l").toUpperCase().replace(/\s+/g, " ").trim();
  return [...FLEET_DRIVERS, ARTUR_INVOICE_NAME].find(full => full.split(" ").reverse().join(" ") === key) ?? key;
}

export function matchesInvoiceDriver(name: string, filter: { driverName: string; driverNames?: string[] }): boolean {
  return (filter.driverNames?.length ? filter.driverNames : [filter.driverName]).some(driver => fleetDriverKey(driver) === fleetDriverKey(name));
}
