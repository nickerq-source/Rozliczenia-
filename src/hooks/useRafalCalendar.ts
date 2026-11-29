"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveStatus } from "./useWorkspace";
import { MIESIACE_ZAKRESU } from "@/lib/dates";
import type { FleetDay } from "@/lib/fleet";
import { validateFleetDay, type FleetCommand } from "@/lib/fleet-commands";
import { calendarDraftConflicts, restoreCalendarDrafts, sameCalendarDay, type CalendarDrafts } from "@/lib/rafal-calendar";
import type { MiesiącId, WorkspaceData } from "@/lib/types";

type Entry = { drafts: CalendarDrafts; due: number | null; error: string };
type Entries = Partial<Record<MiesiącId, Entry>>;
const blank: Entry = { drafts: {}, due: null, error: "" };
const key = (token: string, m: number) => `papitrans:rafal-calendar:${token}:${m}`;

// The queue lives in the workspace so changing driver, tab or month does not cancel a pending save.
export function useRafalCalendar(token: string, enabled: boolean, data: WorkspaceData, busy: boolean, status: SaveStatus,
  save: (command: FleetCommand) => Promise<boolean>) {
  const [entries, setEntries] = useState<Entries>({});
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  const flight = useRef<{ month: MiesiącId; drafts: CalendarDrafts } | null>(null);
  const hydrated = useRef(false);
  useEffect(() => {
    if (!enabled || hydrated.current) return;
    hydrated.current = true;
    const restored: Entries = {};
    for (const month of MIESIACE_ZAKRESU) {
      try {
        const raw = sessionStorage.getItem(key(token, month));
        if (raw) restored[month] = { ...blank, drafts: restoreCalendarDrafts(raw, month, data.miesiace[month]?.rafal?.days ?? []) };
      } catch { setStorageError("Nie udało się odczytać lokalnego szkicu. Sprawdź wpisane dni."); }
    }
    setEntries(restored); setReady(true);
  }, [enabled, token, data]);

  useEffect(() => {
    if (!ready) return;
    let pending = false;
    for (const month of MIESIACE_ZAKRESU) {
      const entry = entries[month];
      if (!entry) continue;
      const dirty = Object.keys(entry.drafts).length > 0;
      pending ||= dirty;
      try {
        if (dirty) sessionStorage.setItem(key(token, month), JSON.stringify(entry.drafts));
        else sessionStorage.removeItem(key(token, month));
      } catch { setStorageError("Nie można zachować szkicu na tym urządzeniu. Zaczekaj na potwierdzenie zapisu przed zamknięciem karty."); }
    }
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [ready, entries, token]);

  const change = (month: MiesiącId, value: FleetDay) => {
    const stored = data.miesiace[month]?.rafal?.days.find(d => d.date === value.date) ?? null;
    const sending = flight.current?.month === month && flight.current.drafts[value.date];
    const due = Date.now() + 500;
    setEntries(prev => {
      const drafts = { ...prev[month]?.drafts };
      const base = drafts[value.date] ? drafts[value.date].base : stored;
      if (!sending && sameCalendarDay(base, value)) delete drafts[value.date];
      else drafts[value.date] = { base, value };
      return { ...prev, [month]: { drafts, due, error: "" } };
    });
  };
  const submit = useCallback(async (month: MiesiącId) => {
    const entry = entries[month];
    const saved = data.miesiace[month]?.rafal?.days ?? [];
    if (!ready || !enabled || busy || flight.current || status === "conflict" || data.miesiace[month]?.zamkniety?.locked
      || !entry || calendarDraftConflicts(entry.drafts, saved).length) return;
    const days = Object.values(entry.drafts).map(d => d.value);
    if (!days.length) return;
    const fail = (error: string) => setEntries(prev => ({ ...prev, [month]: { ...(prev[month] ?? blank), error, due: null } }));
    try { days.forEach(day => validateFleetDay(day, month)); }
    catch (e) { fail(e instanceof Error ? e.message : "Sprawdź wpisane dni."); return; }
    flight.current = { month, drafts: entry.drafts };
    try {
      if (!await save({ kind: "days", month, days })) throw new Error();
      setEntries(prev => {
        const current = prev[month] ?? blank;
        const drafts = { ...current.drafts };
        for (const day of days) {
          const newer = drafts[day.date];
          if (!newer || sameCalendarDay(newer.value, day)) delete drafts[day.date];
          else drafts[day.date] = { base: day, value: newer.value };
        }
        return { ...prev, [month]: { ...current, drafts, error: "", due: Object.keys(drafts).length ? current.due : null } };
      });
    } catch { fail("Nie zapisano dni. Szkic pozostał na tym urządzeniu. Ponów zapis po sprawdzeniu połączenia."); }
    finally { flight.current = null; }
  }, [ready, enabled, entries, data, busy, status, save]);
  useEffect(() => {
    if (!ready || !enabled || busy || flight.current || status === "conflict") return;
    const next = MIESIACE_ZAKRESU.filter(m => {
      const e = entries[m];
      return e && e.due !== null && Object.keys(e.drafts).length && !data.miesiace[m]?.zamkniety?.locked
        && !calendarDraftConflicts(e.drafts, data.miesiace[m]?.rafal?.days ?? []).length;
    }).sort((a, b) => entries[a]!.due! - entries[b]!.due!)[0];
    if (!next) return;
    const timer = setTimeout(() => void submit(next), Math.max(0, entries[next]!.due! - Date.now()));
    return () => clearTimeout(timer);
  }, [ready, enabled, entries, data, busy, status, submit]);
  return {
    ready, storageError, entries, savingMonth: busy ? flight.current?.month : null,
    change, submit, discard: (month: MiesiącId) => {
      if (flight.current?.month !== month) setEntries(prev => ({ ...prev, [month]: blank }));
    },
  };
}
export type RafalCalendar = ReturnType<typeof useRafalCalendar>;
