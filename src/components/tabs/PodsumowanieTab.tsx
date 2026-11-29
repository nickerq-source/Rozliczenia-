"use client";

// Zakładka Podsumowanie — karta P&L z wyróżnionym zyskiem

import { useMemo, ReactNode } from "react";
import {
  DaneMiesiaca,
  DocumentStatus,
  KosztVatInfo,
  MiesiącId,
  UstawieniaPodatkowe,
  WpisInnegoKosztu,
  WpisTankowania,
} from "@/lib/types";
import { obliczLeasingLegacy, czyTankowanieWliczane, obliczWynikMiesiaca, formatZl, formatZlCaly } from "@/lib/business-logic";
import { POLSKIE_MIESIACE } from "@/lib/dates";
import { Card } from "../ui/Card";
import { PodatkiCard } from "../PodatkiCard";
import { ObciazeniaSekcja } from "../ObciazeniaSekcja";
import {
  efektywnaKwotaWolna,
  kategoriaLabel,
  PodatkiMiesiaca,
  rozbijWpis,
} from "@/lib/tax";
import { wyjasnijPodatekMiesiaca } from "@/lib/income-tax-explanation";
import { logChange } from "@/lib/audit";
import {
  IconTrendingUp,
  IconUsers,
  IconGasStation,
  IconPackage,
  IconCar,
  IconMoneybag,
  IconCheck,
  IconCalendar,
  IconPaperclip,
  IconAlertTriangle,
} from "../ui/icons";
import { cn } from "@/lib/utils";
import { companyTaxLiabilities, cumulativeStatementRows, type CompanyPeriod } from "@/lib/company-settlement";
import { sumMoney } from "@/lib/invoice-settlement";

function Row({
  icon,
  label,
  value,
  valueClass,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  valueClass?: string;
}) {
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-line last:border-0">
      <span className="text-dim shrink-0">{icon}</span>
      <span className="text-sm text-ink flex-1">{label}</span>
      <span className={cn("tabular-nums text-sm font-semibold", valueClass ?? "text-ink")}>
        {formatZl(value)}
      </span>
    </div>
  );
}

interface PodsumowanieProps {
  months?: Partial<Record<number, DaneMiesiaca>>;
  scope?: "company" | "payroll";
  miesiac: MiesiącId;
  dane: DaneMiesiaca;
  token: string;
  userName: string;
  onUpdate?: (updater: (prev: DaneMiesiaca) => DaneMiesiaca) => void;
  isAdmin?: boolean;
  // Szacunek podatkowy miesiąca (tylko admin)
  podatki?: PodatkiMiesiaca;
  period?: CompanyPeriod;
  taxForm?: "skala" | "liniowy";
  ustawienia?: UstawieniaPodatkowe;
}

function statusDokumentu(wpis: KosztVatInfo): DocumentStatus {
  if (wpis.documentStatus) return wpis.documentStatus;
  return (wpis.hasInvoice ?? true) ? "faktura" : "brak";
}

