import type { KategoriaKosztu, KosztVatInfo, UstawieniaPodatkowe, VatRate } from "./types";
import { parseNum } from "./utils";

export type CostSettings = Pick<UstawieniaPodatkowe, "defaultCostAmountMode" | "defaultCostHasInvoice" | "fuelVatDeductionPercent">;
export const DEFAULT_COST_SETTINGS: CostSettings = {
  defaultCostAmountMode: "brutto", defaultCostHasInvoice: true, fuelVatDeductionPercent: 100,
};

/** Domyślne VAT dla kategorii (sekcja 7 specyfikacji) */
export function domyslnyVatKategorii(
  kategoria: KategoriaKosztu,
  ustawienia: CostSettings = DEFAULT_COST_SETTINGS
): { vatRate: VatRate; vatDeductible: boolean; vatDeductionPercent: number } {
  switch (kategoria) {
    case "paliwo_adblue":
    case "leasing":
    case "naprawy":
    case "przeglad":
      return {
        vatRate: "0.23",
        vatDeductible: true,
        vatDeductionPercent: kategoria === "paliwo_adblue" ? ustawienia.fuelVatDeductionPercent : 100,
      };
    case "ubezpieczenie":
      return { vatRate: "zw", vatDeductible: false, vatDeductionPercent: 0 };
    case "oplaty":
      return { vatRate: "np", vatDeductible: false, vatDeductionPercent: 0 };
    case "art_spozywcze":
      return { vatRate: "0.05", vatDeductible: true, vatDeductionPercent: 100 };
    default:
      return { vatRate: "0.23", vatDeductible: true, vatDeductionPercent: 100 };
  }
}

// ─── ROZBICIE VAT KOSZTU ─────────────────────────────────────────────────────

export interface RozbicieVat {
  netto: number;
  vat: number;
  vatDoOdliczenia: number;
  brutto: number;
  kosztPit: number; // koszt podatkowy do podatku dochodowego
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function vatRateToNumber(rate: VatRate): number {
  if (rate === "zw" || rate === "np") return 0;
  return parseFloat(rate);
}

/**
 * Rozbija kwotę kosztu na netto / VAT / VAT do odliczenia / brutto / koszt podatkowy.
 * Reguły (sekcja 8): zw|np → brutto=netto=kwota; vatDeductible=false → koszt podatkowy = brutto.
 */
export function rozbijKoszt(
  kwota: number,
  amountMode: "netto" | "brutto",
  vatRate: VatRate,
  vatDeductible: boolean,
  vatDeductionPercent: number
): RozbicieVat {
  const amount = parseNum(kwota);
  const stawka = vatRateToNumber(vatRate);

  if (vatRate === "zw" || vatRate === "np" || stawka === 0) {
    return { netto: round2(amount), vat: 0, vatDoOdliczenia: 0, brutto: round2(amount), kosztPit: round2(amount) };
  }

  let netto: number, vat: number, brutto: number;
  if (amountMode === "brutto") {
    brutto = amount;
    netto = round2(brutto / (1 + stawka));
    vat = round2(brutto - netto);
  } else {
    netto = amount;
    vat = round2(netto * stawka);
    brutto = round2(netto + vat);
  }

  const procent = vatDeductible ? vatDeductionPercent : 0;
  const vatDoOdliczenia = round2((vat * procent) / 100);
  const kosztPit = round2(netto + (vat - vatDoOdliczenia));

  return { netto: round2(netto), vat, vatDoOdliczenia, brutto: round2(brutto), kosztPit };
}

/** Rozbicie VAT wpisu kosztowego z domyślnymi z ustawień (tankowanie → paliwo_adblue) */
export function rozbijWpis(
  wpis: KosztVatInfo & { koszt: number },
  ustawienia: CostSettings = DEFAULT_COST_SETTINGS,
  domyslnaKategoria: KategoriaKosztu = "inne"
): RozbicieVat & { kategoria: KategoriaKosztu } {
  const kategoria = wpis.kategoria ?? domyslnaKategoria;
  const rozliczPodatkowo =
    wpis.documentStatus === "brak"
      ? false
      : wpis.hasInvoice ?? ustawienia.defaultCostHasInvoice;
  const defVat = domyslnyVatKategorii(kategoria, ustawienia);
  const amounts = rozbijKoszt(wpis.koszt, wpis.amountMode ?? ustawienia.defaultCostAmountMode,
    wpis.vatRate ?? defVat.vatRate, wpis.vatDeductible ?? defVat.vatDeductible,
    wpis.vatDeductionPercent ?? defVat.vatDeductionPercent);
  // Tax eligibility changes deductions, never the price paid to the supplier.
  return rozliczPodatkowo ? { ...amounts, kategoria }
    : { netto: 0, vat: 0, vatDoOdliczenia: 0, kosztPit: 0, brutto: amounts.brutto, kategoria };
}
