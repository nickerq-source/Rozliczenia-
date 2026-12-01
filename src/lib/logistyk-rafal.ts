import type { MiesiącId, PDFImportData, WorkspaceData, ZlecenieLog } from "./types";
import { FLEET_DRIVERS, fleetDriverKey } from "./driver-identity";
import { domyslneDaneMiesiaca, obliczLeasingLegacy, obliczWynikMiesiaca } from "./business-logic";
import { costDriver, driverOperatingCosts, purchaseOwner } from "./driver-costs";
import { getUstawienia, podatkiRoku, settleMonthTaxes, type PodatkiMiesiaca } from "./tax";
import { invoiceRowKey, isAdditionalInvoiceRow, moneyCents, settleInvoiceRows, sumMoney } from "./invoice-settlement";
import { RAFAL } from "./logistyk-auta";
import { calculateInvoiceAmounts } from "./invoice-amounts";

const isRafal = (name: string) => fleetDriverKey(name) === FLEET_DRIVERS[1];

function rafalSale(pdf: PDFImportData, bookedGross: number) {
  const saved = pdf.pozycjeUwzglednione ?? (pdf.filters && pdf.sourceRows?.length
    ? settleInvoiceRows(pdf.sourceRows, pdf.filters, pdf.recordOverrides).includedRows : undefined);
  const rows = saved?.filter(row => !row.needsReview && isRafal(row.driverName)) ?? [];
  const additions = (pdf.dodatkiReczne ?? []).filter(a => a.addToInvoice);
  const ownAdditions = additions.filter(a => isRafal(a.driverName));
  const courseNet = sumMoney([pdf.netto, ...additions.map(a => -a.netto)]);
  const courseGross = sumMoney([bookedGross, ...additions.map(a => -a.brutto)]);
  const names = pdf.filters?.driverNames ?? [pdf.filters?.driverName ?? ""];
  const net = !saved && names.length === 1 && isRafal(names[0]) ? courseNet : sumMoney(rows.map(r => r.cost));
  // Allocate the VAT actually booked on the course subtotal, not a second VAT calculation per row.
  const gross = courseNet > 0 ? Math.round(moneyCents(courseGross) * (moneyCents(net) / moneyCents(courseNet))) / 100 : 0;
  return { rows, net: sumMoney([net, ...ownAdditions.map(a => a.netto)]),
    gross: sumMoney([gross, ...ownAdditions.map(a => a.brutto)]) };
}

export function rafalProfitForLogistics(data: WorkspaceData, month: MiesiącId, tax: PodatkiMiesiaca, paidOrders: ZlecenieLog[]) {
  const m = data.miesiace[month] ?? domyslneDaneMiesiaca(month);
  const settings = getUstawienia(data, month);
  const booked = m.faktury.flatMap(f => f.pdfImport && f.pdfImport.netto > 0
    ? [{ id: f.id, ...rafalSale(f.pdfImport, calculateInvoiceAmounts({ ...f, premiowanaKwotaNetto: 0 }, settings).brutto) }] : []);
  const gross = sumMoney(booked.map(s => s.gross));
  const company = obliczWynikMiesiaca(month, m, settings, data.miesiace);
  const costs = driverOperatingCosts(m, company, "rafal", settings, data.vehicles);
  // Use the company's actual activity, lease and tax rules on the remaining ledger.
  // Preserve prior balances, saved monthly settings and any unattributed invoice premium.
  const sales = new Map(booked.map(s => [s.id, s]));
  const remaining = { ...m,
    tankowanie: m.tankowanie.filter(t => costDriver(t, data.vehicles) !== "rafal"),
    inneKoszty: m.inneKoszty.filter(c => purchaseOwner(c, data.vehicles) !== "rafal"),
    // Removing an instalment must not reinstate a legacy charge it already replaced.
    leasing: obliczLeasingLegacy(m),
    rafal: { days: [], payrollSettings: { ...tax.rafal.settings, enabled: false } },
    faktury: m.faktury.map(f => {
      const own = sales.get(f.id);
      if (!own || !f.pdfImport || (!own.net && !own.gross)) return f;
      const amounts = calculateInvoiceAmounts({ ...f, premiowanaKwotaNetto: 0 }, settings);
      const netto = sumMoney([amounts.netto, -own.net]), brutto = sumMoney([amounts.brutto, -own.gross]);
      return { ...f, kwota: 0, pdfImport: netto ? { ...f.pdfImport, netto, brutto } : undefined };
    }),
  };
  const without = podatkiRoku({ ...data, miesiace: { ...data.miesiace, [month]: remaining } }, month).find(t => t.miesiac === month)!;
  // Reuse the recorded opening, even if an earlier, still-open month has since changed.
  const { vatSettlement, resolvedIncomeTax } = settleMonthTaxes(without, tax, m.podatekDochodowyStawkaMiesieczna, settings);
  const vat = sumMoney([Math.max(0, tax.vatDoZaplaty), -Math.max(0, vatSettlement.payableOrCarry)]);
  const incomeTax = sumMoney([tax.pitMiesiac, -resolvedIncomeTax.currentMonthTax]);
  const health = sumMoney([tax.zdrowotna, -without.zdrowotna]);
  const afterTax = sumMoney([gross, -costs.total, -vat, -incomeTax, -health]);
  // An unlinked manual order is not evidence of a sale included in this car's profit.
  const paid = new Set(paidOrders.filter(o => o.plate === RAFAL.plate && o.sourceInvoiceId && o.sourceOrderNumber)
    .map(o => JSON.stringify([o.sourceInvoiceId, invoiceRowKey(o.sourceOrderNumber!)])));
  const ordersNet = sumMoney(booked.flatMap(s => s.rows.filter(r => isAdditionalInvoiceRow(r) &&
    paid.has(JSON.stringify([s.id, invoiceRowKey(r.orderNumber)]))).map(r => r.cost)));
  return { gross, costs, vat, incomeTax, health, afterTax, ordersNet };
}
