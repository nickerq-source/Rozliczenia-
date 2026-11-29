"use client";

import { useEffect } from "react";
import { clearPrivateData, purgeLegacyWorkspace } from "@/lib/private-storage";
import { getBrowserSupabase } from "@/lib/supabase-browser";

export function PrivateSessionGuard() {
  useEffect(() => {
    purgeLegacyWorkspace();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && window.location.pathname !== "/login") window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    const session = process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      ? getBrowserSupabase().auth.onAuthStateChange((event, current) => {
      if (event === "INITIAL_SESSION" && !current) clearPrivateData();
      if (event === "SIGNED_OUT") {
        clearPrivateData();
        if (window.location.pathname !== "/login") window.location.replace("/login");
      }
    }) : null;
    return () => {
      session?.data.subscription.unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return null;
}
