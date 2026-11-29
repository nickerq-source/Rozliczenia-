import { NextRequest, NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/supabase-server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { isPushEndpoint, parseSubscription } from "@/lib/push-subscription-policy";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin" && !(profile.role === "driver" && profile.driverOwner)) {
    return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const subscription = parseSubscription(body?.subscription);
  if (!subscription) return NextResponse.json({ error: "Nieprawidłowa subskrypcja" }, { status: 400 });

  try {
    const { data, error } = await getAdminSupabase().rpc("register_owned_push_subscription", {
      p_workspace_id: profile.workspace_id, p_user_id: profile.id,
      p_user_name: profile.name, p_subscription: subscription,
    });
    if (error) throw error;
    if (data !== true) {
      return NextResponse.json({ error: "To urządzenie wymaga nowej subskrypcji." }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Nie zapisano subskrypcji." }, { status: 503 });
  }
}

export async function DELETE(req: NextRequest) {
  const profile = await getSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!isPushEndpoint(body?.endpoint)) return NextResponse.json({ error: "Nieprawidłowy adres subskrypcji" }, { status: 400 });
  try {
    const { error } = await getAdminSupabase().from("push_subscriptions").delete()
      .eq("workspace_id", profile.workspace_id).eq("user_id", profile.id).eq("ownership_verified", true)
      .eq("subscription->>endpoint", body.endpoint);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Nie usunięto subskrypcji." }, { status: 503 });
  }
}
