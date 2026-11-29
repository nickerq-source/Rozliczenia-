"use client";

import { useState } from "react";
import { formatDayOrders, formatZlCaly } from "@/lib/business-logic";
import { rafalOrderTotal, type FleetDay } from "@/lib/fleet";

type OrderPatch = Pick<FleetDay, "ordersNet" | "orderBreakdown">;

export function RafalOrderFields({ day, onChange }: { day: FleetDay; onChange: (patch: OrderPatch) => void }) {
  const [choice, setChoice] = useState<"split" | "amount" | null>(null);
  const split = (choice ?? (day.orderBreakdown || day.ordersNet === null ? "split" : "amount")) === "split";
  const parts = day.orderBreakdown ?? { count: null, rate: null };
  const input = (value: string) => value === "" ? null : Number(value);
  const update = (patch: Partial<typeof parts>) => {
    const orderBreakdown = { ...parts, ...patch };
    onChange({ orderBreakdown, ordersNet: rafalOrderTotal(orderBreakdown) });
  };
  const total = rafalOrderTotal(parts);
  return <div className="col-span-full grid min-w-0 grid-cols-2 gap-2">
    <label className="col-span-full">Zlecenia
      <select aria-label={`Sposób wpisania zleceń ${day.date}`} value={split ? "split" : "amount"}
        onChange={e => setChoice(e.target.value === "split" ? "split" : "amount")}>
        <option value="split">Liczba × stawka</option><option value="amount">Kwota łączna</option>
      </select>
    </label>
    {split ? <>
      <label>Liczba zleceń<input aria-label={`Liczba zleceń ${day.date}`} type="number" inputMode="numeric" min="1" step="1"
        value={parts.count ?? ""} onChange={e => update({ count: input(e.target.value) })} /></label>
      <label>Stawka za 1 (zł)<input aria-label={`Stawka za zlecenie ${day.date}`} type="number" inputMode="decimal" min="0" step="0.01"
        value={parts.rate ?? ""} onChange={e => update({ rate: input(e.target.value) })} /></label>
      {total !== null && <p className="col-span-full text-xs font-semibold text-amber-brand">{formatDayOrders(parts.count!, parts.rate!, total)} = {formatZlCaly(total)}</p>}
    </> : <label className="col-span-full">Kwota łączna (zł)<input aria-label={`Zlecenia ${day.date}`} type="number" inputMode="decimal" min="0" max="10000000" step="0.01"
      value={day.ordersNet ?? ""} onChange={e => onChange({ orderBreakdown: undefined, ordersNet: input(e.target.value) })} /></label>}
  </div>;
}
