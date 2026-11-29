import type { MiesiącId, PDFImportData, WorkspaceData, ZlecenieLog } from "./types";
import { FLEET_DRIVERS, fleetDriverKey } from "./driver-identity";
import { czyTankowanieWliczane, domyslneDaneMiesiaca, obliczWynikMiesiaca } from "./business-logic";
import { driverMonth, driverOperatingCosts } from "./driver-costs";
import { getUstawienia, rozbijWpis, settleMonthTaxes, type PodatkiMiesiaca } from "./tax";
import { isAdditionalInvoiceRow, moneyCents, orderKey, settleInvoiceRows, sumMoney } from "./invoice-settlement";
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
  const settings = getUstawienia(data);
  const booked = m.faktury.flatMap(f => f.pdfImport && f.pdfImport.netto > 0
    ? [{ id: f.id, ...rafalSale(f.pdfImport, calculateInvoiceAmounts({ ...f, premiowanaKwotaNetto: 0 }, settings).brutto) }] : []);
  const gross = sumMoney(booked.map(s => s.gross));
  const net = sumMoney(booked.map(s => s.net));
  const company = obliczWynikMiesiaca(month, m, settings, data.miesiace);
  const costs = driverOperatingCosts(m, company, "rafal", settings, data.vehicles);
  const own = driverMonth(m, "rafal", data.vehicles);
  const purchases = [...own.tankowanie.filter(czyTankowanieWliczane).map(t => rozbijWpis(t, settings, "paliwo_adblue")),
    ...own.inneKoszty.map(c => rozbijWpis(c, settings))];
  const taxableIncome = sumMoney([net, -tax.rafal.taxCost, ...purchases.map(p => -p.kosztPit)]);
  const otherActive = tax.sprzedazNetto > net || company.wynagrodzeniePracownika > 0 ||
    company.leasing > costs.leasing || company.paliwo > costs.fuel || company.inne > costs.other;
  const without = settleMonthTaxes({ aktywny: otherActive, dochod: sumMoney([tax.dochod, -taxableIncome]),
    vatNalezny: sumMoney([tax.vatNalezny, -gross, net]),
    vatNaliczony: sumMoney([tax.vatNaliczony, ...purchases.map(p => -p.vatDoOdliczenia)]) },
    tax, m.podatekDochodowyStawkaMiesieczna, settings);
  const vat = sumMoney([Math.max(0, tax.vatDoZaplaty), -Math.max(0, without.vatSettlement.payableOrCarry)]);
  const incomeTax = sumMoney([tax.pitMiesiac, -without.resolvedIncomeTax.currentMonthTax]);
  const health = sumMoney([tax.zdrowotna, -without.zdrowotna]);
  const afterTax = sumMoney([gross, -costs.total, -vat, -incomeTax, -health]);
  // An unlinked manual order is not evidence of a sale included in this car's profit.
  const paid = new Set(paidOrders.filter(o => o.plate === RAFAL.plate && o.sourceInvoiceId && o.sourceOrderNumber)
    .map(o => JSON.stringify([o.sourceInvoiceId, orderKey(o.sourceOrderNumber!)])));
  const ordersNet = sumMoney(booked.flatMap(s => s.rows.filter(r => isAdditionalInvoiceRow(r) &&
    paid.has(JSON.stringify([s.id, orderKey(r.orderNumber)]))).map(r => r.cost)));
  return { gross, costs, vat, incomeTax, health, afterTax, ordersNet };
}
