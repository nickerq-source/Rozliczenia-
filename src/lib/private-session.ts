"use client";

import { clearPrivateData } from "./private-storage";
import { unsubscribePush } from "./push";
import { getBrowserSupabase } from "./supabase-browser";

export async function logoutPrivateSession() {
  try {
    await unsubscribePush();
  } catch { /* A missing push registration must not block logout. */ }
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
