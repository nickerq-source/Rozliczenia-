"use client";

import { clearPrivateData } from "./private-storage";
import { unsubscribePush } from "./push";
import { getBrowserSupabase } from "./supabase-browser";

export async function logoutPrivateSession() {
  try {
    await unsubscribePush();
  } catch { /* A missing push registration must not block logout. */ }
  try {
    const registration = await navigator.serviceWorker?.getRegistration("/");
    (await registration?.getNotifications())?.forEach(notice => notice.close());
  } catch { /* Not all mobile browsers expose delivered notifications. */ }
  clearPrivateData();
  try {
    const { error } = await getBrowserSupabase().auth.signOut();
    if (error) throw error;
  } catch {
    window.alert("Nie udało się potwierdzić wylogowania. Sprawdź połączenie i spróbuj ponownie.");
    return;
  }
  window.location.replace("/login");
}
