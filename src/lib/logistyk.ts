// Rozliczenie logistyka za miesiąc. Stawki i składniki można zmieniać osobno
// dla każdego miesiąca w panelu administratora.

import {
  WorkspaceData,
  MiesiącId,
  ZlecenieLog,
  LogistykUstawienia,
} from "./types";
import { podatkiMiesiaca } from "./tax";
import { fleetDriverKey } from "./driver-identity";
import { logisticsCars, orderForPeriod, profitShareScope, RAFAL, ZENIA } from "./logistyk-auta";
import { rafalProfitForLogistics } from "./logistyk-rafal";
import { MIESIACE_ZAKRESU, ROK } from "./dates";
import { parseNum } from "./business-logic";
import { calculateLogisticsProfitShare } from "./logistyk-calculation";
import { DOMYSLNE_USTAWIENIA_LOGISTYKA, getLogistykUstawienia } from "./logistyk-settings";
import {
  extractAutomaticLogisticsOrderResult,
  logisticsOrderKey,
  splitManualOrderDuplicates,
} from "./logistyk-orders";

// Logistyk rozliczany dopiero od sierpnia 2026 (wcześniej go nie było).
export const LOGISTYK_START_MONTH = 8;
export const LOGISTYK_PROWIZJA_ZLECENIA = DOMYSLNE_USTAWIENIA_LOGISTYKA.prowizjaZlecenProcent / 100;
export const LOGISTYK_PROWIZJA_ZYSK = DOMYSLNE_USTAWIENIA_LOGISTYKA.prowizjaNaCzystoProcent / 100;
export const LOGISTYK_BONUS_ZA_AUTO = DOMYSLNE_USTAWIENIA_LOGISTYKA.bonusZaAuto;
// Tablica auta „Żeni" — jej zlecenia dokleja się automatycznie z faktur.
const AUTO_ZENI = ZENIA.plate;

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LogistykAutoRozliczenie {
  plate: string;
  kierowca: string;
  liczbaZlecen: number;
  zleceniaNetto: number;
  prowizja12: number; // prowizja z netto tego auta według ustawionej stawki
  bonus: number; // ustawiony bonus za auto
  prowizja5: number; // historycznie przy Żeni; od grudnia tylko auto Rafała
  lacznie: number; // łącznie za to auto
  automatyczne: boolean; // true dla Żeni (z faktur) = kierowca
}

export interface RozliczenieLogistyka {
  miesiac: MiesiącId;
  ustawienia: LogistykUstawienia;
  perAuto: LogistykAutoRozliczenie[];
  zleceniaReczne: ZlecenieLog[];
  zleceniaReczneDoRozliczenia: ZlecenieLog[];
  zleceniaAutomatyczne: ZlecenieLog[];
  wykluczoneDodatkiAutomatyczne: ZlecenieLog[];
  pominieteDuplikatyReczne: ZlecenieLog[];
  powtorzoneZlecenia: { numer: string; kierowca: string; miesiacPierwszy: MiesiącId }[];
  zleceniaNettoRazem: number;
  zleceniaZeniNetto: number;
  prowizja12: number;
  naCzysto: number; // końcowa gotówka po wszystkich kosztach i podatkach
  zleceniaZeniOdjeteOdPodstawy: number;
  zleceniaRafalaOdjeteOdPodstawy?: number;
  rafalProfit?: ReturnType<typeof rafalProfitForLogistics>; // Admin only: never send costs/payroll to the logistics role.
  podstawa5: number;
  premiaSzacunkowa: boolean;
  prowizja5: number;
  autaBonus: number; // 600
  razem: number;
}

