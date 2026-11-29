import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron";
import { Notatka, WorkspaceData } from "@/lib/types";
import { notifyScoped } from "@/lib/scoped-push";
import { driverRecipient, isDriverKey } from "@/lib/driver-binding-server";
import { isOwnerNote } from "@/lib/driver-access";
import type { DriverId } from "@/lib/admin-navigation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface WorkspaceRow {
  id: string;
  updated_at: string;
  data: WorkspaceData | null;
}

function warsawDateISO(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function warsawHour(date = new Date()): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  return Number(hour);
}

/**
 * Przypomnienia o notatkach do kierowcy. Cron ma chodzić rano; sprawdzamy datę
 * w strefie Europe/Warsaw i zapisujemy reminderSentAt w JSONB, żeby nie wysłać
 * drugi raz po redeployu albo ręcznym wywołaniu.
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Brak autoryzacji" }, { status: 401 });
  }

  try {
    const admin = getAdminSupabase();
    const todayISO = warsawDateISO();
    const hour = warsawHour();
    const force = new URL(req.url).searchParams.get("force") === "1";
    if (!force && hour !== 9) {
      return NextResponse.json({ ok: true, skipped: true, reason: "not_9_warsaw", hour });
    }
    const now = new Date().toISOString();

    const { data: workspaces, error } = await admin
      .from("workspaces")
      .select("id, data, updated_at");
    if (error || !workspaces) {
      return NextResponse.json({ ok: false, error: error?.message }, { status: 500 });
    }

    let sent = 0;
    let marked = 0;

    for (const ws of workspaces as WorkspaceRow[]) {
      const wsData = (ws.data ?? {}) as WorkspaceData;
      const notes = wsData.notatki ?? [];
      const due = (n: Notatka) => n.kanal === "kierowca" && !n.odKierowcy &&
        n.dataWydarzenia === todayISO && !n.reminderSentAt && isDriverKey(n.driverId) && !!n.driverProfileId;
      const recipients = new Map<DriverId, string | null>();
      for (const n of notes) {
        if (due(n) && n.driverId && !recipients.has(n.driverId)) {
          recipients.set(n.driverId, await driverRecipient(admin, ws.id, n.driverId));
        }
      }
      const reminders: { recipientDriverKey: DriverId; recipientProfileId: string; description: string }[] = [];
      const notatki = notes.map(n => {
        const profileId = n.driverId && recipients.get(n.driverId);
        if (!due(n) || !n.driverId || !profileId || !isOwnerNote(n, profileId, n.driverId)) return n;
        reminders.push({ recipientDriverKey: n.driverId, recipientProfileId: profileId,
          description: `Dziś: ${n.tresc.slice(0, 80)}${n.tresc.length > 80 ? "…" : ""}` });
        return { ...n, reminderSentAt: now };
      });

      if (reminders.length) {
        const nextData: WorkspaceData = { ...wsData, notatki };
        const { data: saved, error: saveErr } = await admin
          .from("workspaces")
          .update({ data: nextData, updated_at: now })
          .eq("id", ws.id).eq("updated_at", ws.updated_at).select("id").maybeSingle();
        if (saveErr) throw new Error(saveErr.message);
        if (!saved) continue;
        marked += reminders.length;
        for (const reminder of reminders) {
          const push = await notifyScoped({ ...reminder, workspaceId: ws.id, userName: "system",
            action: "przypomnienie_kierowca", url: "/driver?tab=wiadomosci" });
          sent += push.sent;
        }
      }
    }

    return NextResponse.json({ ok: true, date: todayISO, hour, reminders: marked, sent });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Błąd serwera" },
      { status: 503 }
    );
  }
}
