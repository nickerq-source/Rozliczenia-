"use client";

import { useId, useState } from "react";
import { PayrollCloseout, PayrollLine, SaveDaysButton } from "./PayrollCloseout";
import type { SaveStatus } from "@/hooks/useWorkspace";
import type { DaneMiesiaca, MiesiącId } from "@/lib/types";
import { fleetDayNet, knownFleetDayNet, rafalDayStatus, rafalMonthCost, standardLeaveNet2026, RAFAL_KOLKO, RAFAL_POSTOJOWE, type FleetDay } from "@/lib/fleet";
import { leaveCount, type LeaveView, type RafalLeaveBook } from "@/lib/rafal-leave";
import { RafalLeaveSummary } from "../RafalLeaveSummary";
import { validateFleetDay } from "@/lib/fleet-commands";
import { calendarDraftConflicts, mergeCalendarDrafts } from "@/lib/rafal-calendar";
import type { RafalCalendar } from "@/hooks/useRafalCalendar";
import { PayrollCalendar } from "./PayrollCalendar";
import { RafalOrderFields } from "./RafalOrderFields";
import { IconNotes, IconX } from "../ui/icons";

const statuses: [FleetDay["status"], string, string][] = [
  ["praca", "P", "Praca"], ["praca_zlecenia", "P+Z", "Praca + zlecenia"], ["urlop", "U", "Urlop płatny"],
  ["postojowe", "PS", "Postojowe"], ["wolne", "W", "Wolne"],
];
const emptyDay = (date: string): FleetDay => ({ date, status: "praca", courses: 0, ordersNet: null, leaveNet: null, note: "" });
const money = (value: string) => value === "" ? null : Number(value.replace(",", "."));