export type LogisticsProfit = Pick<RozliczenieLogistyka, "naCzysto" | "zleceniaZeniOdjeteOdPodstawy" | "zleceniaRafalaOdjeteOdPodstawy" | "podstawa5" | "prowizja5" | "premiaSzacunkowa">;
type PublicMonth = Pick<RozliczenieLogistyka, "miesiac" | "ustawienia" | "zleceniaReczneDoRozliczenia" |
  "zleceniaAutomatyczne" | "wykluczoneDodatkiAutomatyczne" | "powtorzoneZlecenia" | "zleceniaNettoRazem" | "prowizja12" | "autaBonus" | "razem"> & {
  perAuto: (Omit<LogistykAutoRozliczenie, "prowizja5"> & { prowizja5?: number })[];
  prognoza: boolean;
  nalezneNarastajaco: number;
};
export type PublicLogisticsMonth = PublicMonth | (PublicMonth & LogisticsProfit);

export function logisticsCurrentMonth(now = new Date()): MiesiącId {
  const parts = new Intl.DateTimeFormat("en", { year: "numeric", month: "numeric", timeZone: "Europe/Warsaw" }).formatToParts(now);
  const year = Number(parts.find(p => p.type === "year")?.value);
  const month = Number(parts.find(p => p.type === "month")?.value);
  return MIESIACE_ZAKRESU.find(m => year === ROK && m >= month) ?? (year < ROK ? 6 : 12);
}

export function logisticsStatement(data: WorkspaceData, biezacy = logisticsCurrentMonth()) {
  let razemOkres = 0;
  let prognozaRoczna = 0;
  const miesiace: PublicLogisticsMonth[] = [];
  const prior = new Map<string, MiesiącId>();
  for (const month of MIESIACE_ZAKRESU) {
    if (month < LOGISTYK_START_MONTH) continue;
    const r = settleLogisticsMonth(data, month, monthOrders(data, month, prior));
    if (!r.razem && !r.zleceniaNettoRazem && !r.zleceniaReczne.length && !r.powtorzoneZlecenia.length) continue;
    const prognoza = month > biezacy;
    if (!prognoza) razemOkres = r2(razemOkres + r.razem);
    prognozaRoczna = r2(prognozaRoczna + r.razem);
    const showProfit = r.ustawienia.liczProwizjeNaCzysto && r.ustawienia.prowizjaNaCzystoProcent > 0;
    // Allowlist for the logistics role; never serialize the internal settlement.
    miesiace.push({
      miesiac: month, ustawienia: r.ustawienia, prognoza, nalezneNarastajaco: razemOkres,
      zleceniaReczneDoRozliczenia: r.zleceniaReczneDoRozliczenia, zleceniaAutomatyczne: r.zleceniaAutomatyczne,
      wykluczoneDodatkiAutomatyczne: r.wykluczoneDodatkiAutomatyczne, zleceniaNettoRazem: r.zleceniaNettoRazem,
      prowizja12: r.prowizja12, autaBonus: r.autaBonus, razem: r.razem,
      powtorzoneZlecenia: r.powtorzoneZlecenia,
      perAuto: r.perAuto.map(({ prowizja5, ...auto }) => showProfit ? { ...auto, prowizja5 } : auto),
      ...(showProfit ? { naCzysto: r.naCzysto, podstawa5: r.podstawa5, prowizja5: r.prowizja5, premiaSzacunkowa: r.premiaSzacunkowa,
        zleceniaZeniOdjeteOdPodstawy: r.zleceniaZeniOdjeteOdPodstawy,
        ...(r.zleceniaRafalaOdjeteOdPodstawy !== undefined ? { zleceniaRafalaOdjeteOdPodstawy: r.zleceniaRafalaOdjeteOdPodstawy } : {}) } : {}),
    });
  }
  return { miesiace, biezacy, razemOkres, prognozaRoczna };
}

