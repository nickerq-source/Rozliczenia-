import { NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/supabase-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { driverRecipient } from "@/lib/driver-binding-server";
import { DRIVER_NAMES } from "@/lib/admin-navigation";

export async function GET() {
  const profile = await getSessionProfile();
  if (!profile || profile.role !== "admin") return NextResponse.json({ error: "Brak dostępu" }, { status: profile ? 403 : 401 });
  const db = getAdminSupabase();
  const recipients = await Promise.all((["zenia", "rafal"] as const).map(async driverId => ({
    driverId, name: DRIVER_NAMES[driverId], profileId: await driverRecipient(db, profile.workspace_id, driverId),
  })));
  return NextResponse.json({ workspaceId: profile.workspace_id, recipients: recipients.filter(r => r.profileId) },
    { headers: { "Cache-Control": "private, no-store" } });
}
