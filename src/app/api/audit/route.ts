import { NextRequest, NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/supabase-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { parseAuditReport } from "@/lib/audit-policy";
import { notifyScoped } from "@/lib/scoped-push";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin") return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  const report = parseAuditReport(await req.json().catch(() => null));
  if (!report) return NextResponse.json({ error: "Nieprawidłowe zgłoszenie zmiany." }, { status: 400 });

  try {
    // UI reports are not proof of a committed mutation. Only the mutation path
    // (or the database trigger) may create an authoritative financial audit row.
    const { error } = await getAdminSupabase().from("audit_log").insert({
      workspace_id: profile.workspace_id, user_id: profile.id, user_name: profile.name,
      action: `ui:${report.action}`, entity: report.entity, entity_id: report.entityId ?? null,
      description: `Zgłoszenie z panelu (nie potwierdza zapisu): ${report.description}`,
    });
    if (error) throw error;
    const push = await notifyScoped({ ...report, workspaceId: profile.workspace_id, userName: profile.name });
    return NextResponse.json({ ok: true, push });
  } catch {
    return NextResponse.json({ error: "Nie udało się zapisać historii lub powiadomienia." }, { status: 503 });
  }
}
