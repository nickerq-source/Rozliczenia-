import type { FakturaWeek } from "./types";

/** The day of the deadline is still in time. A due date is never proof of payment. */
export function isNewlyOverdue(invoice: Pick<FakturaWeek, "status" | "issueDate">, today: string) {
  if (!["wystawiona", "wyslana"].includes(invoice.status ?? "") || !invoice.issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(invoice.issueDate)) return false;
  const due = new Date(invoice.issueDate + "T12:00:00Z");
  if (!Number.isFinite(due.getTime()) || due.toISOString().slice(0, 10) !== invoice.issueDate) return false;
  due.setUTCDate(due.getUTCDate() + 21);
  return due.toISOString().slice(0, 10) < today;
}
