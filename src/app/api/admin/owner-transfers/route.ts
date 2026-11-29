import { NextRequest, NextResponse } from "next/server";
import { getServerSupabase, getSessionProfile } from "@/lib/supabase-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { applyOwnerTransfer, OwnerTransferError, type OwnerTransferCommand } from "@/lib/owner-transfers";
import type { WorkspaceData } from "@/lib/types";

export async function POST(req: NextRequest) {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji." }, { status: 401 });
  if (profile.role !== "admin") return NextResponse.json({ error: "Brak dostępu." }, { status: 403 });
  const conflict = () => NextResponse.json({ error: "Dane zmieniły się. Odśwież panel i sprawdź historię przelewów." }, { status: 409 });
  try {
    const { revision, command } = await req.json() as { revision: string; command: OwnerTransferCommand };
    const db = await getServerSupabase();
    const { data: current, error } = await db.from("workspaces").select("data,updated_at").eq("id", profile.workspace_id).single();
    if (error || !current) throw new Error();
    if (!revision || revision !== current.updated_at) return conflict();
    const at = new Date(Math.max(Date.now(), Date.parse(revision) + 1)).toISOString();
    const id = crypto.randomUUID();
    const data = applyOwnerTransfer(current.data as WorkspaceData, command, profile.name, at, id);
    // The amount and actor/time history are persisted atomically, using the admin session and RLS.
    const saved = await db.from("workspaces").update({ data, updated_at: at }).eq("id", profile.workspace_id)
      .eq("updated_at", revision).select("updated_at").maybeSingle();
    if (saved.error) throw new Error();
    if (!saved.data) return conflict();
    const reversed = command.kind === "reverseOwnerTransfer";
    const transferId = reversed ? command.id : id;
    const entry = data.ownerTransfers?.[command.month]?.find(item => item.id === transferId);
    // The workspace journal is authoritative; a mirror failure must not invite a duplicate payment record.
    try {
      const audit = await getAdminSupabase().from("audit_log").insert({
        workspace_id: profile.workspace_id, user_id: profile.id, user_name: profile.name,
        action: reversed ? "przelew_wlasciciel_cofniety" : "przelew_wlasciciel_zapisany",
        entity: "owner_transfer", entity_id: transferId, new_value: { month: command.month, entry },
        description: `${reversed ? "Cofnięto wpis" : "Odnotowano przelew"} dla właściciela za ${command.month}/2026.`,
      });
      if (audit.error) throw new Error();
    } catch { console.error("[owner-transfers] Nie skopiowano wpisu historii do audit_log:", transferId); }
    return NextResponse.json({ data, updated_at: saved.data.updated_at });
  } catch (e) {
    if (e instanceof OwnerTransferError || e instanceof SyntaxError) return NextResponse.json({ error: e instanceof OwnerTransferError ? e.message : "Nieprawidłowy zapis polecenia." }, { status: 400 });
    return NextResponse.json({ error: "Nie potwierdzono zapisu. Przed ponowieniem sprawdź historię po odświeżeniu." }, { status: 503 });
  }
}
