/** Delete only PapiTrans private data, not browser preferences or other apps' keys. */
export function purgePrivateStorage(storage: Storage) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key && (key.startsWith("flota2026_") || key.startsWith("papitrans:rafal-calendar:") ||
      key === "papitrans_user" || key === "papitrans_push_enabled")) storage.removeItem(key);
  }
}

export function clearPrivateData() {
  for (const key of ["localStorage", "sessionStorage"] as const) {
    try { purgePrivateStorage(window[key]); } catch { /* Storage may be disabled. */ }
  }
}

export function purgeLegacyWorkspace() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith("flota2026_")) localStorage.removeItem(key);
    }
  } catch { /* No persistent storage available. */ }
}
