import { NextRequest, NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import type { DriverId } from "@/lib/admin-navigation";
import { isOwnerNote } from "@/lib/driver-access";
import { notifyScoped } from "@/lib/scoped-push";
import { MIESIACE_ZAKRESU } from "@/lib/dates";
import { Notatka, WorkspaceData } from "@/lib/types";

export const runtime = "nodejs";

function unreadDriverNotes(notatki: Notatka[], profileId: string, driver: DriverId): number {
  return notatki.filter(
    (n) => isOwnerNote(n, profileId, driver) && !n.odKierowcy && !n.readByDriverAt
  ).length;
}

/** Bieżący miesiąc w dozwolonym zakresie (fallback: pierwszy) */
function biezacyMiesiac(): number {
  const m = new Date().getMonth() + 1;
  return MIESIACE_ZAKRESU.includes(m as (typeof MIESIACE_ZAKRESU)[number]) ? m : MIESIACE_ZAKRESU[0];
}

/**
 * Wątek notatek admin ↔ kierowca. Kierowca widzi i pisze TYLKO kanał
 * "kierowca" — wewnętrznych notatek adminów nie dostaje. Zapis przez service
 * role (kierowca nie ma RLS do workspaces).
 */
export async function GET() {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  const driver = profile.driverOwner;
  if (!driver) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  const { data: ws, error } = await getAdminSupabase()
    .from("workspaces")
    .select("data, updated_at")
    .eq("id", profile.workspace_id)
    .single();
  if (error || !ws) {
    return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
  }

  const wsData = (ws.data ?? {}) as WorkspaceData;
  const wszystkie = wsData.notatki ?? [];
  const notatki = wszystkie
    .filter((n) => isOwnerNote(n, profile.id, driver))
    .map((n) => ({
      id: n.id,
      tresc: n.tresc,
      autor: n.autor,
      odKierowcy: !!n.odKierowcy,
      dataWydarzenia: n.dataWydarzenia ?? null,
      readByDriverAt: n.readByDriverAt ?? null,
      dataUtworzenia: n.dataUtworzenia,
    }))
    .sort((a, b) => (a.dataUtworzenia < b.dataUtworzenia ? 1 : -1));

  return NextResponse.json({ notatki, unreadCount: unreadDriverNotes(wszystkie, profile.id, driver) });
}

export async function POST(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  const driver = profile.driverOwner;
  if (!driver) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  let body: { tresc?: string };
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON" }, { status: 400 });
  }
  const tresc = typeof body.tresc === "string" ? body.tresc.trim() : "";
  if (!tresc) return NextResponse.json({ error: "Pusta wiadomość" }, { status: 400 });

  const admin = getAdminSupabase();
  const { data: ws, error } = await admin
    .from("workspaces")
    .select("data, updated_at")
    .eq("id", profile.workspace_id)
    .single();
  if (error || !ws) {
    return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
  }

  const wsData = (ws.data ?? {}) as WorkspaceData;
  const nowa: Notatka = {
    id: crypto.randomUUID(),
    tresc: tresc.slice(0, 2000),
    dataUtworzenia: new Date().toISOString(),
    autor: profile.name,
    miesiac: biezacyMiesiac(),
    kanal: "kierowca",
    driverId: driver,
    driverProfileId: profile.id,
    odKierowcy: true,
  };
  const nowaData: WorkspaceData = { ...wsData, notatki: [nowa, ...(wsData.notatki ?? [])] };

  const { error: saveErr } = await admin
    .from("workspaces")
    .update({ data: nowaData, updated_at: new Date(Math.max(Date.now(), Date.parse(ws.updated_at) + 1)).toISOString() })
    .eq("id", profile.workspace_id).eq("updated_at", ws.updated_at).select("id").single();
  if (saveErr?.code === "PGRST116") return NextResponse.json({ error: "Dane zmienily sie podczas zapisu. Odswiez i sprobuj ponownie." }, { status: 409 });
  if (saveErr) return NextResponse.json({ error: "Nie udało się zapisać zmian." }, { status: 503 });

  // Powiadom adminów (action notatka_od_kierowcy) + push (z pominięciem autora)
  const opis = `${profile.name} napisał: ${tresc.slice(0, 60)}${tresc.length > 60 ? "…" : ""}`;
  const url = `/admin?zakladka=wiadomosci`;
  try {
    await admin.from("audit_log").insert({
      workspace_id: profile.workspace_id,
      user_id: profile.id,
      user_name: profile.name,
      action: "notatka_od_kierowcy",
      entity: "note",
      entity_id: nowa.id,
      description: opis,
    });
    await notifyScoped({ workspaceId: profile.workspace_id, userName: profile.name, action: "notatka_od_kierowcy", description: opis, url });
  } catch (e) {
    console.error("[driver/notes] notify error", e);
  }

  return NextResponse.json({ ok: true, notatka: { id: nowa.id, tresc: nowa.tresc, autor: nowa.autor, odKierowcy: true, dataUtworzenia: nowa.dataUtworzenia } });
}

export async function PATCH(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  const driver = profile.driverOwner;
  if (!driver) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  let body: { id?: string; action?: "read" };
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON" }, { status: 400 });
  }

  if (!body.id || body.action !== "read") {
    return NextResponse.json({ error: "Nieprawidłowa akcja" }, { status: 400 });
  }

  const admin = getAdminSupabase();
  const { data: ws, error } = await admin
    .from("workspaces")
    .select("data, updated_at")
    .eq("id", profile.workspace_id)
    .single();
  if (error || !ws) {
    return NextResponse.json({ error: "Workspace nie znaleziony" }, { status: 404 });
  }

  const wsData = (ws.data ?? {}) as WorkspaceData;
  let found = false;
  const now = new Date(Math.max(Date.now(), Date.parse(ws.updated_at) + 1)).toISOString();
  const notatki = (wsData.notatki ?? []).map((n) => {
    if (n.id !== body.id || !isOwnerNote(n, profile.id, driver) || n.odKierowcy) return n;
    found = true;
    return {
      ...n,
      readByDriverAt: n.readByDriverAt ?? now,
      readByDriverId: n.readByDriverId ?? profile.id,
    };
  });

  if (!found) {
    return NextResponse.json({ error: "Wiadomość nie znaleziona" }, { status: 404 });
  }

  const nowaData: WorkspaceData = { ...wsData, notatki };
  const { error: saveErr } = await admin
    .from("workspaces")
    .update({ data: nowaData, updated_at: now })
    .eq("id", profile.workspace_id).eq("updated_at", ws.updated_at).select("id").single();
  if (saveErr?.code === "PGRST116") return NextResponse.json({ error: "Dane zmienily sie podczas zapisu. Odswiez i sprobuj ponownie." }, { status: 409 });
  if (saveErr) return NextResponse.json({ error: "Nie udało się zapisać zmian." }, { status: 503 });

  return NextResponse.json({ ok: true, readAt: now, unreadCount: unreadDriverNotes(notatki, profile.id, driver) });
}
