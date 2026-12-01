"use client";

// Hook zarządzający stanem workspace: ładowanie, autozapis z debounce
// Dane finansowe pozostają w pamięci karty do czasu potwierdzenia zapisu na serwerze.

import { useState, useEffect, useCallback, useRef } from "react";
import { WorkspaceData, DaneMiesiaca, MiesiącId, Notatka, UstawieniaPodatkowe } from "@/lib/types";
import { domyslneDaneMiesiaca } from "@/lib/business-logic";
import { MIESIACE_ZAKRESU } from "@/lib/dates";
import { DEFAULT_FUEL_VEHICLE, recalculateWorkspaceFuelChains } from "@/lib/recalculate-fuel-chain";
import type { FleetCommand } from "@/lib/fleet-commands";
import type { Approval } from "@/lib/driver-approval";
import { invalidateEditedDays } from "@/lib/day-confirmation";
import type { OwnerTransferCommand } from "@/lib/owner-transfers";
import { mergeConfirmedMonthLocks } from "@/lib/confirmed-month-locks";
import { applyPurchaseChange, type PurchaseChange } from "@/lib/company-purchase-entry";

const DEBOUNCE_MS = 500;

function initWorkspaceData(): WorkspaceData {
  const miesiace: Partial<Record<MiesiącId, DaneMiesiaca>> = {};
  for (const m of MIESIACE_ZAKRESU) {
    miesiace[m] = domyslneDaneMiesiaca(m);
  }
  return { miesiace, vehicles: [DEFAULT_FUEL_VEHICLE] };
}

function mergeWithDefaults(remote: WorkspaceData): WorkspaceData {
  const merged = { ...remote, ...initWorkspaceData() };
  for (const m of MIESIACE_ZAKRESU) {
    if (remote.miesiace?.[m]) {
      merged.miesiace[m] = {
        ...domyslneDaneMiesiaca(m),
        ...remote.miesiace[m],
      };
    }
  }
  merged.notatki = remote.notatki ?? [];
  merged.ustawienia = remote.ustawienia ?? {};
  merged.vehicles = remote.vehicles?.length ? remote.vehicles : [DEFAULT_FUEL_VEHICLE];
  merged.podatkiOplacone = remote.podatkiOplacone; // ślad „podatki opłacone" — nie gubić przy ładowaniu
  return recalculateWorkspaceFuelChains(merged).data;
}

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

