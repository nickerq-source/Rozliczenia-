import { NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { driverPayrollMonth } from "@/lib/driver-payroll";
import { rafalLeaveView } from "@/lib/rafal-leave";
import { MIESIACE_ZAKRESU } from "@/lib/dates";
import type { WorkspaceData } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Widok wypłaty kierowcy. Kierowca nie ma RLS-owego dostępu do workspaces —
 * ta trasa liczy wypłatę server-side (service role) i zwraca TYLKO dane
 * wynagrodzenia (rozbicie dzień po dniu + stan weryfikacji), bez faktur,
 * kosztów i zysków firmy.
 */
export async function GET() {
  const profile = await getBoundSessionProfile();
  if (!profile) {
    return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  }
  if (!profile.driverOwner) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  const { data: ws, error } = await getAdminSupabase()
    .from("workspaces")
    .select("data")
    .eq("id", profile.workspace_id)
    .single();

  if (error || !ws) {
    return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
  }

  const wsData = ws.data as WorkspaceData;
  const driver = profile.driverOwner;
  const miesiace = MIESIACE_ZAKRESU.map(m => driverPayrollMonth(driver, profile.id, m, wsData));
  return NextResponse.json({ driver, miesiace, ...(driver === "rafal" ? { leave: rafalLeaveView(wsData) } : {}) }, { headers: { "Cache-Control": "private, no-store" } });
}