function statusLabel(status: DocumentStatus): string {
  if (status === "brak") return "brak dokumentu";
  return status;
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadText(filename: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function htmlEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function PodsumowanieTab({
  miesiac,
  dane,
  token,
  userName,
  onUpdate,
  isAdmin = false,
  podatki,
  period,
  taxForm = "skala",
  ustawienia,
  scope,
  months,
}: PodsumowanieProps) {
  const wynik = useMemo(() => obliczWynikMiesiaca(miesiac, dane, ustawienia, months), [miesiac, dane, ustawienia, months]);
  const zyskDodatni = wynik.zysk >= 0;
  const taxFreeAmountForModule = ustawienia
    ? efektywnaKwotaWolna(ustawienia)
    : 0;
  const wyjasnieniePodatku = podatki
    ? wyjasnijPodatekMiesiaca(podatki, {
        taxForm,
        taxFreeAmount: taxFreeAmountForModule,
      })
    : null;

  const wyplata = dane.wyplata ?? { status: "niewypłacone" as const };
  const wyplacone = wyplata.status === "wypłacone";

  // Wypłata do ręki = wynagrodzenie (dniówki + premia) − potrącenia kierowcy.
  const obciazeniaSuma = wynik.potraceniaKierowcy;
  const doWyplaty = wynik.wynagrodzenieDoWyplaty;

  function setMonthlyIncomeTaxRate(ratePercent: number | null) {
    if (!onUpdate) return;
    const previous = dane.podatekDochodowyStawkaMiesieczna ?? null;
    const next = ratePercent === null
      ? null
      : Math.min(100, Math.max(0, Math.round(ratePercent * 100) / 100));
    if (previous === next) return;

    onUpdate((prev) => ({
      ...prev,
      podatekDochodowyStawkaMiesieczna: next,
    }));
    logChange({
      workspaceId: token,
      userName,
      action: "podatek_dochodowy_stawka_miesieczna",
      entity: "month",
      entityId: String(miesiac),
      oldValue: { stawkaProcent: previous },
      newValue: { stawkaProcent: next },
      description: next === null
        ? `${userName} włączył automatyczne liczenie podatku dochodowego`
        : `${userName} ustawił podatek dochodowy na ${next}% dla miesiąca`,
      url: `/admin?miesiac=${miesiac}&zakladka=podsumowanie`,
    });
  }
  const kosztyEksport = useMemo(() => {
    if (!ustawienia) return [];
    type EksportRow = {
      data: string;
      typ: string;
      nazwa: string;
      kategoria: string;
      statusDokumentu: string;
      rozliczanyPodatkowo: string;
      zalaczniki: number;
      kwotaBrutto: number;
      netto: number;
      vat: number;
      vatDoOdliczenia: number;
      kosztPodatkowy: number;
    };
    const wpisy: {
      id: string;
      typ: "paliwo" | "inny";
      data: string;
      nazwa: string;
      koszt: number;
      wpis: KosztVatInfo & { koszt: number };
    }[] = [
      ...((dane.tankowanie ?? []) as WpisTankowania[]).filter(czyTankowanieWliczane).map((t) => ({
        id: t.id,
        typ: "paliwo" as const,
        data: t.data,
        nazwa: "paliwo",
        koszt: t.koszt,
        wpis: t as KosztVatInfo & { koszt: number },
      })),
      ...((dane.inneKoszty ?? []) as WpisInnegoKosztu[]).map((k) => ({
        id: k.id,
        typ: "inny" as const,
        data: k.data,
        nazwa: k.nazwa || "inny",
        koszt: k.koszt,
        wpis: k as KosztVatInfo & { koszt: number },
      })),
    ];
    const baza: EksportRow[] = wpisy.map((row) => {
      const r = rozbijWpis(row.wpis, ustawienia, row.typ === "paliwo" ? "paliwo_adblue" : "inne");
      const status = statusDokumentu(row.wpis);
      return {
        data: row.data,
        typ: row.typ,
        nazwa: row.nazwa,
        kategoria: kategoriaLabel(r.kategoria),
        statusDokumentu: statusLabel(status),
        rozliczanyPodatkowo: row.wpis.documentStatus === "brak" ? "nie" : (row.wpis.hasInvoice ?? true) ? "tak" : "nie",
        zalaczniki: row.wpis.zalaczniki?.length ?? 0,
        kwotaBrutto: r.brutto,
        netto: r.netto,
        vat: r.vat,
        vatDoOdliczenia: r.vatDoOdliczenia,
        kosztPodatkowy: r.kosztPit,
      };
    });

    // Pozycje bez faktury kosztowej, ale będące kosztem podatkowym: oficjalna
    // pensja (brutto wg umowy) + obciążenia pracownika + leasing. Nieoficjalna nadwyżka
    // NIE trafia do eksportu dla księgowej.
    const dodatkowe: EksportRow[] = [];
    const realnaPensja = wynik.wynagrodzeniePracownika;
    if (realnaPensja > 0) {
      const oficjalneOn = ustawienia.pracownikOficjalnyEnabled;
      const brutto = oficjalneOn ? ustawienia.pracownikBruttoMies : realnaPensja;
      dodatkowe.push({
        data: "",
        typ: "wynagrodzenie",
        nazwa: oficjalneOn ? "Wynagrodzenie (umowa)" : "Wynagrodzenie kierowcy",
        kategoria: "wynagrodzenie",
        statusDokumentu: oficjalneOn ? "umowa" : "—",
        rozliczanyPodatkowo: "tak",
        zalaczniki: 0,
        kwotaBrutto: brutto,
        netto: brutto,
        vat: 0,
        vatDoOdliczenia: 0,
        kosztPodatkowy: brutto,
      });
      const obciazenia = [
        { typ: "podatek_pracownika", nazwa: "Podatek dochodowy pracownika", kategoria: "podatek pracownika", kwota: wynik.podatekDochodowyPracownika },
        { typ: "zdrowotna_pracownika", nazwa: "Składka zdrowotna pracownika", kategoria: "ZUS", kwota: wynik.skladkaZdrowotnaPracownika },
        { typ: "zus_pracownika", nazwa: "Pozostałe składki ZUS pracownika", kategoria: "ZUS", kwota: wynik.pozostaleSkladkiZusPracownika },
      ];
      for (const obciazenie of obciazenia) {
        if (obciazenie.kwota <= 0) continue;
        dodatkowe.push({
          data: "",
          typ: obciazenie.typ,
          nazwa: obciazenie.nazwa,
          kategoria: obciazenie.kategoria,
          statusDokumentu: "deklaracja",
          rozliczanyPodatkowo: "tak",
          zalaczniki: 0,
          kwotaBrutto: obciazenie.kwota,
          netto: obciazenie.kwota,
          vat: 0,
          vatDoOdliczenia: 0,
          kosztPodatkowy: obciazenie.kwota,
        });
      }
    }
    const payroll = wynik.rafal.payroll;
    if (payroll) {
      for (const [typ, nazwa, amount] of [
        ["wynagrodzenie", "Rafał · umowa o pracę brutto", payroll.gross],
        ["zus_pracodawcy", "Rafał · składki pracodawcy", payroll.employerContributions],
      ] as const) {
        if (!amount) continue;
        dodatkowe.push({
          data: "", typ, nazwa, kategoria: "koszt zatrudnienia", statusDokumentu: "lista płac",
          rozliczanyPodatkowo: payroll.deductibleThisMonth ? "tak" : "nie", zalaczniki: 0,
          kwotaBrutto: amount, netto: amount, vat: 0, vatDoOdliczenia: 0,
          kosztPodatkowy: payroll.deductibleThisMonth ? amount : 0,
        });
      }
    }
    const leasingLegacy = obliczLeasingLegacy(dane);
    if (wynik.leasing > 0 && leasingLegacy > 0) {
      dodatkowe.push({
        data: "",
        typ: "leasing",
        nazwa: "Leasing",
        kategoria: "leasing",
        statusDokumentu: "faktura",
        rozliczanyPodatkowo: "tak",
        zalaczniki: 0,
        kwotaBrutto: leasingLegacy,
        netto: leasingLegacy,
        vat: 0,
        vatDoOdliczenia: 0,
        kosztPodatkowy: leasingLegacy,
      });
    }

    return [...baza, ...dodatkowe];
  }, [dane, ustawienia, wynik]);

  const kosztyBezDokumentu = useMemo(
    () => kosztyEksport.filter((k) => k.statusDokumentu === "brak dokumentu"),
    [kosztyEksport]
  );

  const exportSummary: [string, number][] = [
    ["Przychód brutto", wynik.przychod],
    ["Wypłaty kierowców razem", sumMoney([wynik.wynagrodzenieDoWyplaty, wynik.rafal.payout])],
    ["Paliwo brutto", wynik.paliwo], ["Inne koszty brutto", wynik.inne], ["Leasing brutto", wynik.leasing],
    ["Razem koszty operacyjne", wynik.kosztyOperacyjne],
    ["Wynik gotówkowy przed podatkami", wynik.zysk],
    ["Koszty uznane do podatku dochodowego", sumMoney(kosztyEksport.map(k => k.kosztPodatkowy))],
    ["VAT do zapłaty", Math.max(0, podatki?.vatDoZaplaty ?? 0)],
    ["Nadwyżka VAT do przeniesienia", podatki?.vatNadwyzkaDoPrzeniesienia ?? 0],
    ["Podatek dochodowy", podatki?.pitMiesiac ?? 0],
    ["Rezerwa na zdrowotną właściciela", podatki?.zdrowotna ?? 0],
    ["Podatek dochodowy pracownika (Żenia)", wynik.podatekDochodowyPracownika],
    ["Zdrowotna pracownika (Żenia)", wynik.skladkaZdrowotnaPracownika],
    ["Pozostałe składki ZUS pracownika (Żenia)", wynik.pozostaleSkladkiZusPracownika],
    ["Rafał · zobowiązania z umowy", wynik.rafal.charges],
    ["Razem podatki i zobowiązania", podatki ? companyTaxLiabilities(podatki) : 0],
    ["Realnie zostaje po wszystkich kosztach i podatkach", podatki?.cashflowPoPodatkach ?? wynik.zysk],
    ["Koszty bez dokumentów", sumMoney(kosztyBezDokumentu.map(k => k.kwotaBrutto))],
    ...(period ? cumulativeStatementRows(period) : []),
  ];

  function exportCsv() {
    const header = [
      "data",
      "typ",
      "nazwa",
      "kategoria",
      "status dokumentu",
      "rozliczany podatkowo",
      "załączniki",
      "brutto",
      "netto",
      "VAT",
      "VAT do odliczenia",
      "koszt podatkowy",
    ];
    const lines = [
      header.map(csvCell).join(";"),
      ...kosztyEksport.map((k) =>
        [
          k.data,
          k.typ,
          k.nazwa,
          k.kategoria,
          k.statusDokumentu,
          k.rozliczanyPodatkowo,
          k.zalaczniki,
          k.kwotaBrutto,
          k.netto,
          k.vat,
          k.vatDoOdliczenia,
          k.kosztPodatkowy,
        ].map(csvCell).join(";")
      ),
      "",
      csvCell("PODSUMOWANIE"),
      ...exportSummary.map(row => row.map(csvCell).join(";")),
    ];
    downloadText(
      `papitrans-${POLSKIE_MIESIACE[miesiac]}-2026-koszty.csv`,
      "\uFEFF" + lines.join("\n"),
      "text/csv;charset=utf-8"
    );
  }

  function exportExcel() {
    const rows = kosztyEksport
      .map(
        (k) =>
          `<tr><td>${htmlEscape(k.data)}</td><td>${htmlEscape(k.typ)}</td><td>${htmlEscape(k.nazwa)}</td><td>${htmlEscape(k.kategoria)}</td><td>${htmlEscape(k.statusDokumentu)}</td><td>${htmlEscape(k.rozliczanyPodatkowo)}</td><td>${k.zalaczniki}</td><td>${k.kwotaBrutto}</td><td>${k.netto}</td><td>${k.vat}</td><td>${k.vatDoOdliczenia}</td><td>${k.kosztPodatkowy}</td></tr>`
      )
      .join("");
    const html = `
      <html><head><meta charset="utf-8" /></head><body>
      <table>
        <tr><th colspan="12">PapiTrans — ${POLSKIE_MIESIACE[miesiac]} 2026 — koszty</th></tr>
        <tr><th>Data</th><th>Typ</th><th>Nazwa</th><th>Kategoria</th><th>Status dokumentu</th><th>Rozliczany podatkowo</th><th>Załączniki</th><th>Brutto</th><th>Netto</th><th>VAT</th><th>VAT do odliczenia</th><th>Koszt podatkowy</th></tr>
        ${rows}
      </table>
      <br />
      <table>
        <tr><th>Pozycja</th><th>Kwota</th></tr>
        ${exportSummary.map(([label, value]) => `<tr><td>${htmlEscape(label)}</td><td>${value}</td></tr>`).join("")}
      </table>
      </body></html>
    `;
    downloadText(
      `papitrans-${POLSKIE_MIESIACE[miesiac]}-2026.xls`,
      html,
      "application/vnd.ms-excel;charset=utf-8"
    );
  }

  function exportPdf() {
    const win = window.open("", "_blank");
    if (!win) return;
    win.opener = null;
    const rows = kosztyEksport
      .map(
        (k) => `<tr><td>${htmlEscape(k.data)}</td><td>${htmlEscape(k.nazwa)}</td><td>${htmlEscape(k.kategoria)}</td><td>${htmlEscape(k.statusDokumentu)}</td><td>${formatZl(k.kwotaBrutto)}</td><td>${formatZl(k.vatDoOdliczenia)}</td><td>${formatZl(k.kosztPodatkowy)}</td></tr>`
      )
      .join("");
    win.document.write(`
      <!doctype html><html><head><meta charset="utf-8" />
      <title>PapiTrans ${POLSKIE_MIESIACE[miesiac]} 2026</title>
      <style>
        body{font-family:Arial,sans-serif;padding:24px;color:#111}
        h1{font-size:22px;margin:0 0 16px}
        h2{font-size:15px;margin:18px 0 8px}
        table{border-collapse:collapse;width:100%;font-size:12px}
        td,th{border:1px solid #ddd;padding:6px;text-align:left}
        th{background:#f3f3f3}
        .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;max-width:620px}
        .box{border:1px solid #ddd;padding:10px;border-radius:8px}
      </style></head><body>
      <h1>PapiTrans — ${POLSKIE_MIESIACE[miesiac]} 2026</h1>
      <div class="grid">
        ${exportSummary.map(([label, value]) => `<div class="box">${htmlEscape(label)}: <b>${formatZl(value)}</b></div>`).join("")}
      </div>
      <h2>Koszty</h2>
      <table><thead><tr><th>Data</th><th>Nazwa</th><th>Kategoria</th><th>Dokument</th><th>Brutto</th><th>VAT odlicz.</th><th>Koszt podatkowy</th></tr></thead><tbody>${rows}</tbody></table>
      <script>window.print()</script>
      </body></html>
    `);
    win.document.close();
  }

  function oznaczWyplate() {
    if (!onUpdate) return;
    const nazwa = POLSKIE_MIESIACE[miesiac];
    if (wyplacone) {
      if (!window.confirm(`Cofnąć oznaczenie wypłaty za ${nazwa} 2026?`)) return;
      onUpdate((prev) => ({ ...prev, wyplata: { status: "niewypłacone" } }));
      logChange({
        workspaceId: token,
        userName,
        action: "wyplata_cofnieta",
      recipientDriverKey: "zenia",
        entity: "payroll",
        entityId: String(miesiac),
        description: `${userName} cofnął oznaczenie wypłaty kierowcy ${nazwa} 2026`,
        url: `/admin?miesiac=${miesiac}&zakladka=podsumowanie`,
      });
      return;
    }
    if (
      !window.confirm(
        `Na pewno oznaczyć wypłatę za ${nazwa} 2026 (${formatZlCaly(wynik.wynagrodzenieDoWyplaty)}) jako wypłaconą?`
      )
    ) return;

    onUpdate((prev) => ({
      ...prev,
      wyplata: {
        status: "wypłacone",
        paidAt: new Date().toISOString(),
        paidBy: userName,
      },
    }));
    logChange({
      workspaceId: token,
      userName,
      action: "wyplata_oznaczona",
      recipientDriverKey: "zenia",
      entity: "payroll",
      entityId: String(miesiac),
      description: `${userName} oznaczył wypłatę kierowcy ${nazwa} 2026 (${formatZlCaly(wynik.wynagrodzenieDoWyplaty)}) jako wypłaconą`,
      url: `/admin?miesiac=${miesiac}&zakladka=podsumowanie`,
    });
  }

  return (
    <div className="space-y-4">
      {/* Karta P&L */}
      {scope !== "payroll" && <>
      <Card>
        <h2 className="text-lg font-bold text-white mb-4">
          {POLSKIE_MIESIACE[miesiac]} 2026 — Rachunek zysków i strat
        </h2>

        {/* PRZYCHÓD */}
        <div className="mb-3">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-brand mb-1">Przychód</p>
          <Row
            icon={<IconTrendingUp size={18} />}
            label="Faktury brutto za miesiąc"
            value={wynik.przychod}
            valueClass="text-green-400"
          />
        </div>

        {/* KOSZTY PRACOWNIKA — BEZ VAT */}
        <div className="mb-3">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-amber-brand">
            Koszty kierowców — bez VAT
          </p>
          <Row
            icon={<IconUsers size={18} />}
            label="Wypłaty kierowców razem"
            value={sumMoney([wynik.wynagrodzenieDoWyplaty, wynik.rafal.payout])}
          />
          <p className="mt-1 text-xs text-dim">Żenia {formatZl(wynik.wynagrodzenieDoWyplaty)} + Rafał {formatZl(wynik.rafal.payout)}</p>
          {wynik.podatekDochodowyPracownika > 0 && <Row icon={<IconUsers size={18} />} label="Żenia · podatek dochodowy" value={wynik.podatekDochodowyPracownika} />}
          {wynik.skladkaZdrowotnaPracownika > 0 && <Row icon={<IconUsers size={18} />} label="Żenia · składka zdrowotna" value={wynik.skladkaZdrowotnaPracownika} />}
          {wynik.pozostaleSkladkiZusPracownika > 0 && <Row icon={<IconUsers size={18} />} label="Żenia · pozostałe składki ZUS" value={wynik.pozostaleSkladkiZusPracownika} />}
          {wynik.rafal.active && <Row icon={<IconUsers size={18} />} label="Rafał · zobowiązania z umowy" value={wynik.rafal.charges} />}
          {wynik.rafal.incomplete && <p className="text-sm text-amber-300">Rafał: niepełne dane dni lub rozliczenia. Wynik firmy jest szacunkowy.</p>}
          {wynik.rafal.estimated && <p className="text-sm text-dim">Umowa Rafała: szacunek od najniższej krajowej, pełny etat i miesiąc.</p>}
          <p className="mt-1 text-[10px] leading-relaxed text-dim/70">
            Naliczone wynagrodzenie Żeni: {formatZl(wynik.wynagrodzeniePracownika)}
            {wynik.potraceniaKierowcy > 0
              ? `, potrącenia: ${formatZl(wynik.potraceniaKierowcy)}.`
              : "."}{" "}
            Podatek, zdrowotna i pozostały ZUS pracownika są kosztami firmy bez VAT.
          </p>
        </div>

        {/* KOSZTY ZAKUPOWE — VAT WG DOKUMENTÓW */}
        <div className="mb-4">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-dim">
            Koszty zakupowe — VAT według dokumentów
          </p>
          <Row icon={<IconGasStation size={18} />} label="Paliwo" value={wynik.paliwo} />
          <Row icon={<IconPackage size={18} />} label="Inne koszty" value={wynik.inne} />
          <Row icon={<IconCar size={18} />} label="Leasing" value={wynik.leasing} />
          <Row icon={<IconMoneybag size={18} />} label="Razem koszty operacyjne" value={wynik.kosztyOperacyjne} />
          <p className="mt-1 text-[10px] leading-relaxed text-dim/70">
            VAT jest liczony wyłącznie z dokumentów i zgodnie z ustawionym prawem do odliczenia.
          </p>
        </div>

        {/* Wynik gotówkowy przed podatkami */}
        <div
          className="flex items-center gap-3 rounded-2xl px-4 py-4"
          style={{ background: zyskDodatni ? "var(--green-bg)" : "var(--red-bg)" }}
        >
          <span className={zyskDodatni ? "text-green-400" : "text-red-400"}>
            <IconMoneybag size={26} />
          </span>
          <span className="text-sm font-bold text-white uppercase tracking-wide flex-1">
            Wynik gotówkowy przed podatkami
          </span>
          <span
            className={cn(
              "tabular-nums text-[28px] font-extrabold leading-none",
              zyskDodatni ? "text-green-300" : "text-red-300"
            )}
          >
            {formatZl(wynik.zysk)}
          </span>
        </div>
      </Card>

      {/* Kasa na koniec miesiąca */}
      {isAdmin && podatki && (
        <Card>
          <div className="flex items-center gap-2 mb-3">
            <IconMoneybag size={18} className="text-amber-brand" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-dim">
              Wynik miesiąca · {POLSKIE_MIESIACE[miesiac]} 2026
            </h3>
          </div>
          <div
            className={cn(
              "rounded-xl border p-3",
              podatki.cashflowPoPodatkach >= 0
                ? "border-green-500/35 bg-green-soft"
                : "border-red-500/35 bg-red-soft"
            )}
          >
            <p className="text-xs font-extrabold uppercase tracking-wide text-white">
              Realnie zostaje po wszystkich kosztach i podatkach
            </p>
            <p className="mt-1 text-[10px] leading-relaxed text-dim">
              Z wystawionych faktur, po wypłatach obu kierowców, kosztach, podatkach i składkach.
              To wynik rozliczenia, nie saldo rachunku.
            </p>
            <p
              className={cn(
                "mt-2 tabular-nums text-[28px] font-extrabold leading-none",
                podatki.cashflowPoPodatkach >= 0 ? "text-green-300" : "text-red-300"
              )}
            >
              {formatZl(podatki.cashflowPoPodatkach)}
            </p>
          </div>
          {period && <dl className="mt-3 border-y border-line py-2">
            <dt className="text-xs text-dim">Wynik narastająco · {period.label}</dt>
            <dd className="font-bold tabular-nums">{formatZl(period.totals.finalCash)}</dd>
          </dl>}
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-dim">Odłożyć na VAT</span>
              <span className="tabular-nums text-red-300">{formatZl(Math.max(0, podatki.vatDoZaplaty))}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-dim">Odłożyć na podatek dochodowy</span>
              <span className="tabular-nums text-red-300">{formatZl(podatki.pitMiesiac)}</span>
            </div>
            {podatki.pitTryb !== "reczna_stawka" && podatki.pitMiesiac > 0 && podatki.dochod <= 0 && (
              <p className="text-xs text-dim">Wyrównanie podatku narastająco za wcześniejsze miesiące, nie podatek od nowej sprzedaży.</p>
            )}
            {podatki.pitMiesiac === 0 && wyjasnieniePodatku && (
              <p className="rounded-lg border border-line bg-surface2 px-2.5 py-2 text-[10px] leading-relaxed text-dim">
                {podatki.pitTryb === "reczna_stawka"
                  ? podatki.dochod > 0
                    ? `0 zł — ręczna stawka ${podatki.pitStawkaMiesiecznaProcent}% od dodatniego dochodu daje po zaokrągleniu 0 zł.`
                    : `0 zł — ręczna stawka ${podatki.pitStawkaMiesiecznaProcent}% jest aktywna, ale nie ma dodatniego dochodu podatkowego.`
                  : wyjasnieniePodatku.powod === "strata"
                  ? `0 zł — nadal pozostaje ${formatZl(wyjasnieniePodatku.pozostalaStrata)} straty podatkowej do rozliczenia.`
                  : wyjasnieniePodatku.powod === "kwota_wolna"
                    ? `0 zł — dochód mieści się w kwocie wolnej; pozostało ${formatZl(wyjasnieniePodatku.pozostalaKwotaWolna)} kwoty wolnej.`
                    : wyjasnieniePodatku.powod === "wczesniejsze_zaliczki"
                      ? "0 zł — wcześniejsze zaliczki pokrywają podatek wyliczony narastająco."
                      : "0 zł — narastająco nie ma dodatniego dochodu do opodatkowania."}
              </p>
            )}
            <div className="flex justify-between">
              <span className="text-dim">Odłożyć na zdrowotną właściciela</span>
              <span className="tabular-nums text-red-300">{formatZl(podatki.zdrowotna)}</span>
            </div>
            {podatki.rafal.active && <div className="flex justify-between gap-3"><span>Rafał · zobowiązania ujęte w kosztach</span><span>{formatZl(podatki.rafal.charges)}</span></div>}
            {podatki.obciazeniaPracownika > 0 && (
              <div className="flex justify-between border-t border-line pt-1">
                <span className="text-dim">Obciążenia pracownika (ujęte w kosztach)</span>
                <span className="tabular-nums text-red-300">{formatZl(podatki.obciazeniaPracownika)}</span>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Eksport dla księgowej */}
      {isAdmin && ustawienia && (
        <Card>
          <div className="flex items-center gap-2 mb-3">
            <IconPaperclip size={18} className="text-amber-brand" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-dim flex-1">
              Eksport dla księgowej
            </h3>
            {kosztyBezDokumentu.length > 0 && (
              <span className="rounded-full bg-red-soft border border-red-500/35 px-2 py-1 text-[10px] font-bold text-red-200">
                {kosztyBezDokumentu.length} bez dok.
              </span>
            )}
          </div>
          <p className="text-xs text-dim mb-3">
            Eksport zawiera koszty, VAT, podatek dochodowy, zdrowotną i koszty bez dokumentów.
          </p>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={exportCsv}
              className="rounded-xl border border-amber-brand/50 px-3 py-2 text-xs font-bold text-amber-brand hover:bg-amber-brand/10"
            >
              CSV
            </button>
            <button
              type="button"
              onClick={exportExcel}
              className="rounded-xl bg-amber-brand px-3 py-2 text-xs font-extrabold text-amber-ink hover:bg-[#e09420]"
            >
              Excel
            </button>
            <button
              type="button"
              onClick={exportPdf}
              className="rounded-xl border border-line px-3 py-2 text-xs font-bold text-dim hover:text-ink hover:bg-surface2"
            >
              PDF
            </button>
          </div>
        </Card>
      )}

      {/* Wypłata kierowcy (tylko admin) */}
      </>}
      {scope !== "company" && isAdmin && (
        <Card>
          <div className="flex items-center gap-2 mb-2">
            <IconUsers size={18} className="text-amber-brand" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-dim">
              {POLSKIE_MIESIACE[miesiac]} 2026 — Wypłata kierowcy
            </h3>
          </div>
          {/* Rozbicie: zarobek + premia − obciążenia = do wypłaty */}
          <div className="rounded-xl bg-surface2 border border-line p-3 mb-3 text-sm tabular-nums">
            <div className="flex justify-between py-0.5">
              <span className="text-dim">Zarobek z kółek + dodatki</span>
              <span className="text-ink">{formatZlCaly(wynik.sumaDniowek)}</span>
            </div>
            {wynik.premia > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-dim">Premia sobotnia</span>
                <span className="text-amber-brand">+ {formatZlCaly(wynik.premia)}</span>
              </div>
            )}
            {obciazeniaSuma > 0 && (
              <div className="flex justify-between py-0.5">
                <span className="text-dim">Obciążenia</span>
                <span className="text-red-300">− {formatZlCaly(obciazeniaSuma)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1.5 mt-1 border-t border-line font-bold">
              <span className="text-white">Do wypłaty</span>
              <span className="text-white text-lg">{formatZlCaly(doWyplaty)}</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className={cn("text-xs flex items-center gap-1.5", wyplacone ? "text-green-300" : "text-dim")}>
              <span className={cn("w-1.5 h-1.5 rounded-full", wyplacone ? "bg-green-400" : "bg-amber-brand")} />
              {wyplacone
                ? `Wypłacone${wyplata.paidAt ? ` — ${new Date(wyplata.paidAt).toLocaleDateString("pl-PL")}` : ""}${wyplata.paidBy ? ` (${wyplata.paidBy})` : ""}`
                : "Niewypłacone"}
            </p>
            <div className="flex items-center gap-2">
              <a
                href={`/api/payroll-pdf/${miesiac}?driver=zenia`}
                className="px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-line text-sm text-dim hover:text-ink hover:border-dim transition-all duration-150"
                title="Pobierz PDF wypłaty"
              >
                📄 PDF
              </a>
              <button
                onClick={oznaczWyplate}
                className={cn(
                  "px-4 py-2 min-h-[40px] rounded-xl text-sm font-bold transition-all duration-150",
                  wyplacone
                    ? "border border-line text-dim hover:text-ink"
                    : "bg-amber-brand text-amber-ink hover:bg-[#e09420]"
                )}
              >
                {wyplacone ? "Cofnij oznaczenie" : "Oznacz jako wypłacone"}
              </button>
            </div>
          </div>
        </Card>
      )}

      {/* Obciążenia kierowcy (admin: edycja) */}
      {scope !== "company" && isAdmin && (
        <ObciazeniaSekcja
          miesiac={miesiac}
          obciazenia={dane.obciazenia ?? []}
          editable={!!onUpdate}
          onUpdate={onUpdate}
          token={token}
          userName={userName}
        />
      )}

      {/* Podatki — szacunek (tylko admin) */}
      {scope !== "payroll" && isAdmin && podatki && (
        <PodatkiCard
          p={podatki}
          taxForm={taxForm}
          taxFreeAmount={taxFreeAmountForModule}
          incomeTaxScope={ustawienia?.incomeTaxScope}
          wynik={wynik}
          monthlyIncomeTaxRatePercent={dane.podatekDochodowyStawkaMiesieczna ?? null}
          onMonthlyIncomeTaxRateChange={onUpdate ? setMonthlyIncomeTaxRate : undefined}
        />
      )}

      {/* Statystyki — pille */}
      {scope !== "company" && <Card>
        <div className="flex flex-wrap gap-2">
          <span className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-surface2 border border-line text-sm">
            <IconCalendar size={16} className="text-dim" />
            <span className="text-dim">Soboty:</span>
            <span className="font-bold text-white tabular-nums">
              {wynik.liczbaSobotPrzepracowanych} / 4
            </span>
          </span>

          {wynik.dodatkiZablokowaneOdLipca && (
            <span className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-red-soft border border-red-500/40 text-sm">
              <IconAlertTriangle size={16} className="text-red-300" />
              <span className="text-red-200">Dodatki:</span>
              <span className="font-bold text-red-200">zablokowane</span>
            </span>
          )}

          <span
            className={cn(
              "flex items-center gap-2 px-3.5 py-2 rounded-full border text-sm",
              wynik.premiaUwzglednioneod4Soboty
                ? "bg-green-soft border-green-500/40"
                : "bg-surface2 border-line"
            )}
          >
            <IconCheck
              size={16}
              className={wynik.premiaUwzglednioneod4Soboty ? "text-green-400" : "text-dim"}
            />
            <span className="text-dim">Premia:</span>
            <span
              className={cn(
                "font-bold tabular-nums",
                wynik.premiaUwzglednioneod4Soboty ? "text-green-300" : "text-dim"
              )}
            >
              {wynik.premiaUwzglednioneod4Soboty ? "+ 200 zł" : "brak"}
            </span>
          </span>
        </div>

        {/* Szczegóły wynagrodzenia */}
        <div className="mt-4 pt-3 border-t border-line">
          <p className="text-xs text-dim uppercase tracking-wider font-bold mb-2">
            Szczegóły wynagrodzenia
          </p>
          <div className="flex justify-between text-sm py-1">
            <span className="text-dim">Suma dniówek</span>
            <span className="tabular-nums text-ink">{formatZlCaly(wynik.sumaDniowek)}</span>
          </div>
          <div className="flex justify-between text-sm py-1">
            <span className="text-dim">Premia (soboty + ciągłość)</span>
            <span className={cn("tabular-nums", wynik.premia > 0 ? "text-amber-brand" : "text-dim")}>
              {wynik.premia > 0 ? `+ ${formatZlCaly(wynik.premia)}` : "0 zł"}
            </span>
          </div>
          {miesiac >= 7 && (
            <div className="flex justify-between text-sm py-1">
              <span className={wynik.dodatkiZablokowaneOdLipca ? "text-red-300" : "text-dim"}>
                Wolne bezpłatne Pon–Pt
              </span>
              <span className={cn("tabular-nums", wynik.dodatkiZablokowaneOdLipca ? "text-red-300" : "text-ink")}>
                {wynik.wolneBezplatneRobocze} / 2
              </span>
            </div>
          )}
          {wynik.dodatkiZablokowaneOdLipca && (
            <p className="mt-2 rounded-lg border border-red-500/35 bg-red-soft px-2.5 py-2 text-xs text-red-200">
              Od lipca 2 dni wolnego bezpłatnego Pon–Pt blokują premię 200 zł i dodatki niedzielne 250 zł.
            </p>
          )}
          <div className="flex justify-between text-sm pt-2 border-t border-line font-bold">
            <span className="text-white">Łącznie wynagrodzenie</span>
            <span className="tabular-nums text-white">{formatZlCaly(wynik.wynagrodzeniePracownika)}</span>
          </div>
          {wynik.potraceniaKierowcy > 0 && (
            <div className="flex justify-between text-sm pt-1 font-bold">
              <span className="text-white">Do wypłaty po potrąceniach</span>
              <span className="tabular-nums text-green-300">{formatZlCaly(wynik.wynagrodzenieDoWyplaty)}</span>
            </div>
          )}
        </div>
      </Card>}
    </div>
  );
}
