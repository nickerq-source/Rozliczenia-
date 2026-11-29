import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { cronAuthorized, notifyWorkspace } from "@/lib/cron";
import { DaneMiesiaca, MiesiącId, WorkspaceData } from "@/lib/types";
import { MIESIACE_ZAKRESU } from "@/lib/dates";
import { getInvoiceWeekIndex } from "@/lib/invoice-weeks";
import { isNewlyOverdue } from "@/lib/invoice-payment-status";
import { transferDate } from "@/lib/owner-transfers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Keep the deployed cron URL; only an administrator can confirm receipt of money.
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Brak autoryzacji" }, { status: 401 });
  }

  try {
    const admin = getAdminSupabase();
    const { data: workspaces, error } = await admin
      .from("workspaces")
      .select("id, data, updated_at");
    if (error || !workspaces) {
      return NextResponse.json({ ok: false, error: error?.message }, { status: 500 });
    }

    const today = transferDate();
    let changed = 0;

    for (const ws of workspaces) {
      const wsData = ws.data as WorkspaceData;
      let dirty = false;
      const events: { id: string; status: string | undefined; weekNumber: number }[] = [];

      for (const m of MIESIACE_ZAKRESU) {
        const dane = wsData.miesiace?.[m as MiesiącId] as DaneMiesiaca | undefined;
        if (!dane?.faktury || dane.zamkniety?.locked) continue;

        dane.faktury = dane.faktury.map((f, i) => {
          if (!isNewlyOverdue(f, today)) return f;
          const weekNumber = getInvoiceWeekIndex(f, i, m as MiesiącId) + 1;
          dirty = true;
          events.push({ id: f.id, status: f.status, weekNumber });
          return { ...f, status: "opozniona" as const };
        });
      }

      if (dirty) {
        const saved = await admin
          .from("workspaces")
          .update({ data: wsData, updated_at: new Date().toISOString() })
          .eq("id", ws.id).eq("updated_at", ws.updated_at).select("id").maybeSingle();
        if (saved.error) throw new Error(saved.error.message);
        if (!saved.data) continue;
        changed += events.length;
        for (const event of events) {
          const description = `Minął termin płatności faktury (tydzień ${event.weekNumber}). Sprawdź wpływ na konto.`;
          await admin.from("audit_log").insert({ workspace_id: ws.id, user_name: "system", action: "faktura_po_terminie", entity: "invoice", entity_id: event.id, old_value: { status: event.status }, new_value: { status: "opozniona" }, description });
          await notifyWorkspace(ws.id, "faktura_po_terminie", description).catch(() => {});
        }
      }
    }

    return NextResponse.json({ ok: true, changed });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Błąd serwera" },
      { status: 503 }
    );
  }
}
