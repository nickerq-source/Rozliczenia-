import { czyTankowanieWliczane } from "./business-logic";
import { expensePurpose } from "./investments";
import { sumMoney } from "./invoice-settlement";
import { purchaseDocumentInfo, rozbijWpis, type CostSettings } from "./purchase-amounts";
import type { DaneMiesiaca } from "./types";

export function transportPurchaseDocuments(month: DaneMiesiaca, settings: CostSettings, bookedLegacyLease: number) {
  const invoices: { key: string; label: string; date: string; number?: string; gross: number }[] = [];
  const other: number[] = [bookedLegacyLease];
  const investedInvoices: number[] = [];
  for (const fuel of (month.tankowanie ?? []).filter(czyTankowanieWliczane)) {
    const gross = rozbijWpis(fuel, settings, "paliwo_adblue").brutto;
    if (purchaseDocumentInfo(fuel, settings).status !== "faktura") { other.push(gross); continue; }
    invoices.push({ key:"fuel:"+fuel.id, label:fuel.stationName ? "Paliwo · "+fuel.stationName : "Paliwo",
      date:fuel.expenseDate || fuel.data, number:fuel.invoiceNumber, gross });
  }
  for (const cost of month.inneKoszty ?? []) {
    const gross = rozbijWpis(cost, settings).brutto;
    const invoice = purchaseDocumentInfo(cost, settings).status === "faktura";
    if (expensePurpose(cost) === "investment") {
      if (invoice) investedInvoices.push(gross);
    } else if (invoice) {
      invoices.push({ key:"purchase:"+cost.id, label:cost.nazwa || "Zakup", date:cost.data, number:cost.invoiceNumber, gross });
    } else other.push(gross);
  }
  invoices.sort((a,b) => (b.date || "").localeCompare(a.date || ""));
  return { invoices, invoicesGross:sumMoney(invoices.map(i=>i.gross)), otherGross:sumMoney(other),
    investmentInvoicesGross:sumMoney(investedInvoices) };
}
