import { NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { DRIVER_VISIBLE_ACTIONS } from "@/lib/driver-visibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Powiadomienia dla kierowcy. Kierowca NIE widzi wewnętrznych zdarzeń (faktury,
 * koszty, ustawienia, wewnętrzne notatki). Whitelist akcji ogranicza wynik do
 * spraw kierowcy: dniówka/wypłata, obciążenia, notatki do niego.
 */
const DOZWOLONE_AKCJE = DRIVER_VISIBLE_ACTIONS as readonly string[];

export async function GET() {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (!profile.driverOwner) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  const { data, error } = await getAdminSupabase()
    .from("notifications_log")
    .select("id, action, description, read, created_at")
    .eq("workspace_id", profile.workspace_id)
    .eq("recipient_profile_id", profile.id)
    .in("action", DOZWOLONE_AKCJE)
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) {
    return NextResponse.json({ error: "Nie udało się pobrać powiadomień." }, { status: 503 });
  }

  // Bez url — linki prowadzą do /admin, kierowca i tak ich nie otworzy.
  const notifications = (data ?? []).map((n) => ({
    id: n.id,
    action: n.action,
    description: n.description,
    created_at: n.created_at,
    read: n.read,
  }));

  return NextResponse.json({ notifications });
}

export async function PATCH(request: Request) {
  const profile = await getBoundSessionProfile();
  if (!profile?.driverOwner) return NextResponse.json({ error: "Brak dostępu" }, { status: profile ? 403 : 401 });
  const body = await request.json().catch(() => null);
  if (body?.action !== "read" || typeof body.id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.id)) {
    return NextResponse.json({ error: "Nieprawidłowe powiadomienie." }, { status: 400 });
  }
  const result = await getAdminSupabase().from("notifications_log").update({ read: true })
    .eq("workspace_id", profile.workspace_id).eq("recipient_profile_id", profile.id).in("action", DOZWOLONE_AKCJE)
    .eq("id", body.id).select("id").maybeSingle();
  if (result.error) return NextResponse.json({ error: "Nie udało się zapisać zmian." }, { status: 503 });
  if (!result.data) return NextResponse.json({ error: "Nie znaleziono powiadomienia." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
