import { notificationDestination } from "../../public/notification-destination";
import { driverRecipient } from "./driver-binding-server";
import { czyWidoczneDlaKierowcy } from "./driver-visibility";
import type { DriverId } from "./admin-navigation";
import { getAdminSupabase } from "./supabase-admin";
import { parseSubscription } from "./push-subscription-policy";
import { getWebPush } from "./webpush";

interface Notice {
  workspaceId: string;
  userName: string;
  action: string;
  description: string;
  url: string;
  recipientDriverKey?: DriverId;
  recipientProfileId?: string | null;
}

type Recipient = { id: string; user_id: string; subscription: unknown };

export async function notifyScoped(notice: Notice) {
  return dispatch(notice, true);
}

// The decision transaction has already written the admin notification.
export function pushRecordedDecision(workspaceId: string, description: string, url: string) {
  return dispatch({ workspaceId, description, url, userName: "", action: "driver_decision" }, false);
}

async function dispatch(notice: Notice, record: boolean) {
  const { workspaceId, userName, action, description } = notice;
  const url = notificationDestination(notice.url);
  if (!url) throw new Error("Nieprawidłowy adres powiadomienia.");
  const db = getAdminSupabase();
  const wp = getWebPush();
  const result = { configured: !!wp, subscriptions: 0, sent: 0, failed: 0, removed: 0 };

  const candidate = czyWidoczneDlaKierowcy(action) && notice.recipientDriverKey
    ? await driverRecipient(db, workspaceId, notice.recipientDriverKey) : null;
  const note = action === "notatka_kierowca" || action === "przypomnienie_kierowca";
  const target = candidate && ((!note && notice.recipientProfileId === undefined) || notice.recipientProfileId === candidate)
    ? candidate : null;
  const driverOnly = action === "przypomnienie_kierowca";
  if (driverOnly && !target) return result;

  if (record) {
    const { error } = await db.from("notifications_log").insert({
    workspace_id: workspaceId, recipient_profile_id: target, user_name: userName, action, description, url, read: false,
  });
    if (error) throw new Error("Nie zapisano powiadomienia.");
  }
  if (!wp) return result;

  // Query the current profile role and workspace together with the verified device.
  // An absent profile, a stale workspace or an error cannot widen the audience.
  const getDevices = (role: "admin" | "driver") => db.from("push_subscriptions")
    .select("id,user_id,subscription,profiles!inner(id)")
    .eq("workspace_id", workspaceId).eq("ownership_verified", true)
    .eq("profiles.workspace_id", workspaceId).eq("profiles.role", role);
  const admins = driverOnly ? null : await getDevices("admin");
  const driver = target ? await getDevices("driver").eq("user_id", target) : null;
  if (admins?.error || driver?.error) return result;
  const deliver = async (row: Recipient, destination: string) => {
    const sub = parseSubscription(row.subscription);
    if (!row.user_id || !sub) return;
    result.subscriptions++;
    try {
      await wp.sendNotification(sub, JSON.stringify({ title: "PapiTrans", body: description, url: destination }));
      result.sent++;
    } catch (e) {
      result.failed++;
      if ([404, 410].includes((e as { statusCode?: number })?.statusCode ?? 0)) {
        const deleted = await db.from("push_subscriptions").delete({ count: "exact" })
          .eq("id", row.id).eq("workspace_id", workspaceId).eq("user_id", row.user_id)
          .eq("subscription->>endpoint", sub.endpoint);
        if (!deleted.error) result.removed += deleted.count ?? 0;
      }
    }
  };
  await Promise.all([
    ...(admins?.data ?? []).map(row => deliver(row, url.startsWith("/driver") ? "/admin?zakladka=wiadomosci" : url)),
    ...(driver?.data ?? []).filter(row => row.user_id === target)
      .map(row => deliver(row, url.startsWith("/driver") ? url : "/driver")),
  ]);
  return result;
}
