import type { FakturaWeek, MiesiącId } from "./types";

/** Never merge historical premiums: VAT rate, rounding and document identity belong to the original sale. */
export function splitMonthInvoiceKinds(invoices: FakturaWeek[], month: MiesiącId) {
  const regularInvoices = invoices.filter(invoice => invoice.rodzaj !== "premiowana");
  const premiumInvoices = invoices.filter(invoice => invoice.rodzaj === "premiowana");
  if (!premiumInvoices.length) {
    const base = `premium-${month}`;
    let id = base, suffix = 1;
    while (regularInvoices.some(f => f.id === id)) id = `${base}-${++suffix}`;
    premiumInvoices.push({ id, label: "Faktura premiowana", kwota: 0, rodzaj: "premiowana", amountMode: "netto" });
  }
  return { regularInvoices, premiumInvoices };
}
