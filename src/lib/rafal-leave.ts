import { leaveShareNet, nominalWorkdays } from "./leave-calendar";
import { rafalMonthCost } from "./fleet";
import type { FleetDay } from "./fleet";
import type { WorkspaceData } from "./types";

type PlannedMonth = { days: number[]; net: number | null };
export type RafalLeaveBook = { annual: 20 | 26 | null; opening: number | null; future: Record<string, PlannedMonth> };
export const emptyLeaveBook = (): RafalLeaveBook => ({ annual: null, opening: null, future: {} });
export const futurePeriod = (period: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(period) && period >= "2027-01";
export function validLeaveBook(book: RafalLeaveBook): boolean {
  if (!book || ![null, 20, 26].includes(book.annual) ||
      !(book.opening === null || (Number.isFinite(book.opening) && Number.isInteger(book.opening * 8) && book.opening >= 0 && book.opening <= 26)) ||
      !book.future || typeof book.future !== "object" || Array.isArray(book.future) || Object.keys(book.future).length > 876) return false;
  return Object.entries(book.future).every(([period, plan]) => {
    if (!futurePeriod(period) || !plan || !Array.isArray(plan.days)) return false;
    const [y, m] = period.split("-").map(Number);
    const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return plan.days.length <= length && new Set(plan.days).size === plan.days.length &&
      plan.days.every(d => Number.isInteger(d) && d >= 1 && d <= length) &&
      (plan.net === null || (Number.isFinite(plan.net) && plan.net >= 0 && plan.net <= 1000000 && Math.abs(plan.net * 100 - Math.round(plan.net * 100)) < 0.000001));
  });
}

export function leaveCount(days: FleetDay[] | undefined, period: string) {
  return new Set(days?.filter(d => d.status === "urlop" && d.date.slice(0, 7) === period).map(d => d.date)).size;
}

// Only Rafał's leave counts, plan and net reference may leave the server on his profile.
export function rafalLeaveView(data: Pick<WorkspaceData, "miesiace" | "rafalLeave">) {
  const raw = data.rafalLeave ?? emptyLeaveBook();
  const book: RafalLeaveBook = { annual: raw.annual, opening: raw.opening, future: Object.fromEntries(
    Object.entries(raw.future).map(([k, v]) => [k, { days: v.days, net: v.net }])) };
  const counts: Record<string, number> = {};
  for (const month of [11, 12] as const) {
    const period = `2026-${month}`;
    counts[period] = leaveCount(data.miesiace[month]?.rafal?.days, period);
  }
  const ref = rafalMonthCost(12, data.miesiace[12] ?? {});
  return { book, counts, referenceNet: ref.payroll ? ref.payrollNet : null };
}
export type LeaveView = ReturnType<typeof rafalLeaveView>;

export function leaveBalance({ book, counts }: LeaveView, period: string) {
  const year = Number(period.slice(0, 4));
  const usage = { ...counts, ...Object.fromEntries(Object.entries(book.future).map(([p, v]) => [p, v.days.length])) };
  const used = Object.entries(usage).filter(([p]) => p >= "2026-11" && p <= period).reduce((sum, [, count]) => sum + count, 0);
  // Subsequent employment, full-time from November; HR's opening grant overrides the estimate.
  const left = (annual: 20 | 26) => (book.opening ?? Math.ceil(annual * 2 / 12)) + (year - 2026) * annual - used;
  return { low: left(book.annual ?? 20), high: left(book.annual ?? 26), monthDays: usage[period] ?? 0 };
}

export function plannedLeavePay(view: LeaveView, period: string) {
  const [y, m] = period.split("-").map(Number);
  const plan = view.book.future[period];
  const net = plan?.net ?? view.referenceNet;
  const nominal = nominalWorkdays(y, m);
  return { nominal, net, rate: net == null ? null : leaveShareNet(net, 1, nominal),
    total: !plan?.days.length ? 0 : net == null ? null : leaveShareNet(net, plan.days.length, nominal) };
}
