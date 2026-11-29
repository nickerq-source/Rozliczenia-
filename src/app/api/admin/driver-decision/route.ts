import { NextRequest, NextResponse } from "next/server";
import { getSessionProfile, getServerSupabase } from "@/lib/supabase-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { ApprovalError, decide, type Approval } from "@/lib/driver-approval";
import { pushRecordedDecision } from "@/lib/scoped-push";
import { checkClosedPeriodImpact, ClosedPeriodError } from "@/lib/closed-periods";

export async function POST(req: NextRequest) {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji." }, { status: 401 });
  if (profile.role !== "admin") return NextResponse.json({ error: "Brak dostępu." }, { status: 403 });
  const conflict = () => NextResponse.json({ error: "Dane zmieniły się. Odśwież panel przed decyzją." }, { status: 409 });
  try {
    const { revision, command } = await req.json() as { revision: string; command: Approval };
    const db = await getServerSupabase();
    const current = await db.from("workspaces").select("data,updated_at").eq("id", profile.workspace_id).single();
    if (current.error || !current.data) throw new Error();
    if (!revision || current.data.updated_at !== revision) return conflict();
    const { data, audit } = decide(current.data.data, command, new Date().toISOString());
    checkClosedPeriodImpact(current.data.data, data);
    const saved = await getAdminSupabase().rpc("commit_driver_decision", {
      p_workspace: profile.workspace_id, p_actor: profile.id, p_revision: revision, p_data: data, p_audit: audit,
    });
    if (saved.error) throw new Error();
    if (!saved.data) return conflict();
    await pushRecordedDecision(profile.workspace_id, audit.description, audit.url)
      .catch(() => console.error("[driver-decision] Nie dostarczono push."));
    return NextResponse.json({ data, updated_at: saved.data });
  } catch (error) {
    const invalid = error instanceof ApprovalError || error instanceof ClosedPeriodError;
    return NextResponse.json({ error: invalid ? error.message : "Nie zapisano decyzji. Odśwież panel." }, { status: invalid || error instanceof SyntaxError ? 400 : 503 });
  }
}
