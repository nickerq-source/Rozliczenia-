"use client";
import { useState, type ComponentProps } from "react";
import { KosztyTab } from "../tabs/KosztyTab";
import { formatZl, obliczWynikMiesiaca } from "@/lib/business-logic";
import { companyPurchaseCosts, driverOperatingCosts } from "@/lib/driver-costs";
import { DRIVER_NAMES } from "@/lib/admin-navigation";
import { monthInvestments } from "@/lib/investments";
import { sumMoney } from "@/lib/invoice-settlement";
import { CompanyPurchaseBook, type PurchaseSave } from "./CompanyPurchaseBook";

export function CompanyCosts(props: ComponentProps<typeof KosztyTab> & { savePurchase: PurchaseSave }) {
  const [view, setView] = useState<"zakupy" | "suma" | "rozliczenie">("zakupy");
  const total = obliczWynikMiesiaca(props.miesiac, props.dane, props.ustawienia, props.wszystkieMiesiace);
  const investments = sumMoney(monthInvestments(props.miesiac, props.dane.inneKoszty ?? [], props.ustawienia).map(item => item.gross));
  return <>
    <h1 className="text-xl font-bold">Koszty firmy</h1>
    <nav aria-label="Widok kosztów" className="grid grid-cols-3 gap-1 rounded-lg bg-surface p-1">
      {([["zakupy", "Zakupy"], ["suma", "Podsumowanie"], ["rozliczenie", "Wspólnicy 50/50"]] as const).map(([id, label]) =>
        <button key={id} aria-pressed={view === id} onClick={() => setView(id)} className={"min-h-11 rounded-md px-1 text-xs font-bold " + (view === id ? "bg-amber-brand text-amber-ink" : "text-dim")}>{label}</button>)}
    </nav>
    {view === "zakupy" && <CompanyPurchaseBook key={props.miesiac} month={props.miesiac} data={props.dane}
      months={props.wszystkieMiesiace} bookedMonthly={total.leasingLegacy} settings={props.ustawienia} save={props.savePurchase} token={props.token} userName={props.userName}/>}
    {view === "suma" && <section className="bg-surface px-4 py-2" aria-label="Zbiorcze koszty firmy">
      <h2 className="pt-2 text-sm font-bold">Na co poszły pieniądze?</h2>
      <dl className="border-b border-line py-2 text-sm">
        <div className="flex flex-wrap justify-between gap-2 py-1"><dt>Bieżące wydatki, wypłaty i składki kierowców</dt><dd className="font-bold tabular-nums">{formatZl(sumMoney([total.kosztyOperacyjne, -investments]))}</dd></div>
        <div className="flex flex-wrap justify-between gap-2 py-1"><dt>Inwestycje brutto</dt><dd className="font-bold tabular-nums">{formatZl(investments)}</dd></div>
      </dl>
      <h3 className="pt-4 text-xs font-bold uppercase text-dim">Te same wydatki według przypisania</h3>
      <div className="flex justify-between gap-4 border-b border-line py-3 text-sm"><span>Zakupy ogólnofirmowe</span><strong className="tabular-nums">{formatZl(companyPurchaseCosts(props.dane, props.ustawienia).total)}</strong></div>
      {(["zenia", "rafal"] as const).map(driver => {
        const costs = driverOperatingCosts(props.dane, total, driver, props.ustawienia, props.vehicles);
        return <div key={driver} className="border-b border-line py-3 text-sm">
          <div className="flex justify-between gap-4"><span>{DRIVER_NAMES[driver]}</span><strong className="shrink-0 tabular-nums">{formatZl(costs.total)}</strong></div>
          <dl className="mt-2 space-y-1 text-xs text-dim">{[["Wypłata i składki", costs.salary + costs.charges], ["Paliwo", costs.fuel], ["Samochód i działalność", costs.other], ["Leasing", costs.leasing]].map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt>{label}</dt><dd className="tabular-nums">{formatZl(Number(value))}</dd></div>)}</dl>
        </div>;
      })}
      <div className="flex justify-between gap-4 py-4 font-bold"><span>Razem koszty firmy</span><span className="tabular-nums text-amber-brand">{formatZl(total.kosztyOperacyjne)}</span></div>
    </section>}
    {view === "rozliczenie" && <KosztyTab {...props} section="rozliczenie" />}
  </>;
}