export function RafalWorkCalendar({ month, dane, busy, calendar, status, leave, editLeave }: {
  month: MiesiącId; dane: DaneMiesiaca; busy: boolean; calendar: RafalCalendar; status: SaveStatus;
  leave: LeaveView; editLeave: (book: RafalLeaveBook) => void;
}) {
  const formId = useId();
  const { ready, storageError } = calendar;
  const entry = calendar.entries[month];
  const drafts = entry?.drafts ?? {};
  const error = entry?.error;
  const [notes, setNotes] = useState<Record<string, boolean>>({});
  const saving = calendar.savingMonth === month;
  const saved = dane.rafal?.days ?? [];
  const pending = Object.keys(drafts).length;
  const conflicts = calendarDraftConflicts(drafts, saved);
  const displayed = mergeCalendarDrafts(drafts, saved);
  const validDays = displayed.filter(day => { try { validateFleetDay(day, month); return true; } catch { return false; } });
  const invalidDays = displayed.length !== validDays.length;
  const cost = rafalMonthCost(month, { zamkniety: dane.zamkniety, rafal: { ...dane.rafal, days: validDays } });
  const disabled = !ready || (busy && !saving) || status === "conflict" || !!dane.zamkniety?.locked;
  const conflictText = conflicts.length ? `Dni zmieniono w innym zapisie: ${conflicts.join(", ")}. Odrzuć szkic i sprawdź zapisane dane przed ponowną edycją.` : "";

  function change(date: string, patch: Partial<FleetDay>) {
    calendar.change(month, { ...(drafts[date]?.value ?? saved.find(day => day.date === date) ?? emptyDay(date)), ...patch });
  }
  const saveDisabled = disabled || busy || !pending || !!conflicts.length;
  const saveButton = <SaveDaysButton form={formId} disabled={saveDisabled} />;
  const row = (label: string, value: number) => <PayrollLine label={label} value={value} />;

  const period = `2026-${month}`;
  return <><RafalLeaveSummary month={month} view={{ ...leave, counts: { ...leave.counts, [period]: leaveCount(validDays, period) } }}
    rate={cost.estimated && !dane.zamkniety?.locked ? standardLeaveNet2026(month, cost.payrollNet) : null}
    total={cost.leaveTotal} missing={validDays.some(d => d.status === "urlop" && fleetDayNet(d, cost.estimatedLeaveByDate) == null)}
    edit={editLeave} disabled={!ready || busy || status === "conflict" || !!pending}
    statusText={pending ? "Podgląd z niezapisanymi dniami" : ({ idle: "", saving: "Zapisywanie…", saved: "Zapisano", error: "Nie zapisano. Sprawdź połączenie.", conflict: "Konflikt zapisu. Odśwież panel." })[status]} />
    <form id={formId} className="space-y-4" onSubmit={e => { e.preventDefault(); void calendar.submit(month); }} aria-label="Dni i wypłata Rafała">
    <a className="block text-sm text-amber-brand underline" href={`/api/payroll-pdf/${month}?driver=rafal`}>Pobierz PDF wypłaty Rafała</a>
    {(dane.rafal?.zgloszenia ?? []).filter(z => z.status === "zgloszony").map(z =>
      <p key={z.id} className="pv-notice">Zgłoszenie {z.dzien}: {z.kolkaSystem} → {z.kolkaProponowane ?? "?"} kółek. {z.uwaga}</p>)}
    <PayrollCalendar driver="rafal" month={month} legend={statuses} action={saveButton} disabled={disabled}
      rates={<>Kółko: <strong>{RAFAL_KOLKO} zł netto</strong> · Postojowe: <strong>{RAFAL_POSTOJOWE} zł netto</strong></>}
      notice={<>
        {dane.zamkniety?.locked && <p className="pv-notice">Miesiąc zamknięty. Edycja jest zablokowana.</p>}
        {(error || conflictText) && <p role="alert">{error || conflictText}</p>}
        {invalidDays && <p role="alert">Sprawdź kursy (0–100) i kwoty z dokładnością do grosza. Błędne dni nie są uwzględnione w podglądzie sumy.</p>}
        {storageError && <p role="alert">{storageError}</p>}
      </>}
      dayCells={date => {
        const entry = displayed.find(day => day.date === date);
        const day = entry ?? emptyDay(date);
        const working = day.status === "praca" || day.status === "praca_zlecenia";
        const valid = !!entry && validDays.includes(entry);
        const partial = valid && day.status === "praca_zlecenia" && day.ordersNet === null;
        const amount = valid ? partial ? knownFleetDayNet(day) : fleetDayNet(day, cost.estimatedLeaveByDate) : null;
        const noteOpen = notes[date] ?? !!day.note;
        return {
          amount, active: (amount ?? 0) > 0, missingAmount: !!entry, marked: !!drafts[date],
          status: <select aria-label={`Status ${date}`} title={statuses.find(([id]) => id === entry?.status)?.[2] ?? "Typ dnia"} data-status={entry?.status} value={entry?.status ?? ""} onChange={e => calendar.change(month, rafalDayStatus(day, e.target.value as FleetDay["status"]))}><option value="" disabled>Brak wpisu</option>{statuses.map(([id, short, label]) => <option key={id} value={id}>{entry?.status === id ? short : `${short} · ${label}`}</option>)}</select>,
          courses: working ? <input aria-label={`Kursy ${date}`} type="number" inputMode="numeric" min="0" max="100" step="1" placeholder="0" value={day.courses || ""} onChange={e => change(date, { courses: Number(e.target.value) })} /> : <span className="rf-day-off" data-status={day.status}>{statuses.find(([id]) => id === day.status)?.[1]}</span>,
          amountAction: <button type="button" className="rf-note-button" aria-label={`Komentarz ${date}`} title={`Komentarz ${date}`} aria-expanded={noteOpen} onClick={() => setNotes(prev => ({ ...prev, [date]: !noteOpen }))}><IconNotes size={16} /></button>,
          extra: (day.status === "praca_zlecenia" || day.status === "urlop" || noteOpen) && <>
            {day.status === "praca_zlecenia" && <RafalOrderFields day={day} onChange={patch => change(date, patch)} />}
            {partial && <p className="pv-notice">Dniówka obejmuje kółka. Kwota za zlecenia nie została jeszcze podana.</p>}
            {day.status === "urlop" && <label>Kwota za dzień z listy płac (zł netto)<input aria-label={`Urlop ${date}`} inputMode="decimal" type="number" min="0" max="10000000" step="0.01" placeholder={cost.estimatedLeaveByDate[date]?.toFixed(2)} value={day.leaveNet ?? ""} onChange={e => change(date, { leaveNet: money(e.target.value) })} />
              {cost.estimatedLeaveByDate[date] !== undefined && <small>Szacunek za 8 godzin z pensji minimalnej. Wpisz kwotę tylko w razie korekty.</small>}</label>}
            {noteOpen && <label>Komentarz<textarea aria-label={`Treść komentarza ${date}`} maxLength={1000} value={day.note} onChange={e => change(date, { note: e.target.value })} /></label>}
          </>,
        };
      }}
    />
    <div className="admin-preview driver-embedded">
    <PayrollCloseout person="Rafała" month={month} form={formId} disabled={saveDisabled}
      state={dane.zamkniety?.locked ? "locked" : status === "conflict" || conflicts.length ? "conflict" : saving ? "saving" : error ? "error" : pending ? "dirty" : status}
      message={!ready ? "Wczytywanie dni…" : pending && !error && !conflicts.length && !saving && !dane.zamkniety?.locked && status !== "conflict"
        ? entry?.due == null ? `Odzyskany szkic. Niezapisane dni: ${pending}. Sprawdź i zapisz.` : "Oczekiwanie na automatyczny zapis…" : undefined}
      extraAction={pending > 0 && <button type="button" title="Odrzuć niezapisane zmiany" aria-label="Odrzuć niezapisane zmiany" disabled={!ready || busy} onClick={() => { if (window.confirm("Odrzucić niezapisane dni Rafała? Zapisane dane pozostaną bez zmian.")) calendar.discard(month); }}><IconX size={20} /></button>}>
      {pending > 0 && <p className="pv-notice">Podgląd z niezapisanymi dniami</p>}
      {row("Zarobione z dni i kursów", cost.calculated)}
      {validDays.some(d => d.status === "urlop") && row("W tym urlop płatny", cost.leaveTotal)}
      {row("Oficjalna część · netto z umowy", cost.payrollNet)}
      {row("Pozostała wypłata ponad netto umowy", cost.additionalPayout)}
      {cost.payrollNet > cost.calculated && row("Uzupełnienie do netto z umowy", Math.round((cost.payrollNet - cost.calculated) * 100) / 100)}
      <PayrollLine label="Razem do wypłaty" value={cost.payout} total />
      {row("Podatek i składki z umowy", cost.charges)}
      <PayrollLine label="Łączny koszt z podatkiem i składkami" value={cost.total} total />
      <details><summary>Szczegóły umowy</summary>
        {row("Brutto z umowy", cost.payroll?.gross ?? 0)}
        {row("Podatek dochodowy pracownika", cost.payroll?.employeeIncomeTax ?? 0)}
        {row("Składka zdrowotna pracownika", cost.payroll?.employeeHealth ?? 0)}
        {row("Składki społeczne pracownika", cost.payroll?.employeeSocial ?? 0)}
        {row("Składki pracodawcy", cost.payroll?.employerContributions ?? 0)}
        {row("Pozostałe potrącenia do przekazania", cost.payroll?.otherDeductions ?? 0)}
        {row("Koszt umowy uznany do podatku firmy", cost.taxCost)}
      </details>
      {cost.estimated && <p className="pv-muted">Umowa: szacunek od najniższej krajowej, pełny etat i miesiąc.</p>}
      {cost.incomplete && <p className="pv-notice">Niepełne rozliczenie: sprawdź kwoty urlopu, zleceń lub listę płac.</p>}
    </PayrollCloseout></div>
  </form></>;
}