export function useWorkspace(token: string) {
  const [data, setData] = useState<WorkspaceData>(initWorkspaceData());
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [fleetBusy, setFleetBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const fleetInFlight = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Flaga: pierwsze załadowanie — nie zapisuj automatycznie od razu
  const initialized = useRef(false);
  const revision = useRef<string | null>(null);
  const lastSaved = useRef("");
  const ordinaryDirty = useRef(false);
  const saveQueue = useRef(Promise.resolve());
  const conflict = useRef(false);
  const latest = useRef(data);
  latest.current = data;

  const persist = useCallback(async (snapshot: WorkspaceData) => {
    if (!revision.current || conflict.current) throw new Error("Odśwież panel przed zapisem. Brak aktualnej wersji danych.");
    const response = await fetch(`/api/workspace/${token}`, {
      method: "PUT", headers: { "Content-Type": "application/json", "If-Match": revision.current }, body: JSON.stringify(snapshot),
    });
    const json = await response.json();
    if (response.status === 409) conflict.current = true;
    if (!response.ok) throw new Error(json.error || "Nie udało się zapisać zmian.");
    revision.current = json.updated_at;
    const confirmed = mergeConfirmedMonthLocks(snapshot, json.data);
    lastSaved.current = JSON.stringify(confirmed);
    const merged = mergeConfirmedMonthLocks(latest.current, json.data);
    if (merged !== latest.current) {
      latest.current = merged;
      setData(prev => mergeConfirmedMonthLocks(prev, json.data));
    }
    return confirmed;
  }, [token]);

  // Ładowanie danych przy pierwszym renderze
  useEffect(() => {
    const request = new AbortController();
    initialized.current = false;
    revision.current = null;
    setLoading(true);
    setLoadFailed(false);
    async function load() {
      try {
        const res = await fetch(`/api/workspace/${token}`, { signal: request.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const json = await res.json();
        if (request.signal.aborted) return;
        const loaded = mergeWithDefaults(json.data as WorkspaceData);
        revision.current = json.updated_at;
        lastSaved.current = JSON.stringify(loaded);
        setData(loaded);
        initialized.current = true;
      } catch {
        if (!request.signal.aborted) {
          setLoadFailed(true);
          setSaveStatus("error");
          setSaveError("Nie udało się pobrać rozliczenia. Sprawdź połączenie i dostęp do konta.");
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => request.abort();
  }, [token]);

  // Manual save and debounce share the queue and skip an already confirmed snapshot.
  const savePending = useCallback(() => {
    if (!initialized.current || loading || fleetInFlight.current || conflict.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const snapshot = latest.current;
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        if (JSON.stringify(snapshot) !== lastSaved.current) {
          setSaveStatus("saving");
          await persist(snapshot);
        }
        ordinaryDirty.current = JSON.stringify(latest.current) !== lastSaved.current;
        setSaveError("");
        setSaveStatus(ordinaryDirty.current ? "saving" : "saved");
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "Nie udało się zapisać zmian.");
        setSaveStatus(conflict.current ? "conflict" : "error");
      }
    });
  }, [loading, persist]);

  // Autozapis z debounce 500ms po każdej zmianie danych
  useEffect(() => {
    if (!initialized.current || loading || fleetInFlight.current || conflict.current) return;
    if (!ordinaryDirty.current && JSON.stringify(data) === lastSaved.current) return;
    ordinaryDirty.current = true;

    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveStatus("saving");

    saveTimer.current = setTimeout(savePending, DEBOUNCE_MS);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [data, loading, savePending]);

  // Both write APIs share one revision and queue. Flush ordinary edits before a payroll command.
  const saveFleet = useCallback(async (command: FleetCommand | Approval | OwnerTransferCommand): Promise<boolean> => {
    if (!initialized.current || fleetInFlight.current || loading) return false;
    fleetInFlight.current = true; setFleetBusy(true); setSaveError(""); setSaveStatus("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    try {
      await saveQueue.current;
      const snapshot = latest.current;
      if (JSON.stringify(snapshot) !== lastSaved.current) {
        await persist(snapshot);
      }
      if (!revision.current || conflict.current) throw new Error("Dane zmieniły się. Odśwież panel przed zapisem.");
      const transfer = command.kind === "ownerTransfer" || command.kind === "reverseOwnerTransfer";
      const decision = command.kind === "fuelDecision" || command.kind === "dayDecision";
      const response = await fetch(transfer ? "/api/admin/owner-transfers" : decision ? "/api/admin/driver-decision" : "/api/admin/fleet", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: revision.current, command }),
      });
      const json = await response.json();
      if (response.status === 409) conflict.current = true;
      if (!response.ok) throw new Error(json.error || "Nie udało się zapisać zmiany kierowcy.");
      const confirmed = mergeWithDefaults(json.data);
      revision.current = json.updated_at;
      lastSaved.current = JSON.stringify(confirmed);
      latest.current = confirmed;
      ordinaryDirty.current = false;
      setData(confirmed); setSaveStatus("saved");
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Nie udało się zapisać zmiany.");
      setSaveStatus(conflict.current ? "conflict" : "error");
      return false;
    } finally { fleetInFlight.current = false; setFleetBusy(false); }
  }, [loading, persist]);

  // Drafts stay outside the workspace. Publish them locally only after the revision-checked PUT succeeds.
  const savePurchase = useCallback(async (month: MiesiącId, change: PurchaseChange) => {
    if (!initialized.current || loading || fleetInFlight.current || conflict.current)
      throw new Error("Zapis jest niedostępny. Sprawdź status danych.");
    fleetInFlight.current = true;
    setFleetBusy(true);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    try {
      await saveQueue.current;
      const base = latest.current;
      const next = applyPurchaseChange(base.miesiace[month] ?? domyslneDaneMiesiaca(month), month, change);
      const snapshot = { ...base, miesiace: { ...base.miesiace, [month]: next } };
      setSaveStatus("saving");
      const confirmed = await persist(snapshot);
      latest.current = confirmed;
      setData(confirmed);
      ordinaryDirty.current = false;
      setSaveStatus("saved"); setSaveError("");
    } catch (error) {
      setSaveStatus(conflict.current ? "conflict" : "error");
      setSaveError(error instanceof Error ? error.message : "Nie zapisano kosztu.");
      throw error;
    } finally { fleetInFlight.current = false; setFleetBusy(false); }
  }, [loading, persist]);

  /** Aktualizuj dowolne pole w danych miesiąca */
  const updateMiesiac = useCallback(
    (miesiac: MiesiącId, updater: (prev: DaneMiesiaca) => DaneMiesiaca) => {
      if (fleetInFlight.current) return;
      setData((prev) =>
        recalculateWorkspaceFuelChains({
          ...prev,
          miesiace: {
            ...prev.miesiace,
            [miesiac]: (() => {
              const before = prev.miesiace[miesiac] ?? domyslneDaneMiesiaca(miesiac);
              return invalidateEditedDays(before, updater(before));
            })(),
          },
        }).data
      );
    },
    []
  );

  /** Aktualizuj całe dane workspace, gdy operacja dotyczy więcej niż jednego miesiąca. */
  const updateWorkspace = useCallback((updater: (prev: WorkspaceData) => WorkspaceData) => {
    if (fleetInFlight.current) return;
    setData((prev) => recalculateWorkspaceFuelChains(updater(prev)).data);
  }, []);

  /** Aktualizuj listę notatek workspace */
  const updateNotatki = useCallback(
    (updater: (prev: Notatka[]) => Notatka[]) => {
      if (fleetInFlight.current) return;
      setData((prev) => ({
        ...prev,
        notatki: updater(prev.notatki ?? []),
      }));
    },
    []
  );

  /** Aktualizuj ustawienia podatkowe workspace */
  const updateUstawienia = useCallback(
    (patch: Partial<UstawieniaPodatkowe>) => {
      if (fleetInFlight.current) return;
      setData((prev) => ({
        ...prev,
        ustawienia: { ...(prev.ustawienia ?? {}), ...patch },
      }));
    },
    []
  );

  return { data, loading, loadFailed, saveStatus, saveError, fleetBusy, saveFleet, savePending, savePurchase, updateMiesiac, updateWorkspace, updateNotatki, updateUstawienia };
}
