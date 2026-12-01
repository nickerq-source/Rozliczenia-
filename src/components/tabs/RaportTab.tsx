"use client";

// Zakładka Raport — agregacja roczna: podsumowanie, ranking faktur, wykres

import { useMemo, useState, ReactNode } from "react";
import { WorkspaceData, MiesiącId, PDFImportData } from "@/lib/types";
import {
  obliczWynikMiesiaca,
  domyslneDaneMiesiaca,
  formatZl,
  pozycjeLeasingu,
} from "@/lib/business-logic";
import {
  formatRangeLabel,
  POLSKIE_MIESIACE,
} from "@/lib/dates";
import { normalizeMonthInvoices } from "@/lib/invoice-weeks";
import { Card } from "../ui/Card";
import {
  IconChartBar,
  IconTrophy,
  IconRoad,
  IconCalendar,
  IconPackage,
  IconMoneybag,
  IconAlertTriangle,
} from "../ui/icons";
import { kosztyWgKategorii, getUstawienia } from "@/lib/tax";
import type { CompanyPeriod } from "@/lib/company-settlement";
import { CompanyForecast } from "../admin/CompanyForecast";
import { TransportStatement } from "../admin/TransportStatement";
import { currentPurchases, investmentStatement } from "@/lib/investments";
import { cn } from "@/lib/utils";
import { Rozliczenie5050Panel } from "../Rozliczenie5050Panel";
import { sumMoney } from "@/lib/invoice-settlement";
import { calculateInvoiceAmounts } from "@/lib/invoice-amounts";
import { driverLoopUnit } from "@/lib/driver-translations";

interface Props {
  data: WorkspaceData;
  period: CompanyPeriod;
}

interface RankRow {
  id: string;
  label: string;
  monthName: string;
  weekNumber?: number;
  kwota: number;
  pdf?: PDFImportData;
}

function Row({
  label,
  value,
  note,
  valueClass,
}: {
  label: string;
  value: number;
  note?: string;
  valueClass?: string;
}) {
  return (
    <div className="flex items-center gap-2 py-2 border-b border-line last:border-0">
      <span className="text-sm text-ink flex-1">
        {label}
        {note && <span className="text-xs text-dim ml-1.5">{note}</span>}
      </span>
      <span className={cn("tabular-nums text-sm font-semibold", valueClass ?? "text-ink")}>{formatZl(value)}</span>
    </div>
  );
}

function StatPill({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <span className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-surface border border-line text-xs">
      <span className="text-amber-brand">{icon}</span>
      <span className="text-dim">{label}</span>
      <span className="font-bold text-white tabular-nums">{value}</span>
    </span>
  );
}

