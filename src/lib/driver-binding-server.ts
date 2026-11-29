import type { SupabaseClient } from "@supabase/supabase-js";
import type { DriverId } from "./admin-navigation";
import { getAdminSupabase } from "./supabase-admin";
import { getSessionProfile } from "./supabase-server";

export const isDriverKey = (value: unknown): value is DriverId => value === "zenia" || value === "rafal";

async function binding(db: SupabaseClient, workspaceId: string, column: "profile_id" | "app_driver_id", value: string) {
  const { data, error } = await db.from("drivers").select("app_driver_id, profile_id")
    .eq("workspace_id", workspaceId).eq("active", true).eq(column, value).maybeSingle();
  return !error && data && isDriverKey(data.app_driver_id) && typeof data.profile_id === "string"
    ? { driverKey: data.app_driver_id, profileId: data.profile_id } : null;
}

export async function driverRecipient(db: SupabaseClient, workspaceId: string, driverKey: DriverId): Promise<string | null> {
  if (!isDriverKey(driverKey)) return null;
  const row = await binding(db, workspaceId, "app_driver_id", driverKey);
  if (!row) return null;
  const unique = await binding(db, workspaceId, "profile_id", row.profileId);
  if (unique?.driverKey !== driverKey) return null;
  const { data, error } = await db.from("profiles").select("id, name")
    .eq("workspace_id", workspaceId).eq("role", "driver").eq("id", row.profileId).maybeSingle();
  return !error && data?.id === row.profileId && data.name !== "Logistyk" ? row.profileId : null;
}

export async function boundDriverKey(db: SupabaseClient, workspaceId: string, profileId: string): Promise<DriverId | null> {
  const row = await binding(db, workspaceId, "profile_id", profileId);
  if (!row) return null;
  const unique = await binding(db, workspaceId, "app_driver_id", row.driverKey);
  return unique?.profileId === profileId ? row.driverKey : null;
}

export async function getBoundSessionProfile() {
  const profile = await getSessionProfile();
  if (!profile) return null;
  const driverOwner = profile.role === "driver" && profile.name !== "Logistyk" ? await boundDriverKey(getAdminSupabase(), profile.workspace_id, profile.id) : null;
  return { ...profile, driverOwner };
}
