import type { DaneMiesiaca, MiesiącId, UstawieniaPodatkowe, WpisInnegoKosztu } from "./types";
import { obliczLeasingLegacy } from "./business-logic";
import { expensePurpose } from "./investments";
import { rozbijWpis } from "./purchase-amounts";

type Months = Partial<Record<MiesiącId, DaneMiesiaca>>;
const period = (month: number) => "2026-" + String(month).padStart(2, "0");

function regular(entry: WpisInnegoKosztu, month: number) {
  return entry.kategoria === "leasing" && !entry.companyExpense && entry.driverId !== "rafal" &&
    entry.koszt > 0 && (!entry.leasingMonth || entry.leasingMonth === period(month)) && expensePurpose(entry) === "operating";
}

// Use this workspace's numbered installments, not a contract number shared between customers.
function installmentName(month: MiesiącId, months: Months) {
  const names = new Set<string>();
  for (const [key, data] of Object.entries(months)) {
    const source = Number(key);
    for (const entry of data.inneKoszty) {
      if (!regular(entry, source)) continue;
      const match = /^Leasing (\d{4}-\d{2})\s*·\s*(\d+)\.\s*rata\s*·\s*(.+)$/i.exec(entry.nazwa.trim());
      if (!match || match[1] !== period(source)) continue;
      const number = Number(match[2]) + month - source;
      names.add(number > 0 ? `Leasing ${period(month)} · ${number}. rata · ${match[3].trim()}` : "");
    }
  }
  return (names.size === 1 && [...names][0]) || "Leasing " + period(month);
}

export function companyPurchaseList(month: MiesiącId, data: DaneMiesiaca, months: Months | undefined,
  settings: UstawieniaPodatkowe, bookedMonthly: number) {
  const title = installmentName(month, { ...months, [month]: data });
  const monthly = obliczLeasingLegacy(data);
  const primary = data.inneKoszty.filter(e => regular(e, month));
  const documents = data.inneKoszty.map(entry => {
    const numbered = primary.length === 1 && primary[0] === entry && entry.nazwa.trim() === "Leasing " + period(month);
    const name = numbered ? title : entry.nazwa || "Koszt bez nazwy";
    return { kind:"document" as const, entry, name, date:entry.data, gross:rozbijWpis(entry, settings),
      priority:entry.kategoria !== "leasing" ? 2 : regular(entry, month) && name === title ? 0 : 1 };
  }).sort((a,b) => a.priority - b.priority || (b.date || "").localeCompare(a.date || ""));
  const showMonthly = monthly > 0 || (data.leasing === 0 && data.leasingPaymentDate !== undefined && !primary.length);
  const recurring = {kind:"monthly" as const, name:title, date:data.leasingPaymentDate, amount:monthly,
    gross:{brutto:bookedMonthly, vatDoOdliczenia:0, kosztPit:bookedMonthly}};
  return showMonthly ? [recurring, ...documents] : documents;
}