export function RaportTab({ data, period }: Props) {
  const [najlepszePierwsze, setNajlepszePierwsze] = useState(true);

  const podatki = period.months;
  const kategorie = useMemo(() => kosztyWgKategorii(data, period.through), [data, period.through]);
  const ustawienia = useMemo(() => getUstawienia(data, period.through), [data, period.through]);
  const podatkiSuma = useMemo(() => {
    const aktywne = podatki.filter((p) => p.aktywny);
    return {
      sprzedazNetto: aktywne.reduce((s, p) => s + p.sprzedazNetto, 0),
      vatNalezny: aktywne.reduce((s, p) => s + p.vatNalezny, 0),
      kosztyNetto: aktywne.reduce((s, p) => s + p.kosztyNetto, 0),
      vatNaliczony: aktywne.reduce((s, p) => s + p.vatNaliczony, 0),
      vatDoZaplaty: aktywne.reduce((s, p) => s + Math.max(0, p.vatDoZaplaty), 0),
      vatNadwyzkaKoncowa:
        podatki[podatki.length - 1]?.vatNadwyzkaDoPrzeniesienia ?? 0,
      kosztyPodatkowe: aktywne.reduce((s, p) => s + p.kosztyPodatkowe, 0),
      pit: period.totals.incomeTax,
      zdrowotna: aktywne.reduce((s, p) => s + p.zdrowotna, 0),
      podatekPracownika: aktywne.reduce((s, p) => s + p.podatekDochodowyPracownika, 0),
      zdrowotnaPracownika: aktywne.reduce((s, p) => s + p.skladkaZdrowotnaPracownika, 0),
      zusPracownika: aktywne.reduce((s, p) => s + p.pozostaleSkladkiZusPracownika, 0),
      obciazeniaPracownika: aktywne.reduce((s, p) => s + p.obciazeniaPracownika, 0),
      rafal: aktywne.reduce((s, p) => ({ payout: s.payout + p.rafal.payout, charges: s.charges + p.rafal.charges, taxCost: s.taxCost + p.rafal.taxCost, incomplete: s.incomplete || p.rafal.incomplete }), { payout: 0, charges: 0, taxCost: 0, incomplete: false }),
      zyskPo: sumMoney(podatki.map(p => p.zyskPoPodatkach)),
      cashflow: period.totals.finalCash,
      dochodYtd: podatki[podatki.length - 1]?.dochodYtd ?? 0,
      pitYtd: podatki[podatki.length - 1]?.pitYtd ?? 0,
      miesiaceZRozliczeniem: aktywne,
    };
  }, [podatki, period.totals]);

  const raport = useMemo(() => {
    const leasingMiesieczny: { m: MiesiącId; wpisy: ReturnType<typeof pozycjeLeasingu> }[] = [];
    let przychod = 0, wynagrodzenie = 0, wynagrodzenieNaliczane = 0;
    let potraceniaKierowcy = 0, paliwo = 0, inne = 0, leasing = 0;
    let podatekPrac = 0, zdrowotnaPrac = 0, zusPrac = 0, obciazeniaPrac = 0;
    let oficjalnyBrutto = 0, nieoficjalne = 0;
    let aktywne = 0, kmTotal = 0, kolkaTotal = 0, zysk = 0;
    const miesieczne: {
      m: MiesiącId;
      przychod: number;
      koszty: number;
      active: boolean;
      ongoing: number;
      invested: number;
      after: number;
      paliwo: number;
      wynagrodzenie: number;
      zysk: number;
    }[] = [];
    const ranking: RankRow[] = [];

    for (const tax of podatki) {
      const m = tax.miesiac;
      const u = getUstawienia(data, m);
      const dane = data.miesiace[m] ?? domyslneDaneMiesiaca(m);
      const wynik = obliczWynikMiesiaca(m, dane, u, data.miesiace);

      const investment = investmentStatement(tax.cashflowPoPodatkach, period.investments.items.filter(item => item.month === m));
      // Opposite entries may net to zero for tax while still belonging to separate expense categories.
      const aktywny = tax.aktywny || investment.items.length > 0 || [wynik.paliwo, wynik.inne, wynik.leasing].some(v => v !== 0);

      if (aktywny) {
        aktywne++;
        przychod += wynik.przychod;
        wynagrodzenie += wynik.wynagrodzenieDoWyplaty;
        wynagrodzenieNaliczane += wynik.wynagrodzeniePracownika;
        potraceniaKierowcy += wynik.potraceniaKierowcy;
        podatekPrac += wynik.podatekDochodowyPracownika;
        zdrowotnaPrac += wynik.skladkaZdrowotnaPracownika;
        zusPrac += wynik.pozostaleSkladkiZusPracownika;
        obciazeniaPrac += wynik.obciazeniaPracownika;
        // Rozbicie pensji na oficjalną (do podatku) i nieoficjalną (gotówka)
        if (u.pracownikOficjalnyEnabled && wynik.wynagrodzeniePracownika > 0) {
          const brutto = tax.wynagrodzeniePodatkowe - tax.obciazeniaPracownika;
          oficjalnyBrutto += brutto;
          nieoficjalne += Math.max(0, wynik.wynagrodzeniePracownika - brutto);
        }
        paliwo += wynik.paliwo;
        inne += wynik.inne;
        leasing += wynik.leasing;
        const wpisy = pozycjeLeasingu({ inneKoszty: dane.inneKoszty, leasing: wynik.leasingLegacy }, u).filter(w => w.brutto !== 0);
        if (wpisy.length) leasingMiesieczny.push({ m, wpisy });
        zysk += wynik.zysk;
      }

      miesieczne.push({
        active: aktywny,
        ongoing: sumMoney([wynik.kosztyOperacyjne, -investment.invested]),
        invested: investment.invested, after: investment.after,
        m,
        przychod: wynik.przychod,
        koszty: aktywny ? wynik.kosztyOperacyjne : 0,
        paliwo: wynik.paliwo,
        wynagrodzenie: wynik.wynagrodzenieDoWyplaty + wynik.rafal.payout,
        zysk: investment.before,
      });

      // Ranking tygodni + suma km/kółek z importów PDF
      const invoices = normalizeMonthInvoices(dane.faktury, m);
      invoices.forEach((saved) => {
        const imp = saved.pdfImport;
        if (imp) {
          kmTotal += imp.sumaKm;
          kolkaTotal += imp.ileKolek;
        }
        const invoiceGross = calculateInvoiceAmounts(saved, u).brutto;
        if (invoiceGross !== 0) {
          ranking.push({
            id: saved.id,
            label: saved.customRange
              ? formatRangeLabel(saved.customRange.od, saved.customRange.do)
              : saved.label,
            monthName: POLSKIE_MIESIACE[m],
            weekNumber: saved.weekIndex == null ? undefined : saved.weekIndex + 1,
            kwota: invoiceGross,
            pdf: imp,
          });
        }
      });
    }

    // Rangi liczone zawsze od najlepszej (1 = najwyższa kwota)
    const sortedDesc = [...ranking].sort((a, b) => b.kwota - a.kwota);
    return {
      przychod, wynagrodzenie, wynagrodzenieNaliczane, potraceniaKierowcy,
      podatekPrac, zdrowotnaPrac, zusPrac, obciazeniaPrac, oficjalnyBrutto, nieoficjalne,
      oficjalneOn: podatki.some(p => p.aktywny && getUstawienia(data, p.miesiac).pracownikOficjalnyEnabled),
      paliwo, inne, leasing, leasingMiesieczny, zysk,
      aktywne, kmTotal, kolkaTotal, miesieczne, sortedDesc,
    };
  }, [data, podatki, period.investments.items]);

  const wyswietlane = najlepszePierwsze
    ? raport.sortedDesc
    : [...raport.sortedDesc].reverse();

  const maxSlupek = Math.max(
    1,
    ...raport.miesieczne.map(x => Math.max(Math.abs(x.przychod), Math.abs(x.ongoing)))
  );
  const purchases = currentPurchases(raport, period.investments.items);
  const aktywneMiesieczne = raport.miesieczne.filter(x => x.active);
  const najlepszyMiesiac = aktywneMiesieczne.reduce<typeof aktywneMiesieczne[number] | null>(
    (best, x) => (!best || x.zysk > best.zysk ? x : best),
    null
  );
  const najgorszyMiesiac = aktywneMiesieczne.reduce<typeof aktywneMiesieczne[number] | null>(
    (worst, x) => (!worst || x.zysk < worst.zysk ? x : worst),
    null
  );
  const sredniZysk = aktywneMiesieczne.length
    ? aktywneMiesieczne.reduce((s, x) => s + x.zysk, 0) / aktywneMiesieczne.length
    : 0;
  const przychodPorownanie = aktywneMiesieczne.reduce((s, x) => s + x.przychod, 0);
  const paliwoProc = przychodPorownanie > 0
    ? (aktywneMiesieczne.reduce((s, x) => s + x.paliwo, 0) / przychodPorownanie) * 100
    : 0;
  const wynagrodzenieProc = przychodPorownanie > 0
    ? (aktywneMiesieczne.reduce((s, x) => s + x.wynagrodzenie, 0) / przychodPorownanie) * 100
    : 0;

  const medal = (rank: number) =>
    rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : null;

  return (
    <div className="space-y-4">
      {/* ── SEKCJA 1: PODSUMOWANIE ROCZNE ───────────────────────────────── */}
      <Card>
        <div className="flex items-center gap-2 mb-4">
          <IconChartBar size={20} className="text-amber-brand" />
          <h2 className="text-lg font-bold text-white">Raport · {period.label}</h2>
        </div>
        <TransportStatement revenue={raport.przychod} wages={sumMoney([raport.wynagrodzenie, podatkiSuma.rafal.payout])}
          purchases={purchases} taxes={period.totals.liabilities} investment={period.investments} />
        {podatkiSuma.rafal.incomplete && <p className="text-sm text-amber-300">Niepełne dane rozliczenia Rafała.</p>}
        <details className="border-b border-line">
          <summary className="cursor-pointer py-3 text-sm font-bold text-amber-brand">Wypłaty, zakupy i leasing: szczegóły</summary>

        <Row label="Przychód brutto łącznie (faktury)" value={raport.przychod} />

        <p className="mb-1 mt-4 text-xs font-bold uppercase tracking-wider text-amber-brand">
          Wypłaty i składki kierowców (bez VAT)
        </p>
        <Row
          label={raport.potraceniaKierowcy > 0 ? "Wypłata Żeni po potrąceniach" : "Wypłata Żeni"}
          value={raport.wynagrodzenie}
          note={
            raport.potraceniaKierowcy > 0
              ? `naliczone ${formatZl(raport.wynagrodzenieNaliczane)}, potrącenia ${formatZl(raport.potraceniaKierowcy)}`
              : undefined
          }
        />
        {podatkiSuma.rafal.payout > 0 && <Row label="Wypłata Rafała" value={podatkiSuma.rafal.payout} />}
        <Row label="Wypłaty kierowców razem" value={sumMoney([raport.wynagrodzenie, podatkiSuma.rafal.payout])} />
        <Row label="Żenia · podatek dochodowy" value={raport.podatekPrac} />
        <Row label="Żenia · składka zdrowotna" value={raport.zdrowotnaPrac} />
        <Row label="Żenia · pozostałe składki ZUS" value={raport.zusPrac} />
        {podatkiSuma.rafal.charges > 0 && <Row label="Rafał · zobowiązania z umowy" value={podatkiSuma.rafal.charges} />}

        <p className="mb-1 mt-4 text-xs font-bold uppercase tracking-wider text-dim">
          Bieżące zakupy brutto
        </p>
        <Row label="Paliwo" value={raport.paliwo} />
        <Row label="Zakupy bieżące bez paliwa i leasingu" value={purchases.other} />
        <Row label="Leasing bieżący (bez inwestycji)" value={purchases.lease} />
        <Row label="Razem zakupy bieżące" value={purchases.total} />
        {raport.leasingMiesieczny.length > 0 && (
          <details className="mb-2 border-b border-line pb-2">
            <summary className="cursor-pointer py-2 text-sm text-amber-brand">Co składa się na leasing?</summary>
            <Row label="Leasing razem (brutto)" value={raport.leasing} />
            <dl className="space-y-3">
              {raport.leasingMiesieczny.map(({ m, wpisy }) => (
                <div key={m}>
                  <dt className="text-xs font-bold text-dim">{POLSKIE_MIESIACE[m]} 2026</dt>
                  {wpisy.map(w => <dd key={w.id} className="flex items-baseline justify-between gap-3 py-1 text-sm">
                    <span className="min-w-0 break-words">{w.nazwa}</span>
                    <span className="shrink-0 tabular-nums">{formatZl(w.brutto)}</span>
                  </dd>)}
                </div>
              ))}
            </dl>
          </details>
        )}

        <p className="mt-4 text-xs font-bold uppercase text-dim">Rozliczenie wszystkich wydatków, wraz z inwestycjami</p>
        <Row label="Inne koszty" value={raport.inne} />
        <Row label="Wydatki razem (z inwestycjami)" value={sumMoney(raport.miesieczne.map(m => m.koszty))} />
        <Row label="Wynik przed podatkami (po inwestycjach)" value={raport.zysk} />
        <Row label="− VAT do zapłaty" value={podatkiSuma.vatDoZaplaty} />
        <Row label="− Podatek dochodowy transportu" value={podatkiSuma.pit} />
        <Row label="− Rezerwa na zdrowotną właściciela" value={podatkiSuma.zdrowotna} />
        </details>
      </Card>
      <CompanyForecast period={period} />

      {/* Pill-statystyki */}
      <div className="flex flex-wrap gap-2">
        <StatPill
          icon={<IconCalendar size={14} />}
          label="Aktywnych miesięcy:"
          value={String(raport.aktywne)}
        />
        <StatPill
          icon={<IconRoad size={14} />}
          label="Kilometry z PDF:"
          value={raport.kmTotal.toLocaleString("pl-PL")}
        />
        <StatPill
          icon={<IconPackage size={14} />}
          label="Kółka z PDF:"
          value={String(raport.kolkaTotal)}
        />
      </div>

      {aktywneMiesieczne.length > 0 && (
        <Card>
          <div className="flex items-center gap-2 mb-3">
            <IconChartBar size={18} className="text-amber-brand" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-dim">
              Porównanie miesięcy po podatkach, przed inwestycjami
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-surface2 border border-line p-3">
              <p className="text-[11px] text-dim">Najlepszy miesiąc</p>
              <p className="text-sm font-bold text-white">{najlepszyMiesiac ? POLSKIE_MIESIACE[najlepszyMiesiac.m] : "—"}</p>
              <p className="tabular-nums">{formatZl(najlepszyMiesiac?.zysk ?? 0)}</p>
            </div>
            <div className="rounded-xl bg-surface2 border border-line p-3">
              <p className="text-[11px] text-dim">Najsłabszy miesiąc</p>
              <p className="text-sm font-bold text-white">{najgorszyMiesiac ? POLSKIE_MIESIACE[najgorszyMiesiac.m] : "—"}</p>
              <p className="tabular-nums">{formatZl(najgorszyMiesiac?.zysk ?? 0)}</p>
            </div>
          </div>
          <details className="mt-3 border-y border-line">
            <summary className="cursor-pointer py-3 text-sm font-semibold text-amber-brand">Wyniki miesiąc po miesiącu</summary>
            <table className="w-full text-right text-xs tabular-nums"><thead className="text-dim"><tr>
              <th scope="col" className="text-left">Miesiąc</th><th scope="col">Przed inwest.</th><th scope="col">Inwestycje</th><th scope="col">Po inwest.</th>
            </tr></thead><tbody>{aktywneMiesieczne.map(x => <tr key={x.m} className="border-t border-line">
              <th scope="row" className="py-2 text-left font-medium">{POLSKIE_MIESIACE[x.m].slice(0, 3)}</th>
              {[x.zysk, x.invested, x.after].map((v, i) => <td key={i}>{formatZl(v)}</td>)}
            </tr>)}</tbody></table>
          </details>
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-dim">Średni wynik przed inwestycjami</span>
              <span className="tabular-nums text-ink">{formatZl(sredniZysk)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-dim">Paliwo jako % przychodu brutto</span>
              <span className="tabular-nums text-amber-brand">{paliwoProc.toFixed(1).replace(".", ",")}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-dim">Wypłaty kierowców jako % przychodu brutto</span>
              <span className="tabular-nums text-amber-brand">{wynagrodzenieProc.toFixed(1).replace(".", ",")}%</span>
            </div>
          </div>
        </Card>
      )}

      {/* Rozpiska podatkowa nie jest drugim wynikiem transportu. */}
      <Card>
        <details>
        <summary className="cursor-pointer text-sm font-bold text-amber-brand">Rozwinięcie podatków i składek za okres</summary>
        <div className="mt-3 flex items-center gap-2 mb-1">
          <IconMoneybag size={18} className="text-amber-brand" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-dim">
            Podatki i składki · {period.label}
          </h3>
        </div>
        <p className="text-[11px] text-dim/60 mb-3">
            Forma opodatkowania na koniec okresu: <b className="text-ink">{ustawienia.taxForm === "skala" ? "skala podatkowa" : "podatek liniowy"}</b>.
          Szacunek pomocniczy — ostateczne rozliczenie potwierdza księgowa.
        </p>

        <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1">VAT</p>
        <Row label="Sprzedaż netto" value={podatkiSuma.sprzedazNetto} />
        <Row label="VAT należny" value={podatkiSuma.vatNalezny} />
        <Row label="Koszty netto" value={podatkiSuma.kosztyNetto} />
        <Row label="VAT naliczony (do odliczenia)" value={podatkiSuma.vatNaliczony} />
        <Row label="VAT do zapłaty w okresie" value={podatkiSuma.vatDoZaplaty} />
        <Row
          label="Nadwyżka VAT do przeniesienia na koniec okresu"
          value={podatkiSuma.vatNadwyzkaKoncowa}
          valueClass="text-green-300"
        />

        {(raport.oficjalneOn || raport.obciazeniaPrac > 0) && (
          <>
            <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1 mt-4">Żenia: wypłata a koszt podatkowy</p>
            {raport.oficjalneOn && <Row label="Oficjalne — brutto wg umowy" value={raport.oficjalnyBrutto} />}
            {raport.podatekPrac > 0 && <Row label="Podatek dochodowy pracownika" value={raport.podatekPrac} />}
            {raport.zdrowotnaPrac > 0 && <Row label="Składka zdrowotna pracownika" value={raport.zdrowotnaPrac} />}
            {raport.zusPrac > 0 && <Row label="Pozostałe składki ZUS pracownika" value={raport.zusPrac} />}
            <Row label="Razem obciążenia pracownika" value={raport.obciazeniaPrac} valueClass="text-amber-brand" />
            {raport.oficjalneOn && <Row label="Razem oficjalne (do podatku)" value={raport.oficjalnyBrutto + raport.obciazeniaPrac} valueClass="text-green-300" />}
            {raport.oficjalneOn && <Row label="Nieoficjalne (poza podatkiem)" value={raport.nieoficjalne} valueClass="text-red-300" />}
          </>
        )}

        <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1 mt-4">Podatek dochodowy</p>
        <Row label="Przychód netto (sprzedaż)" value={podatkiSuma.sprzedazNetto} />
        <Row label="Koszty uznane do podatku dochodowego" value={podatkiSuma.kosztyPodatkowe} />
        {podatkiSuma.rafal.taxCost > 0 && <Row label="W tym Rafał · koszt umowy" value={podatkiSuma.rafal.taxCost} />}
        <Row
          label={podatkiSuma.dochodYtd >= 0 ? "Łączny wynik podatkowy za wybrany okres" : "Niewykorzystana strata na koniec okresu"}
          value={Math.abs(podatkiSuma.dochodYtd)}
        />
        <Row label="Podatek dochodowy wyliczony narastająco" value={podatkiSuma.pitYtd} />
        <Row label="Podatek dochodowy do zapłaty łącznie" value={podatkiSuma.pit} />

        <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1 mt-4">Zdrowotna właściciela — rezerwa</p>
        <Row label="Suma rezerw na zdrowotną właściciela" value={podatkiSuma.zdrowotna} />

        <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1 mt-4">Wynik po uwzględnieniu inwestycji</p>
        <Row label="Wynik gotówkowy przed podatkami" value={raport.zysk} />
        <Row label="Po dochodowym i zdrowotnej — przed VAT" value={podatkiSuma.zyskPo} />
        <Row label="Wynik transportu po kosztach i podatkach" value={podatkiSuma.cashflow} valueClass={podatkiSuma.cashflow >= 0 ? "text-green-300" : "text-red-300"} />

        {/* Łączne podatki i składki za okres (VAT do zapłaty nigdy ujemny) */}
        {(() => {
          const vatOkres = podatkiSuma.vatDoZaplaty;
          const total = period.totals.liabilities;
          return (
            <div className="mt-4 rounded-2xl border border-amber-brand/40 bg-amber-brand/10 p-3">
              <p className="mb-1 text-xs font-bold uppercase tracking-wider text-amber-brand">
                Łączne podatki i składki · {period.label}
              </p>
              <Row label="VAT do zapłaty łącznie" value={vatOkres} />
              <Row label="Podatek dochodowy do zapłaty łącznie" value={podatkiSuma.pit} />
              <Row label="Rezerwa na zdrowotną właściciela" value={podatkiSuma.zdrowotna} />
              <Row label="Żenia · podatek dochodowy" value={podatkiSuma.podatekPracownika} />
              <Row label="Żenia · składka zdrowotna" value={podatkiSuma.zdrowotnaPracownika} />
              <Row label="Żenia · pozostałe składki ZUS" value={podatkiSuma.zusPracownika} />
              {podatkiSuma.rafal.charges > 0 && <Row label="Rafał · zobowiązania z umowy" value={podatkiSuma.rafal.charges} />}
              <Row label="RAZEM PODATKI I SKŁADKI ZA OKRES" value={total} valueClass="text-amber-brand" />
              <p className="mt-2 text-[11px] text-dim/70">
                Wyliczenia są szacunkowe. Ostateczne rozliczenie potwierdza księgowa.
              </p>
            </div>
          );
        })()}

        {/* Tabela miesięczna */}
        {podatkiSuma.miesiaceZRozliczeniem.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-[11px] tabular-nums">
              <thead>
                <tr className="text-dim text-left border-b border-line">
                  <th className="py-1 pr-2 font-medium">Mies.</th>
                  <th className="py-1 pr-2 font-medium text-right">Dochód</th>
                  <th className="py-1 pr-2 font-medium text-right">Saldo VAT*</th>
                  <th className="py-1 pr-2 font-medium text-right">Podatek dochodowy</th>
                  <th className="py-1 font-medium text-right">Rezerwa zdrowotna</th>
                </tr>
              </thead>
              <tbody>
                {podatkiSuma.miesiaceZRozliczeniem.map((p) => (
                  <tr key={p.miesiac} className="border-b border-line/50 last:border-0">
                    <td className="py-1 pr-2 text-dim">{POLSKIE_MIESIACE[p.miesiac].slice(0, 3)}</td>
                    <td className={cn("py-1 pr-2 text-right", p.dochod < 0 ? "text-red-300" : "text-ink")}>
                      {formatZl(p.dochod)}
                    </td>
                    <td className={cn("py-1 pr-2 text-right", p.vatDoZaplaty < 0 ? "text-green-300" : "text-ink")}>
                      {formatZl(p.vatDoZaplaty)}
                    </td>
                    <td className="py-1 pr-2 text-right text-ink">{formatZl(p.pitMiesiac)}</td>
                    <td className="py-1 text-right text-ink">{formatZl(p.zdrowotna)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-dim">* Dodatnie saldo VAT: do zapłaty. Ujemne: do przeniesienia, nie do wypłaty.</p>
          </div>
        )}
        </details>
      </Card>

      {/* ── SEKCJA: KOSZTY WEDŁUG KATEGORII ──────────────────────────────── */}
      {kategorie.kategorie.length > 0 && (
        <Card>
          <div className="flex items-center gap-2 mb-3">
            <IconPackage size={18} className="text-amber-brand" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-dim">
              Wpisane zakupy i tankowania według kategorii (brutto)
            </h3>
          </div>
          <div className="space-y-1">
            {kategorie.kategorie.map((k, i) => {
              const max = kategorie.kategorie[0]?.suma || 1;
              return (
                <div key={k.kategoria} className="flex items-center gap-2">
                  <span className="w-32 shrink-0 text-xs text-ink truncate">
                    {i === 0 && "🏆 "}
                    {k.label}
                    {(k.kategoria === "inne" || k.kategoria === "art_spozywcze") && (
                      <IconAlertTriangle size={10} className="inline ml-1 text-amber-brand" />
                    )}
                  </span>
                  <div className="flex-1 h-4 bg-surface2 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-brand/70 rounded-full"
                      style={{ width: `${(k.suma / max) * 100}%`, minWidth: 4 }}
                    />
                  </div>
                  <span className="w-24 shrink-0 text-right text-xs text-ink tabular-nums">
                    {formatZl(k.suma)}
                  </span>
                  <span className="w-8 shrink-0 text-right text-[10px] text-dim tabular-nums">
                    ×{k.liczba}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[10px] text-dim/60 mt-3">
            Skategoryzowano przez: reguły {kategorie.zrodla.rule} · AI {kategorie.zrodla.ai} · ręcznie {kategorie.zrodla.manual}
          </p>
        </Card>
      )}

      {/* ── SEKCJA 2: RANKING FAKTUR ────────────────────────────────────── */}
      <Card>
        <div className="flex items-center gap-2 mb-3">
          <IconTrophy size={18} className="text-amber-brand" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-dim flex-1">
            Faktury według kwoty brutto
          </h3>
          {raport.sortedDesc.length > 1 && (
            <button
              onClick={() => setNajlepszePierwsze((v) => !v)}
              className="shrink-0 px-2.5 py-1 rounded-lg border border-line text-xs text-dim hover:text-ink hover:border-dim transition-all duration-150"
            >
              {najlepszePierwsze ? "Od największej" : "Od najmniejszej"}
            </button>
          )}
        </div>

        {raport.sortedDesc.length === 0 ? (
          <p className="py-4 text-center text-sm text-dim/60">
            Brak faktur — dodaj pierwszą w zakładce Zarobek
          </p>
        ) : (
          <div className="space-y-1">
            {wyswietlane.map((row) => {
              const rank = raport.sortedDesc.indexOf(row) + 1;
              const ostatni =
                raport.sortedDesc.length > 1 && rank === raport.sortedDesc.length;
              return (
                <div
                  key={`${row.monthName}-${row.id}`}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2.5"
                  style={ostatni ? { background: "#3a1212" } : undefined}
                >
                  <span className="shrink-0 w-8 text-center">
                    {medal(rank) ?? (
                      <span className="text-xs text-dim tabular-nums">#{rank}</span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink truncate">{row.label}</p>
                    <p className="text-[11px] text-dim">
                      {row.monthName}{row.weekNumber != null && `, tydzień ${row.weekNumber}`}
                      {row.pdf && (
                        <span className="text-dim/60">
                          {" "}· {row.pdf.ileKolek} {driverLoopUnit("pl", row.pdf.ileKolek)} · {row.pdf.sumaKm} km
                          {(row.pdf.manualAdditionsBrutto ?? 0) > 0 && (
                            <> · dodatki {formatZl(row.pdf.manualAdditionsBrutto ?? 0)}</>
                          )}
                        </span>
                      )}
                    </p>
                    {row.pdf?.komentarz && (
                      <p className="mt-0.5 text-[10px] text-amber-brand/80 line-clamp-2">
                        Komentarz: {row.pdf.komentarz}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 tabular-nums text-sm font-bold text-amber-brand">
                    {formatZl(row.kwota)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── SEKCJA 3: WYKRES MIESIĘCZNY ─────────────────────────────────── */}
      <Card>
        <div className="flex items-center gap-2 mb-4">
          <IconChartBar size={18} className="text-amber-brand" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-dim flex-1">
            Sprzedaż i wydatki bieżące przed podatkami właściciela
          </h3>
          <span className="flex items-center gap-2 text-[10px] text-dim">
            <span className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-brand" /> przychód
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-400/80" /> bez inwestycji
            </span>
          </span>
        </div>

        <div className="flex items-end justify-between gap-1 h-32">
          {raport.miesieczne.map(({ m, przychod, ongoing: koszty }) => (
            <div key={m} className="flex-1 flex flex-col items-center gap-1 min-w-0">
              <div className="flex items-end gap-0.5 h-24 w-full justify-center">
                <div className="flex flex-col items-center justify-end h-full w-[40%] max-w-4">
                  {przychod !== 0 && (
                    <span className="text-[8px] text-amber-brand tabular-nums leading-none mb-0.5">
                      {Math.round(przychod / 1000)}k
                    </span>
                  )}
                  <div
                    className="w-full rounded-t-sm bg-amber-brand"
                    style={{ height: `${(Math.abs(przychod) / maxSlupek) * 100}%`, minHeight: przychod !== 0 ? 2 : 0 }}
                  />
                </div>
                <div className="flex flex-col items-center justify-end h-full w-[40%] max-w-4">
                  {koszty !== 0 && (
                    <span className="text-[8px] text-red-300 tabular-nums leading-none mb-0.5">
                      {Math.round(koszty / 1000)}k
                    </span>
                  )}
                  <div
                    className="w-full rounded-t-sm bg-red-400/80"
                    style={{ height: `${(Math.abs(koszty) / maxSlupek) * 100}%`, minHeight: koszty !== 0 ? 2 : 0 }}
                  />
                </div>
              </div>
              <span className="text-[10px] text-dim">{POLSKIE_MIESIACE[m].slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </Card>

      <Rozliczenie5050Panel
        ustawienia={ustawienia}
        wszystkieMiesiace={data.miesiace}
        miesiac={period.through}
        dane={data.miesiace[period.through]}
        koniecOkresu={period.through}
        domyslnyZakres="okres"
        tytul="Rozliczenie 50/50 (Artur / Damian)"
      />
    </div>
  );
}
