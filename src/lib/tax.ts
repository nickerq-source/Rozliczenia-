// Moduł podatkowy: rozbicie VAT kosztów, VAT należny ze sprzedaży,
// Podatek dochodowy (skala / liniowy, narastająco YTD) i składka zdrowotna.
// UWAGA: wyniki są szacunkiem pomocniczym — ostateczne rozliczenie potwierdza księgowa.

import {
  DaneMiesiaca,
  FakturaWeek,
  KategoriaKosztu,
  KosztVatInfo,
  MiesiącId,
  UstawieniaPodatkowe,
  WorkspaceData,
  WpisInnegoKosztu,
  WpisTankowania,
} from "./types";
import { czyTankowanieWliczane, obliczLeasingLegacy, hasOperatingActivity, obliczWynagrodzenie, parseNum } from "./business-logic";
import { MIESIACE_ZAKRESU } from "./dates";
import {
  obliczObciazeniaPracownika,
  obliczWyplatePoPotraceniach,
} from "./employee-costs";
import { calculateScaleTaxYtd, STANDARD_DIVISION_SCALE } from "./income-tax-calculation";
import { calculateFinalCash } from "./final-cash-calculation";
import {
  calculateInvoiceAmounts,
  InvoiceAmounts,
} from "./invoice-amounts";
import { calculateVatSettlement } from "./vat-settlement";
import { calculateOperatingResult } from "./operating-result";
import { rafalMonthCost } from "./fleet";
import { resolveMonthlyIncomeTax } from "./monthly-income-tax";
import { incomeTaxForBands } from "./income-tax-money.js";

// ─── USTAWIENIA DOMYŚLNE ─────────────────────────────────────────────────────

import { DEFAULT_COST_SETTINGS, rozbijWpis } from "./purchase-amounts";
export { rozbijWpis, rozbijKoszt, domyslnyVatKategorii, vatRateToNumber, type RozbicieVat } from "./purchase-amounts";

export const DOMYSLNE_USTAWIENIA: UstawieniaPodatkowe = {
  ...DEFAULT_COST_SETTINGS,
  defaultCostVatRate: "0.23",
  defaultCostVatDeductible: true,
  defaultCostVatDeductionPercent: 100,
  invoiceAmountMode: "netto",
  defaultSalesVatRate: 0.23,
  taxForm: "skala",
  // PapiTrans jest częścią tej samej działalności, dlatego nie może ponownie
  // korzystać z kwoty wolnej wykorzystanej przez pozostałą część firmy.
  incomeTaxScope: "company_division",
  taxFreeAmount: 30000,
  ...STANDARD_DIVISION_SCALE,
  taxReducingAmount: 3600,
  linearTaxRate: 0.19,
  healthRateSkala: 0.09,
  healthRateLiniowy: 0.049,
  healthMinMonthly: 432.54,
  healthMinEnabled: true,
  pracownikOficjalnyEnabled: false,
  pracownikBruttoMies: 1255,
  pracownikZusPracodawcyMies: 0,
  pracownikPodatekDochodowyMies: 107,
  pracownikSkladkaZdrowotnaMies: 120.30,
  pracownikPozostaleSkladkiZusMies: 165,
};

/** Ustawienia z danych workspace + domyślne dla brakujących pól */
export function getUstawienia(data: WorkspaceData, month?: MiesiącId): UstawieniaPodatkowe {
  const lock = month === undefined ? undefined : data.miesiace[month]?.zamkniety;
  if (lock?.locked && lock.rozliczenie?.version === 1) return lock.rozliczenie.settings;
  const zapisane = data.ustawienia ?? {};
  const ustawienia = { ...DOMYSLNE_USTAWIENIA, ...zapisane };
  // Starsze workspace miały tylko jedno pole ZUS. Jeżeli zawierało realną
  // kwotę, przenieś ją do nowej rubryki; stare 0 nie blokuje nowej stawki 165 zł.
  if (
    zapisane.pracownikPozostaleSkladkiZusMies === undefined
    && parseNum(zapisane.pracownikZusPracodawcyMies) > 0
  ) {
    ustawienia.pracownikPozostaleSkladkiZusMies = parseNum(zapisane.pracownikZusPracodawcyMies);
  }
  if (ustawienia.healthMinEnabled && ustawienia.healthMinMonthly <= 0) {
    ustawienia.healthMinMonthly = DOMYSLNE_USTAWIENIA.healthMinMonthly;
  }
  return ustawienia;
}

