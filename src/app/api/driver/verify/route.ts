import { NextRequest, NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { notifyScoped } from "@/lib/scoped-push";
import { MIESIACE_ZAKRESU, getDniMiesiaca } from "@/lib/dates";
import { driverPayrollMonth } from "@/lib/driver-payroll";
import { DaneMiesiaca, MiesiącId, WorkspaceData, ZgloszenieDnia } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Weryfikacja dnia przez kierowcę.
 * body: { miesiac, dzien, akcja: "akceptuj" | "zglos", kolkaProponowane?, uwaga? }
 *
 * Kierowca nie ma RLS-owego dostępu do workspaces — zapis idzie przez service
 * role (read-modify-write tablicy `zgloszenia` w danych miesiąca). Zgłoszenie
 * błędu generuje powiadomienie (+ push) do adminów z deep-linkiem do kosztów.
 */
export async function POST(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (!profile.driverOwner) {
    return NextResponse.json({ error: "Tylko dla kierowcy" }, { status: 403 });
  }

  let body: {
    miesiac?: number;
    dzien?: string;
    dayVersion?: string;
    akcja?: "akceptuj" | "zglos";
    kolkaProponowane?: number;
    uwaga?: string;
  };
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON" }, { status: 400 });
  }

  const miesiac = Number(body.miesiac) as MiesiącId;
  const dzien = body.dzien;
  const akcja = body.akcja;
  if (!MIESIACE_ZAKRESU.includes(miesiac) || !dzien || !getDniMiesiaca(miesiac).includes(dzien) || (akcja !== "akceptuj" && akcja !== "zglos")) {
    return NextResponse.json({ error: "Brak wymaganych pól" }, { status: 400 });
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
  const dane = (wsData.miesiace?.[miesiac] ?? { dni: {} }) as DaneMiesiaca;
  const driver = profile.driverOwner;
  const day = driverPayrollMonth(driver, profile.id, miesiac, wsData).dni.find(d => d.data === dzien);
  if (!day || dane.zamkniety?.locked) return NextResponse.json({ error: "Nie można zmienić tego dnia." }, { status: 409 });
  const version = day.dayVersion;
  if (body.dayVersion !== version) return NextResponse.json({ error: "Dzień zmienił się. Odśwież wypłatę przed potwierdzeniem." }, { status: 409 });
  if (akcja === "zglos" && body.kolkaProponowane !== undefined &&
      (!Number.isSafeInteger(body.kolkaProponowane) || body.kolkaProponowane < 0)) {
    return NextResponse.json({ error: "Podaj nieujemną liczbę całkowitą kółek." }, { status: 400 });
  }
  const kolkaSystem = day.kolka;

  const zgloszenia: ZgloszenieDnia[] = [...((driver === "rafal" ? dane.rafal?.zgloszenia : dane.zgloszenia) ?? [])];
  const istniejacyIdx = zgloszenia.findIndex((z) => z.dzien === dzien && z.profileId === profile.id);

  const wpis: ZgloszenieDnia = {
    id: istniejacyIdx >= 0 ? zgloszenia[istniejacyIdx].id : crypto.randomUUID(),
    dzien,
    profileId: profile.id,
    dayVersion: version,
    kolkaSystem,
    utworzono: new Date().toISOString(),
    status: akcja === "akceptuj" ? "zaakceptowany" : "zgloszony",
  };

  if (akcja === "zglos") {
    wpis.kolkaProponowane = body.kolkaProponowane;
    wpis.uwaga = typeof body.uwaga === "string" ? body.uwaga.trim().slice(0, 1000) || undefined : undefined;
  }

  if (istniejacyIdx >= 0) zgloszenia[istniejacyIdx] = wpis;
  else zgloszenia.push(wpis);

  const nowaData: WorkspaceData = {
    ...wsData,
    miesiace: {
      ...wsData.miesiace,
      [miesiac]: driver === "rafal" ? { ...dane, rafal: { days: [], ...dane.rafal, zgloszenia } } : { ...dane, zgloszenia },
    },
  };

  const savedAt = new Date(Math.max(Date.now(), Date.parse(ws.updated_at) + 1)).toISOString();
  const { error: saveErr } = await admin
    .from("workspaces")
    .update({ data: nowaData, updated_at: savedAt })
    .eq("id", profile.workspace_id).eq("updated_at", ws.updated_at).select("id").single();

  if (saveErr?.code === "PGRST116") return NextResponse.json({ error: "Dane zmienily sie podczas zapisu. Odswiez i sprobuj ponownie." }, { status: 409 });
  if (saveErr) {
    return NextResponse.json({ error: "Nie udało się zapisać zmian." }, { status: 503 });
  }

  if (akcja === "akceptuj") {
    const audit = await admin.from("audit_log").insert({
      workspace_id: profile.workspace_id, user_id: profile.id, user_name: profile.name,
      action: "dzien_potwierdzony", entity: "payroll_day", entity_id: dzien,
      new_value: { dayVersion: version, revision: savedAt }, description: `Potwierdzono dzień ${dzien}.`,
    });
    return NextResponse.json({ ok: true, warning: audit.error ? "Zapisano potwierdzenie, ale nie zapisano wpisu w historii." : undefined });
  }

  // Zgłoszenie błędu → powiadomienie + push do adminów
  if (akcja === "zglos") {
    const dzienNr = dzien.slice(8);
    const propozycja =
      wpis.kolkaProponowane !== undefined
        ? ` (${kolkaSystem} → ${wpis.kolkaProponowane} kółek)`
        : "";
    const opis = `${profile.name} zgłosił błąd w dniu ${dzienNr}.${String(miesiac).padStart(2, "0")}${propozycja}${wpis.uwaga ? ` — „${wpis.uwaga}”` : ""}`;
    const url = `/admin?menu=kierowcy&kierowca=${driver}&widok=wyplata&miesiac=${miesiac}&zakladka=koszty&zgloszenie=${encodeURIComponent(wpis.id)}`;

    try {
      const { error: auditErr } = await admin.from("audit_log").insert({
        workspace_id: profile.workspace_id,
        user_id: profile.id,
        user_name: profile.name,
        action: "zgloszenie_dnia",
        entity: "payroll_day",
        entity_id: dzien,
        old_value: { kolka: kolkaSystem },
        new_value: { kolka: wpis.kolkaProponowane ?? null, uwaga: wpis.uwaga ?? null, revision: savedAt },
        description: opis,
      });
      if (auditErr) {
        throw new Error(`audit_log: ${auditErr.message}`);
      }

      await notifyScoped({ workspaceId: profile.workspace_id, userName: profile.name, action: "zgloszenie_dnia", description: opis, url });
    } catch (e) {
      console.error("[driver/verify] notification error", e);
      // Powiadomienie nieobowiązkowe — zgłoszenie i tak zapisane
    }
  }

  return NextResponse.json({ ok: true });
}
