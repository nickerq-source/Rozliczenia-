"use client";

// Klient Web Push: rejestracja Service Workera, subskrypcja, wysyłka zdarzeń.
// Zdarzenia idą przez /api/audit → audit_log + notifications_log + push.

import { logChange } from "./audit";

export const USER_KEY = "papitrans_user";
export const PUSH_ENABLED_KEY = "papitrans_push_enabled";

export function getUserName(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(USER_KEY) ?? "";
}

export function setUserName(name: string) {
  localStorage.setItem(USER_KEY, name.trim());
}

/** Czy ta przeglądarka obsługuje Web Push */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const arr = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

/** Zarejestruj SW i subskrybuj push; subskrypcja przypisana do zalogowanego konta. */
export async function subscribePush(): Promise<boolean> {
  if (!pushSupported()) return false;

  const permission = await Notification.requestPermission();
  if (permission !== "granted") return false;

  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  const create = () => reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
  });
  const register = (subscription: PushSubscription) => fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  try {
    sub ??= await create();
    let res = await register(sub);
    if (res.status === 409) {
      // A previous account or a pre-migration row. Never adopt that endpoint.
      if (!await sub.unsubscribe()) throw new Error("Nie usunięto poprzedniej subskrypcji.");
      sub = await create();
      res = await register(sub);
    }
    if (!res.ok) throw new Error("Nie zapisano subskrypcji.");
    localStorage.setItem(PUSH_ENABLED_KEY, "2");
    return true;
  } catch {
    await sub?.unsubscribe().catch(() => false);
    localStorage.removeItem(PUSH_ENABLED_KEY);
    return false;
  }
}

/** Wyłącz subskrypcję na tym urządzeniu */
export async function unsubscribePush(): Promise<void> {
  try { localStorage.removeItem(PUSH_ENABLED_KEY); } catch { /* Storage can be disabled. */ }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  if (!reg) return;
  try {
    const sub = await reg.pushManager?.getSubscription();
    if (!sub) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      // Independent attempts, even for synchronous errors in older browsers.
      const [server, browser] = await Promise.allSettled([
        Promise.resolve().then(() => fetch("/api/push/subscribe", {
          method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }), signal: controller.signal,
        })),
        Promise.resolve().then(() => sub.unsubscribe()),
      ]);
      if (!(browser.status === "fulfilled" && browser.value) && !(server.status === "fulfilled" && server.value.ok)) {
        throw new Error("Nie udało się wyłączyć powiadomień na tym urządzeniu.");
      }
    } finally {
      clearTimeout(timer);
    }
  } finally {
    const displayed = await reg.getNotifications?.().catch(() => []);
    displayed?.forEach(notification => notification.close());
  }
}

/** Czy push jest aktywny na tym urządzeniu (zgoda + subskrypcja) */
export async function isPushActive(): Promise<boolean> {
  if (!pushSupported()) return false;
  if (Notification.permission !== "granted") return false;
  try {
    if (localStorage.getItem(PUSH_ENABLED_KEY) !== "2") return false;
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    return !!(await reg?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

export type PushEventType = "faktura" | "notatka" | "koszt";

/** Zgłoś zdarzenie: audit log + powiadomienia + push (fire-and-forget) */
export function sendPushEvent(opts: {
  token: string; // workspace id (autoryzację i tak robi serwer z sesji)
  author: string;
  eventType: PushEventType;
  body: string;
  url?: string;
}) {
  logChange({
    workspaceId: opts.token,
    userName: opts.author,
    action: opts.eventType,
    entity: opts.eventType,
    description: opts.body,
    url: opts.url,
  });
}