function monthOrders(data: WorkspaceData, miesiac: MiesiącId, prior: Map<string, MiesiącId>) {
  const dane = data.miesiace?.[miesiac];
  const ustawienia = getLogistykUstawienia(dane?.logistykUstawienia);
  if (profitShareScope(miesiac) === "none") ustawienia.liczProwizjeNaCzysto = false;
  const reczne = (dane?.zleceniaLog ?? []).filter((z) => parseNum(z.wartoscNetto) > 0).map(z => orderForPeriod(z, miesiac));
  const fakturyDamiana = ustawienia.liczFakturyDamiana ? (dane?.fakturyZlecenLog ?? []) : [];
  const automaticResult = extractAutomaticLogisticsOrderResult(
    dane?.faktury ?? [],
    fakturyDamiana, miesiac
  );
  const manual = splitManualOrderDuplicates(reczne, automaticResult.included);
  const powtorzoneZlecenia: RozliczenieLogistyka["powtorzoneZlecenia"] = [];
  const notPreviouslyCommissioned = (order: ZlecenieLog) => {
    const key = logisticsOrderKey(order);
    if (!key) return true;
    const previous = prior.get(key);
    if (previous !== undefined) {
      powtorzoneZlecenia.push({ numer: order.sourceOrderNumber!, kierowca: order.kierowca, miesiacPierwszy: previous });
      return false;
    }
    if (ustawienia.liczProwizjeZlecen && ustawienia.prowizjaZlecenProcent > 0) prior.set(key, miesiac);
    return true;
  };
  return { ustawienia, reczne, automatyczne: automaticResult.included.filter(notPreviouslyCommissioned),
    reczneDoRozliczenia: manual.included.filter(notPreviouslyCommissioned), pominieteDuplikatyReczne: manual.duplicates,
    wykluczoneDodatkiAutomatyczne: automaticResult.excluded, powtorzoneZlecenia };
}

export function obliczLogistyka(data: WorkspaceData, miesiac: MiesiącId): RozliczenieLogistyka {
  const prior = new Map<string, MiesiącId>();
  for (const m of MIESIACE_ZAKRESU) {
    if (m >= miesiac) break;
    if (m >= LOGISTYK_START_MONTH && data.miesiace[m]) monthOrders(data, m, prior);
  }
  return settleLogisticsMonth(data, miesiac, monthOrders(data, miesiac, prior));
}

