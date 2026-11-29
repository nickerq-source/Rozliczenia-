import type { Notatka, WorkspaceData, WpisTankowania } from "./types";
import type { DriverId } from "./admin-navigation";

export function ownsFuel(entry: WpisTankowania, profileId: string, driver: DriverId): boolean {
  return !!profileId && (driver === "zenia" || driver === "rafal") && entry.createdBy === profileId && (entry.driverId === undefined || entry.driverId === driver);
}

export function workspacePhotoPath(workspace: string, path: string): boolean {
  const parts = path.split("/");
  return parts.length === 2 && parts[0] === workspace &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.(?:jpg|png|webp|gif|heic|heif)$/i.test(parts[1]);
}

export function ownPhotoPaths(data: WorkspaceData, profileId: string, driver: DriverId): Set<string> {
  const owned = new Set<string>(), blocked = new Set<string>();
  for (const month of Object.values(data.miesiace ?? {})) {
    for (const cost of month?.inneKoszty ?? []) {
      for (const a of cost.zalaczniki ?? []) if (a.storagePath) blocked.add(a.storagePath);
    }
    for (const entry of month?.tankowanie ?? []) {
      for (const { storagePath } of entry.zalaczniki ?? []) {
        if (!storagePath) continue;
        if (ownsFuel(entry, profileId, driver) && !owned.has(storagePath)) owned.add(storagePath);
        else blocked.add(storagePath);
      }
    }
  }
  for (const path of blocked) owned.delete(path);
  return owned;
}

export function ownsFuelPhoto(data: WorkspaceData, profileId: string, driver: DriverId, path: string): boolean {
  return ownPhotoPaths(data, profileId, driver).has(path);
}

export function isOwnerNote(note: Notatka, profileId: string, driver: DriverId): boolean {
  return !!profileId && (driver === "zenia" || driver === "rafal") && note.kanal === "kierowca" && note.driverId === driver && note.driverProfileId === profileId &&
    (note.readByDriverId === undefined || note.readByDriverId === profileId);
}

export function fuelQueueUrl(month: number, vehicleId: string | undefined, driver: DriverId) {
  const query = new URLSearchParams({ menu: "kierowcy", kierowca: driver, widok: "tankowanie", miesiac: String(month) });
  if (vehicleId) query.set("pojazd", vehicleId);
  return `/admin?${query}`;
}
