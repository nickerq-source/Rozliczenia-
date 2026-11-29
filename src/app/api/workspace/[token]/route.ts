import { NextRequest, NextResponse } from "next/server";
import { getServerSupabase, getSessionProfile } from "@/lib/supabase-server";
import { checkDecisionTransitions, prepareWorkspaceSave, WorkspaceSaveError } from "@/lib/workspace-save";
import type { WorkspaceData } from "@/lib/types";
import { driverRecipient } from "@/lib/driver-binding-server";
import { ClosedPeriodError } from "@/lib/closed-periods";
import { preserveWorkspaceDriverFields, WorkspaceDriverFieldError } from "@/lib/workspace-driver-fields";

export const runtime = "nodejs";

// token = UUID workspace. Zapytania idą z sesją użytkownika — RLS dopuszcza
// wyłącznie admina przypiętego do tego workspace.
type Params = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { token } = await params;
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin" || profile.workspace_id !== token) return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  const supabase = await getServerSupabase();

  const { data, error } = await supabase
    .from("workspaces")
    .select("data, updated_at")
    .eq("id", token)
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { token } = await params;
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin" || profile.workspace_id !== token) return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  const body = await req.json().catch(() => null) as WorkspaceData | null;
  const supabase = await getServerSupabase();
  const { data: current, error: readError } = await supabase.from("workspaces").select("data, updated_at").eq("id", token).single();
  if (readError || !current) return NextResponse.json({ error: "Nie udało się odczytać danych" }, { status: 503 });
  const revision = req.headers.get("if-match");
  if (!revision || revision !== current.updated_at) return NextResponse.json({ error: "Dane zmieniły się lub aplikacja jest nieaktualna. Odśwież panel przed kolejnym zapisem." }, { status: 409 });
  if (!body) return NextResponse.json({ error: "Nieprawidłowe dane" }, { status: 400 });
  let recalculated: WorkspaceData;
  try {
    const candidate = await preserveWorkspaceDriverFields(current.data, body, profile.name,
      key => driverRecipient(supabase, token, key));
    checkDecisionTransitions(current.data, candidate);
    recalculated = prepareWorkspaceSave(current.data, candidate, profile.name);
  } catch (err) {
    if (err instanceof WorkspaceDriverFieldError || err instanceof WorkspaceSaveError || err instanceof ClosedPeriodError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(current.updated_at) + 1)).toISOString();

  const { data: saved, error } = await supabase
    .from("workspaces")
    .update({ data: recalculated, updated_at: updatedAt })
    .eq("id", token).eq("updated_at", revision).select("updated_at").maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!saved) return NextResponse.json({ error: "Dane zmieniły się podczas zapisu. Odśwież panel." }, { status: 409 });
  return NextResponse.json({ ok: true, data: recalculated, updated_at: saved.updated_at });
}