function settleLogisticsMonth(data: WorkspaceData, miesiac: MiesiącId, orders: ReturnType<typeof monthOrders>): RozliczenieLogistyka {
  const dane = data.miesiace?.[miesiac];
  const { ustawienia, reczne, automatyczne, reczneDoRozliczenia, pominieteDuplikatyReczne, wykluczoneDodatkiAutomatyczne, powtorzoneZlecenia } = orders;

  // Zlecenia Żeni z faktur (automatycznie) — suma netto + liczba z importu PDF.
  let zeniNetto = 0;
  let zeniLiczba = 0;
  for (const f of dane?.faktury ?? []) {
    const pi = f.pdfImport;
    if (!pi) continue;
    const zeniZPozycji = automatyczne.filter(
      (order) => order.sourceInvoiceId === f.id && order.plate === AUTO_ZENI
    );
    const names = pi.filters?.driverNames?.length ? pi.filters.driverNames : [pi.filters?.driverName ?? ""];
    const legacyZenia = !pi.sourceRows?.length && pi.pozycjeUwzglednione === undefined &&
      parseNum(pi.ileZlecen) > 0 && parseNum(pi.zleceniaNetto) > 0 && parseNum(pi.zleceniaNetto) <= pi.netto &&
      names.length === 1 && fleetDriverKey(names[0]) === "YEVHENII PITIANIN";
    zeniNetto += legacyZenia ? parseNum(pi.zleceniaNetto)
      : zeniZPozycji.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0);
    zeniLiczba += legacyZenia ? parseNum(pi.ileZlecen) : zeniZPozycji.length;
  }
  zeniNetto = r2(zeniNetto);

  const automatycznePozaZenia = automatyczne.filter((order) => order.plate !== AUTO_ZENI);
  const zleceniaNettoRazem = r2(
    reczneDoRozliczenia.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0)
    + automatycznePozaZenia.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0)
    + zeniNetto
  );

  const tax = podatkiMiesiaca(data, miesiac);
  const prowizjaZlecenRate = ustawienia.liczProwizjeZlecen
    ? ustawienia.prowizjaZlecenProcent / 100
    : 0;
  const scope = profitShareScope(miesiac);
  const rafalOnly = scope === "rafal";
  const rafalProfit = rafalOnly ? rafalProfitForLogistics(data, miesiac, tax,
    prowizjaZlecenRate > 0 ? [...automatyczne, ...reczneDoRozliczenia] : []) : undefined;
  const naCzysto = rafalProfit?.afterTax ?? tax.cashflowPoPodatkach;
  const zleceniaZeniOdjeteOdPodstawy = scope === "legacy" && prowizjaZlecenRate > 0 ? zeniNetto : 0;
  const prowizjaNaCzystoRate = ustawienia.liczProwizjeNaCzysto
    ? ustawienia.prowizjaNaCzystoProcent / 100
    : 0;
  const { base: podstawa5, commission: prowizja5 } = calculateLogisticsProfitShare(
    scope === "none" ? 0 : naCzysto,
    rafalProfit?.ordersNet ?? zleceniaZeniOdjeteOdPodstawy,
    prowizjaNaCzystoRate
  );

  const bonusZaAuto = ustawienia.liczBonusZaAuta ? ustawienia.bonusZaAuto : 0;

  const perAuto: LogistykAutoRozliczenie[] = logisticsCars(miesiac).map((auto) => {
    const bonus = auto.plate ? bonusZaAuto : 0;
    const belongs = (order: ZlecenieLog) => order.plate === auto.plate && (!!auto.plate || order.kierowca === auto.kierowca);
    const reczneAuta = reczneDoRozliczenia.filter(belongs);
    const automatyczneAuta = automatyczne.filter(belongs);
    let netto = r2(
      reczneAuta.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0)
      + automatyczneAuta.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0)
    );
    let liczba = reczneAuta.length + automatyczneAuta.length;
    const jestAutoZeni = auto.plate === AUTO_ZENI;
    if (jestAutoZeni) {
      netto = r2(reczneAuta.reduce((sum, order) => sum + parseNum(order.wartoscNetto), 0) + zeniNetto);
      liczba = reczneAuta.length + zeniLiczba;
    }
    const prowizja12Auto = r2(netto * prowizjaZlecenRate);
    const prowizja5Auto = (rafalOnly ? auto.plate === RAFAL.plate : jestAutoZeni) ? prowizja5 : 0;
    return {
      plate: auto.plate,
      kierowca: auto.kierowca,
      liczbaZlecen: liczba,
      zleceniaNetto: netto,
      prowizja12: prowizja12Auto,
      bonus,
      prowizja5: prowizja5Auto,
      lacznie: r2(prowizja12Auto + bonus + prowizja5Auto),
      automatyczne: jestAutoZeni || automatyczneAuta.length > 0,
    };
  });

  const prowizja12 = r2(zleceniaNettoRazem * prowizjaZlecenRate);
  const autaBonus = r2(perAuto.reduce((s, a) => s + a.bonus, 0));

  return {
    miesiac,
    ustawienia,
    perAuto,
    zleceniaReczne: reczne,
    zleceniaReczneDoRozliczenia: reczneDoRozliczenia,
    zleceniaAutomatyczne: automatyczne,
    wykluczoneDodatkiAutomatyczne,
    pominieteDuplikatyReczne,
    powtorzoneZlecenia,
    zleceniaNettoRazem,
    zleceniaZeniNetto: zeniNetto,
    prowizja12,
    naCzysto,
    zleceniaZeniOdjeteOdPodstawy,
    ...(rafalProfit ? { rafalProfit, zleceniaRafalaOdjeteOdPodstawy: rafalProfit.ordersNet } : {}),
    podstawa5,
    premiaSzacunkowa: prowizjaNaCzystoRate > 0 && tax.rafal.incomplete,
    prowizja5,
    autaBonus,
    razem: r2(prowizja12 + prowizja5 + autaBonus),
  };
}
