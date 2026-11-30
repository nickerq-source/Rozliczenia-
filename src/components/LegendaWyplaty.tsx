"use client";

// Legenda zasad wypłaty kierowcy — współdzielona przez panel kierowcy i admina.
// Treść (PL/RU) pochodzi z driver-translations; admin używa "pl".

import { useState } from "react";
import type { DriverId } from "@/lib/admin-navigation";
import { RAFAL_KOLKO, RAFAL_POSTOJOWE, rafalMonthCost, standardLeaveNet2026 } from "@/lib/fleet";
import type { DaneMiesiaca, MiesiącId } from "@/lib/types";
import { formatZl } from "@/lib/business-logic";
import { Card } from "./ui/Card";
import { IconMoneybag, IconAlertTriangle, IconCheck } from "./ui/icons";
import { cn } from "@/lib/utils";
import { DriverLanguage, driverMonthName, driverTexts } from "@/lib/driver-translations";

type LeaveBasis = { miesiac: number; payrollNet: number; estimated: boolean; zamkniety: boolean };
export function AdminPayrollLegend({ month, dane }: { month: MiesiącId; dane: DaneMiesiaca }) {
  const [driver, setDriver] = useState<DriverId>("zenia");
  const { estimated, payrollNet } = rafalMonthCost(month, dane);
  return <section className="space-y-3" aria-label="Legendy kierowców">
    <div role="group" aria-label="Wybór kierowcy" className="grid grid-cols-2 gap-2">
      {([["zenia", "Żenia · Yevhenii Pitianin"], ["rafal", "Rafał Gustab"]] as const).map(([id, name]) =>
        <button key={id} type="button" aria-pressed={id === driver} onClick={() => setDriver(id)}
          className={cn("min-h-11 rounded-lg border px-2 text-sm font-bold", id === driver ? "border-amber-brand bg-amber-brand/10 text-amber-brand" : "border-line bg-surface text-dim")}>{name}</button>)}
    </div>
    <LegendaWyplaty driver={driver} lang="pl" basis={{ miesiac: month, estimated, payrollNet, zamkniety: !!dane.zamkniety?.locked }} />
  </section>;
}

export function LegendaWyplaty({ lang, driver, basis }: { lang: DriverLanguage; driver: DriverId; basis?: LeaveBasis }) {
  const t = driverTexts(lang);
  const legend = t.legend;
  if (driver === "rafal") {
    const pl = lang === "pl";
    const leaveNet = basis?.estimated && !basis.zamkniety ? standardLeaveNet2026(basis.miesiac, basis.payrollNet) : null;
    const leaveExample = basis && leaveNet !== null ? ` ${driverMonthName(lang, basis.miesiac)}: ≈ ${formatZl(leaveNet)} / 8 h.` : "";
    const rows = pl ? [
      ["P · Praca", `${RAFAL_KOLKO} zł netto za każde kółko.`],
      ["P+Z · Praca + zlecenia", "Kółka plus wpisana kwota zleceń: łączna albo liczba × stawka. Dodawana tylko raz."],
      ["PS · Postojowe", `${RAFAL_POSTOJOWE} zł netto za dzień.`],
      ["U · Urlop płatny", "Część miesięcznego netto za 8 godzin urlopu. Przy minimalnej kwotę szacuje kalendarz. Wpis z listy płac ma pierwszeństwo." + leaveExample],
      ["W · Wolne", "0 zł z kalendarza za ten dzień."],
    ] : [
      ["P · Работа", `${RAFAL_KOLKO} zł нетто за каждый рейс.`],
      ["P+Z · Работа и заказы", "Оплата рейсов плюс заказы: общая сумма или количество × ставка. Заказы учитываются один раз."],
      ["PS · Простой", `${RAFAL_POSTOJOWE} zł нетто за день.`],
      ["U · Оплачиваемый отпуск", "При минимальном окладе это расчётная часть месячной зарплаты нетто за 8 часов. Сумма за день из ведомости имеет приоритет." + leaveExample],
      ["W · Выходной", "0 zł по календарю за этот день."],
    ];
    return <Card><h2 className="mb-3 text-base font-bold text-ink">Rafał Gustab · {pl ? "stawki netto" : "ставки нетто"}</h2>
      <dl className="divide-y divide-line">{rows.map(([title, detail]) => <div key={title} className="py-2">
        <dt className="font-semibold text-ink">{title}</dt><dd className="mt-1 text-sm text-dim">{detail}</dd>
      </div>)}</dl><p className="mt-3 border-t border-line pt-3 text-sm text-ink">{pl
        ? "Do wypłaty: większa z dwóch kwot, suma dni lub netto z umowy. Urlop jest już w sumie dni i nie jest dodawany ponownie do pensji."
        : "К выплате: бо́льшая из двух сумм, по календарю или нетто по договору. Отпуск уже учтён в календаре и второй раз не прибавляется."}</p></Card>;
  }

  return (
    <Card className="!p-4 border-amber-brand/25 bg-surface/90">
      <div className="flex items-start gap-2 mb-3">
        <IconMoneybag size={18} className="text-amber-brand mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-extrabold uppercase tracking-wider text-amber-brand">
            {legend.title}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-dim" style={{ textAlign: "justify" }}>
            {legend.intro}
          </p>
        </div>
      </div>

      <div className="space-y-2.5 text-xs leading-relaxed">
        {legend.sections.map((section) => {
          const highlight = "highlight" in section ? section.highlight : false;
          const points = "points" in section ? section.points : undefined;
          const examples = "examples" in section ? section.examples : undefined;

          return (
            <section
              key={section.title}
              className={cn(
                "rounded-xl border px-3 py-3",
                highlight
                  ? "border-amber-brand/35 bg-amber-brand/10"
                  : "border-line bg-surface2/70"
              )}
            >
              <div className="mb-2 flex items-center gap-2">
                {highlight && <IconAlertTriangle size={13} className="text-amber-brand shrink-0" />}
                <h3 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-amber-brand underline decoration-amber-brand/70 underline-offset-4">
                  {section.title}
                </h3>
              </div>
              <p className="font-bold text-white">
                {section.important}
              </p>
              {points && (
                <div className="mt-2 space-y-1.5 text-dim">
                  {points.map((point) => (
                    <p key={point} className="flex gap-2" style={{ textAlign: "justify" }}>
                      <span className="mt-[0.55em] h-1 w-1 shrink-0 rounded-full bg-amber-brand" />
                      <span>{point}</span>
                    </p>
                  ))}
                </div>
              )}
              {examples && (
                <div className="mt-2 space-y-1.5">
                  {examples.map((example) => (
                    <p
                      key={example}
                      className="rounded-lg border border-line/70 bg-black/15 px-2.5 py-2 text-dim"
                      style={{ textAlign: "justify" }}
                    >
                      <span className="font-bold text-amber-brand underline decoration-amber-brand/60 underline-offset-4">
                        {lang === "ru" ? "Пример:" : "Przykład:"}
                      </span>{" "}
                      {example}
                    </p>
                  ))}
                </div>
              )}
            </section>
          );
        })}

        <section className="rounded-xl border border-green-500/30 bg-green-soft/70 px-3 py-3">
          <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-green-300 underline decoration-green-300/70 underline-offset-4">
            {legend.summaryTitle}
          </h3>
          <div className="space-y-1.5">
            {legend.summary.map((item) => (
              <p key={item} className="flex gap-2 text-dim" style={{ textAlign: "justify" }}>
                <IconCheck size={13} className="mt-0.5 shrink-0 text-green-300" />
                <span>{item}</span>
              </p>
            ))}
          </div>
        </section>
      </div>
    </Card>
  );
}
