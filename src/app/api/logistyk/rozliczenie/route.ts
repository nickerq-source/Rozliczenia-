// API tylko dla roli „logistyk": zwraca jego rozliczenie za każdy miesiąc
// według stawek i składników ustawionych przez administratora. Logistyk NIE ma RLS do
// workspaces — dane czytamy service-rolem i zwracamy wyłącznie to, co jego
// dotyczy (bez pełnych finansów firmy).

import { NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/supabase-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { logisticsStatement } from "@/lib/logistyk";
import type { WorkspaceData } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "logistyk") {
    return NextResponse.json({ error: "Tylko dla logistyka" }, { status: 403 });
  }

  const { data: ws, error } = await getAdminSupabase()
    .from("workspaces")
    .select("data")
    .eq("id", profile.workspace_id)
    .single();
  if (error || !ws) {
    return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
  }

  const data = (ws.data ?? {}) as WorkspaceData;
  return NextResponse.json({ imie: profile.name, ...logisticsStatement(data) }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
