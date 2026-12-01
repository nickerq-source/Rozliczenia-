// Logika biznesowa: obliczenia wynagrodzeń, dochodów i zysków

import {
  DaneMiesiaca,
  DzienKierowcy,
  DniowkaInfo,
  WynikMiesiaca,
  FakturaWeek,
  UstawieniaPodatkowe,
  WpisInnegoKosztu,
  WpisTankowania,
} from "./types";
import {
  getDniMiesiaca,
  getDayOfWeek,
  isNiedziela,
  isSobota,
  poprzedniDzien,
  getWeeksOfMonth,
} from "./dates";
import { czyWolny, maKolka, maZlecenia } from "./day-type";
import {
  obliczObciazeniaPracownika,
  obliczWyplatePoPotraceniach,
} from "./employee-costs";
import { sumInvoiceGross } from "./invoice-amounts";
import { calculateOperatingResult } from "./operating-result";
import { rafalMonthCost } from "./fleet";

import { parseNum } from "./utils";
export { parseNum } from "./utils";
import { rozbijWpis } from "./purchase-amounts";
import { sumMoney } from "./invoice-settlement";

type PayrollMonths = Partial<Record<number, Pick<DaneMiesiaca, "dni">>>;

/** Formatuje kwotę po polsku: 1 234,00 zł */
export function formatZl(kwota: number): string {
  return kwota.toLocaleString("pl-PL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " zł";
}

/** Formatuje kwotę bez groszy jeśli całkowita */
export function formatZlCaly(kwota: number): string {
  if (kwota % 1 === 0) {
    return kwota.toLocaleString("pl-PL") + " zł";
  }
  return formatZl(kwota);
}

export function formatDayOrders(count: number, rate: number, total: number, unit = "zlec."): string {
  return count > 0 ? `${count} ${unit} × ${formatZlCaly(rate)}` : total > 0 ? `${unit}: ${formatZlCaly(total)}` : "";
}

// ─── DNIÓWKA ──────────────────────────────────────────────────────────────────

/** Stawka za dzień urlopu (płatny, nie przerywa ciągłości). */
export const STAWKA_URLOPU = 250;
export const STAWKA_KOLKA_ZENI = 100;

/**
 * Oblicza dniówkę dla jednego dnia.
 * @param iso      - data "YYYY-MM-DD"
 * @param dzien    - dane dnia kierowcy
 * @param dniMap   - mapa wszystkich dni miesiąca (potrzebna do sprawdzenia poprzedniej soboty)
 * @param miesiac  - numer miesiąca (szkolenie tylko w czerwcu = 6)
 */
export function obliczDniowke(
  iso: string,
  dzien: DzienKierowcy,
  dniMap: Record<string, DzienKierowcy>,
  miesiac: number
): DniowkaInfo {
  // Urlop = dzień płatny 250 zł (nie przerywa ciągłości pracy)
  if (dzien.dayType === "urlop") {
    return { kwotaKolek: 0, kwotaZlecen: 0, szkolenie: 0, dodatekNiedzielny: 0, urlop: STAWKA_URLOPU, dniowka: STAWKA_URLOPU };
  }

  // Wolne bezpłatne / L4 → zero dniówki
  if (czyWolny(dzien.dayType)) {
    return { kwotaKolek: 0, kwotaZlecen: 0, szkolenie: 0, dodatekNiedzielny: 0, urlop: 0, dniowka: 0 };
  }

  // Kółka (trasy) tylko dla P / P+Z
  const kolka = maKolka(dzien.dayType) ? parseNum(dzien.kolka) : 0;
  const kwotaKolek = kolka * STAWKA_KOLKA_ZENI;

  // Zlecenia (liczba × stawka 50/100/własna) tylko dla P+Z / Z
  const liczbaZlecen = maZlecenia(dzien.dayType) ? parseNum(dzien.zlecenia) : 0;
  const stawkaZlecenia = parseNum(dzien.stawkaZlecenia) || 100;
  const kwotaZlecen = liczbaZlecen * stawkaZlecenia;

  // Szkolenie: tylko czerwiec, dni z trasami, ręcznie wpisane (0 domyślnie)
  const szkolenie = miesiac === 6 && maKolka(dzien.dayType) ? parseNum(dzien.szkolenie) : 0;

  // Dodatek niedzielny: +250 zł gdy niedziela kółka ≥ 1 ORAZ poprzednia sobota kółka ≥ 1.
  // Od lipca blokuje go 2+ dni wolnego bezpłatnego Pon–Pt w miesiącu.
  let dodatekNiedzielny = 0;
  if (!czyDodatkiZablokowaneOdLipca(miesiac, dniMap) && isNiedziela(iso) && kolka >= 1) {
    const sobIso = poprzedniDzien(iso);
    const sobDzien = dniMap[sobIso];
    if (sobDzien && maKolka(sobDzien.dayType) && parseNum(sobDzien.kolka) >= 1) {
      dodatekNiedzielny = 250;
    }
  }

  const dniowka = kwotaKolek + kwotaZlecen + szkolenie + dodatekNiedzielny;
  return { kwotaKolek, kwotaZlecen, szkolenie, dodatekNiedzielny, urlop: 0, dniowka };
}

// ─── WYNAGRODZENIE KIEROWCY ───────────────────────────────────────────────────

/**
 * Oblicza pełne wynagrodzenie kierowcy za miesiąc.
 * Premia 200 zł: gdy w miesiącu ≥ 4 przepracowane soboty (kółka > 0).
 * Od lipca 2026 premię i dodatki niedzielne blokują 2+ dni wolnego
 * bezpłatnego od poniedziałku do piątku. Urlop i L4 nie przerywają ciągłości.
 */
export function obliczWynagrodzenie(
  miesiac: number,
  dni: Record<string, DzienKierowcy>,
  months?: PayrollMonths
): {
  sumaDniowek: number;
  premia: number;
  wynagrodzenie: number;
  liczbaSobot: number;
  wolneBezplatneRobocze: number;
  dodatkiZablokowaneOdLipca: boolean;
  dniowki: Record<string, DniowkaInfo>;
} {
  const allDays = getDniMiesiaca(miesiac);
  const wolneBezplatneRobocze = liczWolneBezplatneRobocze(miesiac, dni);
  const dodatkiZablokowaneOdLipca = czyDodatkiZablokowaneOdLipca(miesiac, dni);
  let sumaDniowek = 0;
  let liczbaSobot = 0;
  const dniowki: Record<string, DniowkaInfo> = {};

  const before = poprzedniDzien(allDays[0]);
  const previous = months?.[miesiac - 1]?.dni?.[before];
  const dayContext = previous ? { ...dni, [before]: previous } : dni;
  for (const iso of allDays) {
    const dzien = dni[iso] ?? { data: iso, kolka: 0, szkolenie: 0 };
    const info = obliczDniowke(iso, dzien, dayContext, miesiac);
    dniowki[iso] = info;
    sumaDniowek += info.dniowka;

    // Premia sobotnia liczy się od przepracowanych tras (kółek) w sobotę
    if (maKolka(dzien.dayType) && isSobota(iso) && parseNum(dzien.kolka) > 0) {
      liczbaSobot++;
    }
  }

  const premia = liczbaSobot >= 4 && !dodatkiZablokowaneOdLipca ? 200 : 0;
  const wynagrodzenie = sumaDniowek + premia;

  return {
    sumaDniowek,
    premia,
    wynagrodzenie,
    liczbaSobot,
    wolneBezplatneRobocze,
    dodatkiZablokowaneOdLipca,
    dniowki,
  };
}

/** Liczy dni wolne bezpłatne od poniedziałku do piątku. Soboty nie wchodzą do limitu. */
export function liczWolneBezplatneRobocze(
  miesiac: number,
  dni: Record<string, DzienKierowcy>
): number {
  return getDniMiesiaca(miesiac).filter((iso) => {
    const dow = getDayOfWeek(iso);
    return dow >= 1 && dow <= 5 && dni[iso]?.dayType === "wolne";
  }).length;
}

/** Od lipca: 2+ dni wolnego bezpłatnego Pon–Pt blokują premię 200 i niedzielne +250. */
export function czyDodatkiZablokowaneOdLipca(
  miesiac: number,
  dni: Record<string, DzienKierowcy>
): boolean {
  return miesiac >= 7 && liczWolneBezplatneRobocze(miesiac, dni) >= 2;
}

// ─── PRZYCHÓD ─────────────────────────────────────────────────────────────────

/** Suma faktur brutto = gotówkowy przychód miesiąca. */
export function obliczPrzychod(
  faktury: FakturaWeek[],
  ustawienia?: UstawieniaPodatkowe
): number {
  return sumInvoiceGross(faktury, ustawienia);
}

// ─── KOSZTY ───────────────────────────────────────────────────────────────────

export function obliczKosztPaliwa(tankowanie: DaneMiesiaca["tankowanie"], u?: UstawieniaPodatkowe): number {
  return sumMoney(tankowanie.filter(czyTankowanieWliczane).map(t => rozbijWpis(t, u, "paliwo_adblue").brutto));
}

export function czyTankowanieWliczane(tankowanie: Pick<WpisTankowania, "status" | "includeInReports">): boolean {
  return (tankowanie.status ?? "approved") === "approved" && (tankowanie.includeInReports ?? true);
}

export function czyKosztLeasingu(koszt: Pick<WpisInnegoKosztu, "kategoria">): boolean {
  return koszt.kategoria === "leasing";
}

export function obliczInneKoszty(inne: DaneMiesiaca["inneKoszty"], u?: UstawieniaPodatkowe): number {
  return sumMoney(inne.filter(t => !czyKosztLeasingu(t)).map(t => rozbijWpis(t, u).brutto));
}

export function obliczKosztLeasingu(daneM: Pick<DaneMiesiaca, "inneKoszty" | "leasing">, u?: UstawieniaPodatkowe): number {
  return sumMoney(pozycjeLeasingu(daneM, u).map(w => w.brutto));
}

export function pozycjeLeasingu(daneM: Pick<DaneMiesiaca, "inneKoszty" | "leasing">, u?: UstawieniaPodatkowe) {
  const miesieczna = obliczLeasingLegacy(daneM);
  return [
    ...(miesieczna ? [{ id: "kwota-miesieczna", nazwa: "Kwota z pola miesięcznego", brutto: miesieczna }] : []),
    ...(daneM.inneKoszty ?? []).filter(czyKosztLeasingu).map(w => ({
      id: `wpis-${w.id}`, nazwa: w.nazwa?.trim() || "Leasing bez opisu", brutto: rozbijWpis(w, u).brutto,
    })),
  ];
}

export function obliczLeasingLegacy(daneM: Pick<DaneMiesiaca, "inneKoszty" | "leasing">): number {
  // Only a replacement for Zenia's legacy lease suppresses that legacy amount.
  const replaced = (daneM.inneKoszty ?? []).some(k => czyKosztLeasingu(k) && !k.companyExpense && k.driverId !== "rafal" && parseNum(k.koszt) > 0);
  return replaced ? 0 : parseNum(daneM.leasing);
}

// ─── OBCIĄŻENIA KIEROWCY ───────────────────────────────────────────────────────

/** Suma obciążeń (potrąceń) kierowcy w miesiącu */
export function sumaObciazen(obciazenia?: DaneMiesiaca["obciazenia"]): number {
  return (obciazenia ?? []).reduce((sum, o) => sum + parseNum(o.kwota), 0);
}

// ─── TYPY DNI ──────────────────────────────────────────────────────────────────

/** Liczniki dni: pracujące (przepracowane, kółka>0), wolne, urlop, chorobowe */
export function liczDniWgTypu(dni: Record<string, DzienKierowcy>): {
  pracujace: number; wolne: number; urlop: number; chorobowe: number;
} {
  let pracujace = 0, wolne = 0, urlop = 0, chorobowe = 0;
  for (const d of Object.values(dni)) {
    const typ = d.dayType ?? "pracujacy";
    if (typ === "wolne") wolne++;
    else if (typ === "urlop") urlop++;
    else if (typ === "chorobowe") chorobowe++;
    // Pracujące = przepracowane trasy lub zlecenia
    else if (parseNum(d.kolka) > 0 || (maZlecenia(typ) && parseNum(d.zlecenia) > 0)) pracujace++;
  }
  return { pracujace, wolne, urlop, chorobowe };
}

// ─── WYNIK MIESIĄCA ───────────────────────────────────────────────────────────

export function obliczWynikMiesiaca(
  miesiac: number,
  daneM: DaneMiesiaca,
  ustawienia?: UstawieniaPodatkowe,
  months?: PayrollMonths
): WynikMiesiaca {
  const przychod = obliczPrzychod(daneM.faktury, ustawienia);
  const rafal = rafalMonthCost(miesiac, daneM);
  const {
    wynagrodzenie,
    premia,
    sumaDniowek,
    liczbaSobot,
    wolneBezplatneRobocze,
    dodatkiZablokowaneOdLipca,
  } = obliczWynagrodzenie(
    miesiac,
    daneM.dni, months
  );
  const paliwo = obliczKosztPaliwa(daneM.tankowanie, ustawienia);
  const inne = obliczInneKoszty(daneM.inneKoszty, ustawienia);
  const maJawnyLeasing = (daneM.inneKoszty ?? []).some(
    (koszt) => czyKosztLeasingu(koszt) && parseNum(koszt.koszt) > 0
  );
  const miesiacAktywny =
    przychod > 0
    || wynagrodzenie > 0
    || paliwo > 0
    || inne > 0
    || maJawnyLeasing;
  // Pole `leasing` jest legacy i ma domyślne 2300 zł również w pustych,
  // przyszłych miesiącach. Nie traktujemy tej wartości jako poniesionego
  // kosztu na podstawie samej stałej umowy Rafała.
  // Signed, documented lease entries also count in a month containing only a refund.
  const leasing = obliczKosztLeasingu({ inneKoszty: daneM.inneKoszty, leasing: miesiacAktywny ? daneM.leasing : 0 }, ustawienia);

  // Stałe obciążenia pracownika są realnym miesięcznym kosztem firmy na
  // wierzchu wypłaty liczonej z kółek. Naliczamy je tylko w miesiącu z wypłatą.
  const {
    podatekDochodowyPracownika,
    skladkaZdrowotnaPracownika,
    pozostaleSkladkiZusPracownika,
    obciazeniaPracownika,
  } = obliczObciazeniaPracownika(ustawienia, wynagrodzenie > 0);
  const zusPracodawcy = pozostaleSkladkiZusPracownika;
  const {
    potraceniaKierowcy,
    wynagrodzenieDoWyplaty,
  } = obliczWyplatePoPotraceniach(
    wynagrodzenie,
    sumaObciazen(daneM.obciazenia)
  );

  const wynikOperacyjny = calculateOperatingResult({
    revenueGross: przychod,
    driverPayout: wynagrodzenieDoWyplaty + rafal.payout,
    employeeCharges: obciazeniaPracownika + rafal.charges,
    fuel: paliwo,
    otherCosts: inne,
    leasing,
  });

  return {
    przychod,
    rafal,
    wynagrodzeniePracownika: wynagrodzenie,
    potraceniaKierowcy,
    wynagrodzenieDoWyplaty,
    zusPracodawcy,
    podatekDochodowyPracownika,
    skladkaZdrowotnaPracownika,
    pozostaleSkladkiZusPracownika,
    obciazeniaPracownika,
    paliwo,
    inne,
    leasing,
    kosztyOperacyjne: wynikOperacyjny.operatingCosts,
    zysk: wynikOperacyjny.cashBeforeTaxes,
    liczbaSobotPrzepracowanych: liczbaSobot,
    premiaUwzglednioneod4Soboty: liczbaSobot >= 4 && !dodatkiZablokowaneOdLipca,
    wolneBezplatneRobocze,
    dodatkiZablokowaneOdLipca,
    sumaDniowek,
    premia,
  };
}

// ─── DOMYŚLNE DANE ────────────────────────────────────────────────────────────

/** Generuje puste dane miesiąca z etykietami faktur i leasingiem 2300 */
export function domyslneDaneMiesiaca(miesiac: number): DaneMiesiaca {
  const weeks = getWeeksOfMonth(miesiac);
  const faktury: FakturaWeek[] = weeks.map((w, i) => ({
    id: `w${miesiac}-${i}`,
    label: `Faktura ${i + 1}`,
    kwota: 0,
    weekIndex: i,
  }));

  return {
    faktury,
    dni: {},
    tankowanie: [],
    inneKoszty: [],
    leasing: 2300,
  };
}
