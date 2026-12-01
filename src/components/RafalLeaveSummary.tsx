"use client";

import { useState } from "react";
import { formatZl } from "@/lib/business-logic";
import { futurePeriod, leaveBalance, plannedLeavePay, type LeaveView, type RafalLeaveBook } from "@/lib/rafal-leave";
import { nominalWorkdays } from "@/lib/leave-calendar";

type Props = {
  view: LeaveView; month: number; rate: number | null; total: number; missing: boolean;
  lang?: "pl" | "ru"; disabled?: boolean;
  edit?: (book: RafalLeaveBook) => void; statusText?: string;
};
const input = "min-h-10 rounded border border-line bg-input px-2 text-ink";
const action = "min-h-10 rounded border border-line px-3 font-semibold text-amber-brand disabled:opacity-50";

export function RafalLeaveSummary({ view, month, rate, total, missing, lang = "pl", edit, disabled, statusText }: Props) {
  const pl = lang === "pl";
  const [planner, setPlanner] = useState(false);
  const [future, setFuture] = useState("2027-01");
  if (month < 11) return null;
  const period = planner ? future : `2026-${month}`;
  const { low, high, monthDays } = leaveBalance(view, period);
  const planned = planner ? plannedLeavePay(view, period) : null;
  const daily = planned ? planned.rate : rate;
  const pay = planned ? planned.total : missing ? null : total;
  const fmt = (n: number) => n.toLocaleString(pl ? "pl-PL" : "ru-RU", { maximumFractionDigits: 3 });
  const row = (label: string, value: string) => <tr className="border-t border-line"><th scope="row" className="py-1.5 pr-2 text-left font-normal text-dim">{label}</th><td className="py-1.5 text-right font-semibold tabular-nums">{value}</td></tr>;
  const caption = new Intl.DateTimeFormat(pl ? "pl-PL" : "ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(period + "-01T12:00:00Z"));
  const provisional = view.book.opening == null || (planner && view.book.annual == null);
  return <section aria-label={pl ? "Urlop Rafała" : "Отпуск Рафала"} className="my-3 border-y border-line py-3 text-sm text-ink">
    <table className="w-full"><caption className="pb-2 text-left font-bold">{pl ? "Urlop" : "Отпуск"} · {caption}{planner && (pl ? " · plan" : " · план")}</caption><tbody>
      {row(pl ? "Pozostało po wpisanych dniach" : "Остаток после учтённых дней", low === high ? fmt(low) + (pl ? Math.abs(low) === 1 ? " dzień" : " dni" : " дн.") : fmt(low) + " / " + fmt(high) + (pl ? " dni" : " дн."))}
      {row(pl ? "Dni urlopu w miesiącu" : "Дни отпуска за месяц", fmt(monthDays))}
      {row(pl ? "Szacunek netto za 1 dzień (8 h)" : "Оценка нетто за день (8 ч)", daily == null ? (pl ? "Z listy płac" : "По ведомости") : formatZl(daily))}
      {row(pl ? planner ? "Planowana kwota za urlop" : "Urlop w wypłacie netto" : planner ? "Плановая сумма" : "Отпуск в выплате нетто", pay === null ? (pl ? "Brak pełnej kwoty" : "Нет полной суммы") : formatZl(pay))}
    </tbody></table>
    <p className="text-xs text-dim">{pl ? "Nominał miesiąca" : "Рабочие дни месяца"}: {planned?.nominal ?? nominalWorkdays(2026, month)} {pl ? "dni" : "дн."}
      {planned && planned.net != null && <> · {pl ? "Plan przy podstawie" : "Расчёт при окладе"} {formatZl(planned.net)} {pl ? "netto" : "нетто"}{view.book.future[period]?.net == null && (pl ? " z grudnia 2026" : " за декабрь 2026")}</>}</p>
    {provisional && <p className="mt-1 text-xs text-dim">{pl ? low !== high ? "Szacunek dla 20 / 26 dni rocznie, do potwierdzenia przez kadry." : "Pula za 2026 r. szacowana od listopada, do potwierdzenia przez kadry." : low !== high ? "Оценка для 20 / 26 дней в год. Требует подтверждения." : "Лимит на 2026 год рассчитан с ноября, требует подтверждения."}</p>}
    {low < 0 && <p className="text-xs text-amber-brand">{pl ? "Wpisano więcej dni niż wynosi saldo. Sprawdź wymiar z kadrami." : "Дней больше лимита. Уточните остаток."}</p>}
    {edit && <details className="mt-2"><summary className="cursor-pointer py-2 text-dim">Wymiar potwierdzony przez kadry</summary>
      <LeaveSettings key={`${view.book.annual}-${view.book.opening}`} book={view.book} edit={edit} disabled={disabled} /></details>}
    <button className="min-h-10 text-amber-brand underline" type="button" onClick={() => setPlanner(!planner)}>{pl ? planner ? "Wróć do rozliczenia miesiąca" : "Plan urlopu od 2027 r." : planner ? "Вернуться к расчёту месяца" : "План отпуска с 2027 г."}</button>
    {planner && <div className="space-y-2"><label className="grid gap-1">{pl ? "Miesiąc planu" : "Месяц плана"}<input aria-label={pl ? "Miesiąc planu" : "Месяц плана"} className={input} type="month" min="2027-01" max="2099-12" value={period} onChange={e => { if (futurePeriod(e.target.value)) setFuture(e.target.value); }} /></label>
      <p className="text-xs text-dim">{pl ? "Przy kontynuacji etatu niewykorzystane saldo przechodzi na kolejny rok. Plan nie zmienia wypłaty." : "При продолжении работы остаток переходит на следующий год. План не меняет выплату."}</p>
      {edit ? <FutureMonth key={period} period={period} book={view.book} edit={edit} disabled={disabled} /> :
        !!view.book.future[period]?.days.length && <p>{pl ? "Zaplanowane dni" : "Запланированные дни"}: {view.book.future[period].days.join(", ")}</p>}
    </div>}
    {edit && statusText && <p role="status" className="text-xs text-dim">{statusText}</p>}
  </section>;
}

function LeaveSettings({ book, edit, disabled }: { book: RafalLeaveBook; edit: NonNullable<Props["edit"]>; disabled?: boolean }) {
  const [annual, setAnnual] = useState(String(book.annual ?? ""));
  const [opening, setOpening] = useState(String(book.opening ?? ""));
  const num = opening === "" ? null : Number(opening);
  const valid = num == null || (num >= 0 && num <= 26 && Number.isInteger(num * 8));
  return <fieldset disabled={disabled} className="grid gap-2"><label className="grid gap-1">Dni rocznie<select className={input} value={annual} onChange={e => setAnnual(e.target.value)}><option value="">Niepotwierdzone</option><option>20</option><option>26</option></select></label>
    <p className="text-xs text-dim">Zapytaj kadry o staż urlopowy i pulę w PapiTrans za 2026 r. po uwzględnieniu świadectwa pracy. <a className="underline" href="https://www.gov.pl/web/rodzina/urlopy-i-zwolnienia-od-pracy" target="_blank" rel="noreferrer">Zasady wymiaru urlopu</a></p>
    <label className="grid gap-1">Pula za listopad–grudzień 2026 przed odjęciem urlopu w PapiTrans<input type="number" step="0.125" className={input} min="0" max="26" placeholder="Szacunek do czasu potwierdzenia" value={opening} onChange={e => setOpening(e.target.value)} /></label>
    <button type="button" className={action} disabled={!valid || (String(book.annual ?? "") === annual && num === book.opening)} onClick={() => edit({ ...book, annual: annual === "20" ? 20 : annual === "26" ? 26 : null, opening: num })}>Zapisz wymiar</button>
  </fieldset>;
}

function FutureMonth({ period, book, edit, disabled }: { period: string; book: RafalLeaveBook; edit: NonNullable<Props["edit"]>; disabled?: boolean }) {
  const plan = book.future[period] ?? { days: [], net: null };
  const [date, setDate] = useState("");
  const [net, setNet] = useState(String(plan.net ?? ""));
  const amount = net === "" ? null : Number(net);
  const day = Number(date.slice(-2));
  const update = (patch: Partial<typeof plan>) => edit({ ...book, future: { ...book.future, [period]: { ...plan, ...patch } } });
  return <fieldset disabled={disabled} className="grid gap-2">
    <label className="grid gap-1">Data urlopu w planie<input className={input} type="date" min={period + "-01"} max={period + "-" + new Date(Date.UTC(Number(period.slice(0,4)), Number(period.slice(5)), 0)).getUTCDate()} value={date} onChange={e => setDate(e.target.value)} /></label>
    <button className={action} type="button" disabled={date.slice(0,7) !== period || plan.days.includes(day)} onClick={() => update({ days: [...plan.days, day].sort((a,b) => a-b) })}>Dodaj dzień do planu</button>
    {!!plan.days.length && <div className="flex flex-wrap gap-2">{plan.days.map(d => <button key={d} className={action} aria-label={`Usuń z planu: ${period}-${d}`} type="button" onClick={() => { if (window.confirm("Usunąć ten dzień z planu urlopu?")) update({ days: plan.days.filter(i => i !== d) }); }}>{d}.{period.slice(5)} ×</button>)}</div>}
    <details><summary className="cursor-pointer py-2">Podstawa kwotowa planu</summary><label className="grid gap-1">Pensja miesięczna netto (zł)<input className={input} type="number" min="0" step="0.01" value={net} onChange={e => setNet(e.target.value)} /></label>
      <button className={action} type="button" disabled={amount === plan.net || (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 1000000 || Math.abs(amount*100 - Math.round(amount*100)) > 0.000001))} onClick={() => update({ net: amount })}>Zapisz podstawę planu</button></details>
  </fieldset>;
}