// ─── KATEGORIE ───────────────────────────────────────────────────────────────

export const KATEGORIE: { id: KategoriaKosztu; label: string }[] = [
  { id: "leasing", label: "leasing" },
  { id: "serwis", label: "serwis" },
  { id: "czesci", label: "części" },
  { id: "naprawy", label: "naprawy" },
  { id: "przeglad", label: "przegląd" },
  { id: "paliwo_adblue", label: "paliwo/AdBlue" },
  { id: "parking", label: "parking" },
  { id: "myjnia", label: "myjnia" },
  { id: "oplaty", label: "opłaty" },
  { id: "ksiegowosc", label: "księgowość" },
  { id: "ubezpieczenie", label: "ubezpieczenie" },
  { id: "telefon_aplikacje", label: "telefon/aplikacje" },
  { id: "internet", label: "internet" },
  { id: "wyposazenie", label: "wyposażenie" },
  { id: "art_spozywcze", label: "art. spożywcze" },
  { id: "inne", label: "inne" },
];

export function kategoriaLabel(id: KategoriaKosztu | undefined): string {
  return KATEGORIE.find((k) => k.id === (id ?? "inne"))?.label ?? "inne";
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ─── VAT NALEŻNY ZE SPRZEDAŻY ────────────────────────────────────────────────

export type VatFaktury = InvoiceAmounts;

/** VAT faktury sprzedażowej. Import PDF ma netto+brutto wprost; ręczna kwota wg trybu. */
export function vatFaktury(f: FakturaWeek, ustawienia: UstawieniaPodatkowe): VatFaktury {
  return calculateInvoiceAmounts(f, ustawienia);
}

// ─── PODATEK DOCHODOWY ───────────────────────────────────────────────────────

/**
 * Podatek narastająco (YTD) wg skali.
 * Dla modułu będącego częścią tej samej firmy liczymy rezerwę podatkową
 * stawką krańcową całej firmy, bez ponownej kwoty wolnej i kwoty zmniejszającej.
 */
export function pitSkalaYtd(incomeYtd: number, u: UstawieniaPodatkowe): number {
  return calculateScaleTaxYtd(incomeYtd, u);
}

/** Podatek narastająco (YTD) liniowy: 19%, bez kwoty wolnej i progów */
export function pitLiniowyYtd(incomeYtd: number, u: UstawieniaPodatkowe): number {
  return incomeTaxForBands(Math.round(incomeYtd * 100), u.linearTaxRate);
}

export function pitYtd(incomeYtd: number, u: UstawieniaPodatkowe): number {
  return u.taxForm === "liniowy" ? pitLiniowyYtd(incomeYtd, u) : pitSkalaYtd(incomeYtd, u);
}

/** Kwota wolna faktycznie stosowana w tym module i w jego objaśnieniach. */
export function efektywnaKwotaWolna(u: UstawieniaPodatkowe): number {
  return u.taxForm === "skala" && u.incomeTaxScope === "standalone"
    ? Math.max(0, u.taxFreeAmount)
    : 0;
}

// ─── ZDROWOTNA ───────────────────────────────────────────────────────────────

/** Składka zdrowotna miesiąca: dochód × stawka (9% skala / 4,9% liniowy), min. składka opcjonalnie */
export function zdrowotnaMiesiaca(dochodMiesiaca: number, u: UstawieniaPodatkowe): number {
  const stawka = u.taxForm === "liniowy" ? u.healthRateLiniowy : u.healthRateSkala;
  let skladka = dochodMiesiaca > 0 ? round2(dochodMiesiaca * stawka) : 0;
  if (u.healthMinEnabled) skladka = Math.max(skladka, u.healthMinMonthly);
  return round2(skladka);
}

// ─── PODSUMOWANIE PODATKOWE MIESIĄCA ─────────────────────────────────────────

export interface PodatkiMiesiaca {
  rafal: ReturnType<typeof rafalMonthCost>;
  miesiac: MiesiącId;
  aktywny: boolean;
  // VAT
  sprzedazNetto: number;
  vatNalezny: number;
  kosztyNetto: number;
  vatNaliczony: number; // do odliczenia
  vatSaldoMiesiaca: number; // należny − naliczony przed przeniesieniem
  vatNadwyzkaZPoprzednich: number;
  vatDoZaplaty: number; // po przeniesieniu; ujemny = nadwyżka
  vatNadwyzkaDoPrzeniesienia: number;
  // Podatek dochodowy
  przychodNetto: number;
  kosztyPodatkowe: number;
  wynagrodzeniePodatkowe: number; // wynagrodzenie i obciążenia pracownika wliczone do kosztów podatkowych
  zusPracodawcy: number; // alias zgodności: pozostałe składki ZUS pracownika
  podatekDochodowyPracownika: number;
  skladkaZdrowotnaPracownika: number;
  pozostaleSkladkiZusPracownika: number;
  obciazeniaPracownika: number;
  dochod: number; // może być ujemny (strata)
  dochodYtdPrzed: number;
  dochodYtd: number;
  pitYtd: number;
  pitZaplaconyPrzed: number;
  pitMiesiac: number;
  pitTryb: "automatyczny" | "reczna_stawka";
  pitStawkaMiesiecznaProcent: number | null;
  // Zdrowotna
  zdrowotna: number;
  // Zysk
  zyskPrzedPodatkami: number;
  zyskPoPodatkach: number;
  cashflowPoPodatkach: number;
}

/** Sumy VAT i kosztów podatkowych jednego miesiąca (bez YTD) */
function podstawyMiesiaca(m: MiesiącId, dane: DaneMiesiaca, u: UstawieniaPodatkowe, months: WorkspaceData["miesiace"]) {
  const rafal = rafalMonthCost(m, dane);
  // Sprzedaż
  let sprzedazNetto = 0, vatNalezny = 0, przychodBrutto = 0;
  for (const f of dane.faktury ?? []) {
    const v = vatFaktury(f, u);
    sprzedazNetto += v.netto;
    vatNalezny += v.vat;
    przychodBrutto += v.brutto;
  }

  // Koszty z VAT (tankowanie = kategoria paliwo_adblue)
  let kosztyNetto = 0, vatNaliczony = 0, kosztyPitFaktury = 0, kosztyBrutto = 0;
  const wpisy: (KosztVatInfo & { koszt: number })[] = [
    ...((dane.tankowanie ?? []) as WpisTankowania[])
      .filter(czyTankowanieWliczane)
      .map((t) => ({ ...t, kategoria: t.kategoria ?? ("paliwo_adblue" as KategoriaKosztu) })),
    ...((dane.inneKoszty ?? []) as WpisInnegoKosztu[]),
  ];
  for (const w of wpisy) {
    const r = rozbijWpis(w, u);
    kosztyNetto += r.netto;
    vatNaliczony += r.vatDoOdliczenia;
    kosztyPitFaktury += r.kosztPit;
    kosztyBrutto += r.brutto;
  }

  // Koszty bez VAT: wynagrodzenie kierowcy + stary leasing liczbowy.
  // Nowe raty leasingowe są normalnymi wpisami kosztów, więc są już w `wpisy`.
  const { wynagrodzenie } = obliczWynagrodzenie(m, dane.dni ?? {}, months);

  // Miesiąc nieaktywny (brak sprzedaży, kosztów i pracy) nie wnosi nic do
  // podatków — w szczególności domyślny leasing pustych miesięcy nie jest
  // poniesionym kosztem i nie może zawyżać straty YTD.
  const aktywnyPozaUmowaRafala = hasOperatingActivity(przychodBrutto, round2(kosztyBrutto), wynagrodzenie);
  const aktywny = aktywnyPozaUmowaRafala || rafal.total > 0;
  // Reversals can change tax without starting payroll, minimum health or legacy leasing.
  const maKorekte = [sprzedazNetto, vatNalezny, kosztyPitFaktury, vatNaliczony, przychodBrutto, kosztyBrutto]
    .some(value => round2(value) !== 0);
  if (!aktywny && !maKorekte) {
    return {
      aktywny: false,
      rafal,
      sprzedazNetto: 0, vatNalezny: 0, kosztyNetto: 0, vatNaliczony: 0,
      kosztyPodatkowe: 0, dochod: 0, zyskPrzedPodatkami: 0,
      wynagrodzeniePodatkowe: 0, zusPracodawcy: 0,
      podatekDochodowyPracownika: 0, skladkaZdrowotnaPracownika: 0,
      pozostaleSkladkiZusPracownika: 0, obciazeniaPracownika: 0,
    };
  }

  // Wynagrodzenie pracownika:
  //  • do PODATKU dochodowego liczymy tylko oficjalny brutto z umowy + ZUS
  //    pracodawcy (gdy włączone) — bo tylko ta część jest udokumentowana.
  //  • do realnego P&L bierzemy całą realną wypłatę (kierowca dostaje ją w ręce)
  //    oraz trzy stałe zobowiązania odprowadzane za pracownika.
  // Nadwyżka (realna − oficjalna) jest realnym kosztem, ale NIE pomniejsza podatku.
  const maWyplate = wynagrodzenie > 0;
  const oficjalne = u.pracownikOficjalnyEnabled && maWyplate;
  const {
    podatekDochodowyPracownika,
    skladkaZdrowotnaPracownika,
    pozostaleSkladkiZusPracownika,
    obciazeniaPracownika,
  } = obliczObciazeniaPracownika(u, maWyplate);
  const zusPracodawcy = pozostaleSkladkiZusPracownika;
  const { wynagrodzenieDoWyplaty } = obliczWyplatePoPotraceniach(
    wynagrodzenie,
    (dane.obciazenia ?? []).reduce(
      (sum, obciazenie) => sum + parseNum(obciazenie.kwota),
      0
    )
  );
  const wynagrodzeniePodatkowe = oficjalne
    ? round2(parseNum(u.pracownikBruttoMies) + obciazeniaPracownika)
    : round2(wynagrodzenie + obciazeniaPracownika);

  const leasingLegacy = aktywnyPozaUmowaRafala ? obliczLeasingLegacy(dane) : 0;
  const kosztyPodatkowe = round2(kosztyPitFaktury + wynagrodzeniePodatkowe + leasingLegacy + rafal.taxCost);
  const dochod = round2(sprzedazNetto - kosztyPodatkowe);
  const wynikOperacyjny = calculateOperatingResult({
    revenueGross: przychodBrutto,
    driverPayout: wynagrodzenieDoWyplaty + rafal.payout,
    employeeCharges: obciazeniaPracownika + rafal.charges,
    fuel: 0,
    otherCosts: kosztyBrutto,
    leasing: leasingLegacy,
  });
  const zyskPrzedPodatkami = wynikOperacyjny.cashBeforeTaxes;

  return {
    aktywny,
    rafal,
    sprzedazNetto: round2(sprzedazNetto),
    vatNalezny: round2(vatNalezny),
    kosztyNetto: round2(kosztyNetto),
    vatNaliczony: round2(vatNaliczony),
    kosztyPodatkowe,
    dochod,
    zyskPrzedPodatkami,
    wynagrodzeniePodatkowe,
    zusPracodawcy,
    podatekDochodowyPracownika,
    skladkaZdrowotnaPracownika,
    pozostaleSkladkiZusPracownika,
    obciazeniaPracownika,
  };
}

/** Evaluate one month from an unchanged opening balance (also used for driver attribution). */
export function settleMonthTaxes(
  p: Pick<ReturnType<typeof podstawyMiesiaca>, "dochod" | "aktywny" | "vatNalezny" | "vatNaliczony">,
  opening: Pick<PodatkiMiesiaca, "dochodYtdPrzed" | "pitZaplaconyPrzed" | "vatNadwyzkaZPoprzednich">,
  manualRatePercent: number | null | undefined, settings: UstawieniaPodatkowe
) {
  const dochodYtd = round2(opening.dochodYtdPrzed + p.dochod);
  const resolvedIncomeTax = resolveMonthlyIncomeTax({ taxableIncome: p.dochod, manualRatePercent,
    automaticCumulativeTax: pitYtd(Math.max(0, dochodYtd), settings), previouslyCalculatedTax: opening.pitZaplaconyPrzed });
  const zdrowotna = p.aktywny ? zdrowotnaMiesiaca(p.dochod, settings) : 0;
  const vatSettlement = calculateVatSettlement({ outputVat: p.vatNalezny, deductibleInputVat: p.vatNaliczony, previousCarry: opening.vatNadwyzkaZPoprzednich });
  return { dochodYtd, resolvedIncomeTax, zdrowotna, vatSettlement };
}

/**
 * Liczy podatek dochodowy wszystkich miesięcy narastająco (YTD).
 * pitMiesiac = max(0, pitYtd − pit zapłacony za poprzednie miesiące).
 */
export function podatkiRoku(data: WorkspaceData, checkInputsFor?: MiesiącId): PodatkiMiesiaca[] {
  const wyniki: PodatkiMiesiaca[] = [];
  let dochodYtd = 0;
  let pitZaplaconyYtd = 0;
  let vatNadwyzkaDoPrzeniesienia = 0;

  for (const m of MIESIACE_ZAKRESU) {
    const dane = (data.miesiace?.[m as MiesiącId] ?? { faktury: [], dni: {}, tankowanie: [], inneKoszty: [], leasing: 0 }) as DaneMiesiaca;
    const frozen = dane.zamkniety?.locked && dane.zamkniety.rozliczenie?.tax;
    if (frozen && checkInputsFor !== m) {
      wyniki.push(frozen);
      dochodYtd = frozen.dochodYtd;
      pitZaplaconyYtd = round2(frozen.pitZaplaconyPrzed + frozen.pitMiesiac);
      vatNadwyzkaDoPrzeniesienia = frozen.vatNadwyzkaDoPrzeniesienia;
      continue;
    }
    const u = getUstawienia(data, m);
    const p = podstawyMiesiaca(m as MiesiącId, dane, u, data.miesiace);

    const dochodYtdPrzed = dochodYtd;
    const pitZaplaconyPrzed = pitZaplaconyYtd;
    const settled = settleMonthTaxes(p, { dochodYtdPrzed, pitZaplaconyPrzed, vatNadwyzkaZPoprzednich: vatNadwyzkaDoPrzeniesienia }, dane.podatekDochodowyStawkaMiesieczna, u);
    const { resolvedIncomeTax, zdrowotna, vatSettlement } = settled;
    dochodYtd = settled.dochodYtd;
    const pitMiesiac = resolvedIncomeTax.currentMonthTax;
    const pitNarastajaco = resolvedIncomeTax.cumulativeTax;
    pitZaplaconyYtd = round2(pitZaplaconyYtd + pitMiesiac);

    const vatSaldoMiesiaca = vatSettlement.currentBalance;
    const vatNadwyzkaZPoprzednich = vatSettlement.previousCarry;
    const vatDoZaplaty = vatSettlement.payableOrCarry;
    vatNadwyzkaDoPrzeniesienia = vatSettlement.nextCarry;
    const finalCash = calculateFinalCash({
      profitBeforeTaxes: p.zyskPrzedPodatkami,
      incomeTax: pitMiesiac,
      ownerHealthContribution: zdrowotna,
      vatDue: vatDoZaplaty,
    });

    wyniki.push({
      miesiac: m as MiesiącId,
      rafal: p.rafal,
      // A cumulative adjustment is a financial event even without new operations.
      // It must not trigger payroll, leasing or an extra health contribution.
      aktywny: p.aktywny || pitMiesiac > 0 || p.dochod !== 0 || vatSaldoMiesiaca !== 0 || p.zyskPrzedPodatkami !== 0,
      sprzedazNetto: p.sprzedazNetto,
      vatNalezny: p.vatNalezny,
      kosztyNetto: p.kosztyNetto,
      vatNaliczony: p.vatNaliczony,
      vatSaldoMiesiaca,
      vatNadwyzkaZPoprzednich,
      vatDoZaplaty,
      vatNadwyzkaDoPrzeniesienia,
      przychodNetto: p.sprzedazNetto,
      kosztyPodatkowe: p.kosztyPodatkowe,
      wynagrodzeniePodatkowe: p.wynagrodzeniePodatkowe,
      zusPracodawcy: p.zusPracodawcy,
      podatekDochodowyPracownika: p.podatekDochodowyPracownika,
      skladkaZdrowotnaPracownika: p.skladkaZdrowotnaPracownika,
      pozostaleSkladkiZusPracownika: p.pozostaleSkladkiZusPracownika,
      obciazeniaPracownika: p.obciazeniaPracownika,
      dochod: p.dochod,
      dochodYtdPrzed,
      dochodYtd,
      pitYtd: pitNarastajaco,
      pitZaplaconyPrzed,
      pitMiesiac,
      pitTryb: resolvedIncomeTax.mode,
      pitStawkaMiesiecznaProcent: resolvedIncomeTax.ratePercent,
      zdrowotna,
      zyskPrzedPodatkami: p.zyskPrzedPodatkami,
      zyskPoPodatkach: finalCash.afterIncomeTaxAndHealth,
      cashflowPoPodatkach: finalCash.afterAllTaxes,
    });
  }
  return wyniki;
}

export function podatkiMiesiaca(data: WorkspaceData, m: MiesiącId): PodatkiMiesiaca {
  return podatkiRoku(data).find((x) => x.miesiac === m)!;
}

// ─── KOSZTY WG KATEGORII (raport) ────────────────────────────────────────────

export interface KategoriaSuma {
  kategoria: KategoriaKosztu;
  label: string;
  suma: number; // brutto
  liczba: number;
}

export function kosztyWgKategorii(data: WorkspaceData, doMiesiaca: MiesiącId = 12): {
  kategorie: KategoriaSuma[];
  zrodla: { rule: number; ai: number; manual: number };
} {
  const mapa = new Map<KategoriaKosztu, KategoriaSuma>();
  const zrodla = { rule: 0, ai: 0, manual: 0 };

  for (const m of MIESIACE_ZAKRESU) {
    if (m > doMiesiaca) break;
    const u = getUstawienia(data, m);
    const dane = data.miesiace?.[m as MiesiącId];
    if (!dane) continue;
    const wpisy: (KosztVatInfo & { koszt: number })[] = [
      ...((dane.tankowanie ?? []) as WpisTankowania[])
        .filter(czyTankowanieWliczane)
        .map((t) => ({ ...t, kategoria: t.kategoria ?? ("paliwo_adblue" as KategoriaKosztu) })),
      ...((dane.inneKoszty ?? []) as WpisInnegoKosztu[]),
    ];
    for (const w of wpisy) {
      if (parseNum(w.koszt) === 0) continue;
      const r = rozbijWpis(w, u);
      const cur = mapa.get(r.kategoria) ?? {
        kategoria: r.kategoria,
        label: kategoriaLabel(r.kategoria),
        suma: 0,
        liczba: 0,
      };
      cur.suma = round2(cur.suma + r.brutto);
      cur.liczba += 1;
      mapa.set(r.kategoria, cur);
      zrodla[w.kategoriaZrodlo ?? "manual"] += 1;
    }
  }

  return {
    kategorie: [...mapa.values()].sort((a, b) => b.suma - a.suma),
    zrodla,
  };
}
