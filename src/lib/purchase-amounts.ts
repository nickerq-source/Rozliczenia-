import type { DocumentStatus, KategoriaKosztu, KosztVatInfo, UstawieniaPodatkowe, VatRate, WpisTankowania } from "./types";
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

function signedRound(value: number): number {
  const magnitude = Math.round(Math.abs(value));
  return magnitude ? Math.sign(value) * magnitude : 0;
}

function purchaseFromCents(net: number, vat: number, gross: number, percent: number): RozbicieVat {
  const deductible = signedRound(vat * Math.round(percent * 100) / 10_000);
  return { netto: net / 100, vat: vat / 100, brutto: gross / 100,
    vatDoOdliczenia: deductible / 100, kosztPit: (gross - deductible) / 100 };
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
  const amount = signedRound(parseNum(kwota) * 100);
  const rate = Math.round(vatRateToNumber(vatRate) * 10_000);
  const net = amountMode === "netto" ? amount : signedRound(amount * 10_000 / (10_000 + rate));
  const gross = amountMode === "brutto" ? amount : net + signedRound(net * rate / 10_000);
  return purchaseFromCents(net, gross - net, gross, vatDeductible ? vatDeductionPercent : 0);
}

export function purchaseDocumentInfo(wpis: KosztVatInfo, settings: Pick<CostSettings, "defaultCostHasInvoice">) {
  const included = wpis.documentStatus !== "brak" && (wpis.hasInvoice ?? settings.defaultCostHasInvoice);
  const status: DocumentStatus = wpis.documentStatus ?? (included ? "faktura" : "brak");
  return { included, status };
}

type PurchaseEntry = KosztVatInfo & { koszt: number } & Pick<WpisTankowania, "netAmount" | "vatAmount">;

/** Rozbicie VAT wpisu kosztowego z domyślnymi z ustawień (tankowanie → paliwo_adblue) */
export function rozbijWpis(
  wpis: PurchaseEntry,
  ustawienia: CostSettings = DEFAULT_COST_SETTINGS,
  domyslnaKategoria: KategoriaKosztu = "inne"
): RozbicieVat & { kategoria: KategoriaKosztu } {
  const kategoria = wpis.kategoria ?? domyslnaKategoria;
  const { included } = purchaseDocumentInfo(wpis, ustawienia);
  const defVat = domyslnyVatKategorii(kategoria, ustawienia);
  const mode = wpis.amountMode ?? ustawienia.defaultCostAmountMode;
  const rate = wpis.vatRate ?? defVat.vatRate;
  const deductible = wpis.vatDeductible ?? defVat.vatDeductible;
  const percent = wpis.vatDeductionPercent ?? defVat.vatDeductionPercent;
  let amounts = rozbijKoszt(wpis.koszt, mode, rate, deductible, percent);
  // Receipt totals can differ from VAT calculated on the gross total due to line-level rounding.
  // A later explicit rate edit or an unreconciled receipt uses the selected rate instead.
  if (included && mode === "brutto" && wpis.vatZrodlo !== "manual"
    && typeof wpis.netAmount === "number" && Number.isFinite(wpis.netAmount)
    && typeof wpis.vatAmount === "number" && Number.isFinite(wpis.vatAmount)) {
    const net = signedRound(wpis.netAmount * 100), vat = signedRound(wpis.vatAmount * 100);
    const gross = signedRound(amounts.brutto * 100);
    if (net + vat === gross && net * vat >= 0 && (vat === 0 || vatRateToNumber(rate) > 0))
      amounts = purchaseFromCents(net, vat, gross, deductible ? percent : 0);
  }
  // Tax eligibility changes deductions, never the price paid to the supplier.
  return included ? { ...amounts, kategoria }
    : { netto: 0, vat: 0, vatDoOdliczenia: 0, kosztPit: 0, brutto: amounts.brutto, kategoria };
}
