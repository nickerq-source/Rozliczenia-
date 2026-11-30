import type { DriverId } from "./admin-navigation";
import type { DaneMiesiaca, MiesiącId, WorkspaceData, ZgloszenieDnia, DayType } from "./types";
import { obliczWynagrodzenie, parseNum, sumaObciazen, liczDniWgTypu } from "./business-logic";
import { obliczWyplatePoPotraceniach } from "./employee-costs";
import { POLSKIE_MIESIACE, getDniMiesiaca, nazwaSkrotDnia, isSobota, isNiedziela, nrDnia } from "./dates";
import { fleetDayNet, rafalMonthCost } from "./fleet";

function visibleReports(reports: ZgloszenieDnia[] | undefined, profileId: string, days: { data: string; dayVersion: string }[]) {
  return (reports ?? []).filter(r => r.profileId === profileId && days.some(d => d.data === r.dzien && (d.dayVersion === r.dayVersion || r.status === "przyjety" || r.status === "odrzucony")))
    .map(({ id, dzien, status, kolkaSystem, kolkaProponowane, uwaga, utworzono, rozwiazano }) =>
      ({ id, dzien, status, kolkaSystem, kolkaProponowane, uwaga, utworzono, rozwiazano }));
}

export function rafalPayrollMonth(m: MiesiącId, month: Pick<DaneMiesiaca, "rafal" | "zamkniety">, profileId: string) {
  const calc = rafalMonthCost(m, month);
  const dni = (month.rafal?.days ?? []).map(day => {
    const iso = day.date;
    const dayType: DayType = day.status === "postojowe" ? "wolne" : day.status === "praca" ? "pracujacy" : day.status;
    const amount = fleetDayNet(day, calc.estimatedLeaveByDate);
    const parts = day.status === "praca_zlecenia" ? day.orderBreakdown : undefined;
    return { data: iso, dayVersion: JSON.stringify([day.status, day.courses, day.ordersNet, day.leaveNet, amount, ...(parts ? [parts.count, parts.rate] : [])]),
      nrDnia: nrDnia(iso), skrotDnia: nazwaSkrotDnia(iso), sobota: isSobota(iso), niedziela: isNiedziela(iso),
      dayType, leaveEstimated: day.status === "urlop" && day.leaveNet == null && amount !== null,
      postojowe: day.status === "postojowe", incomplete: amount === null, kolka: day.courses, szkolenie: 0,
      zlecenia: parts?.count ?? 0, stawkaZlecenia: parts?.rate ?? 0, kwotaZlecen: day.status === "praca_zlecenia" ? day.ordersNet ?? 0 : 0, dniowka: amount ?? 0, dodatekNiedzielny: 0 };
  });
  return { miesiac: m, nazwa: POLSKIE_MIESIACE[m], wynagrodzenie: calc.payout, doWyplaty: calc.payout,
    sumaDniowek: calc.calculated, leaveTotal: calc.leaveTotal, payrollNet: calc.payrollNet, additionalPayout: calc.additionalPayout,
    incomplete: calc.incomplete, estimated: calc.estimated, zamkniety: !!month.zamkniety?.locked,
    dni, zgloszenia: visibleReports(month.rafal?.zgloszenia, profileId, dni) };
}

export function driverPayrollMonth(driver: DriverId, profileId: string, m: MiesiącId, wsData: WorkspaceData) {
  if (driver === "rafal") return rafalPayrollMonth(m, wsData.miesiace?.[m] ?? {}, profileId);
  if (driver !== "zenia") throw new Error("Nieprawidłowy kierowca.");
  const dane = (wsData.miesiace?.[m as MiesiącId] ?? {
    dni: {},
  }) as DaneMiesiaca;
  const dni = dane.dni ?? {};
  const {
    wynagrodzenie,
    liczbaSobot,
    premia,
    wolneBezplatneRobocze,
    dodatkiZablokowaneOdLipca,
    dniowki,
  } = obliczWynagrodzenie(m, dni, wsData.miesiace);

  const dniPracy = Object.values(dni).filter((d) => parseNum(d.kolka) > 0).length;
  const kolka = Object.values(dni).reduce((s, d) => s + parseNum(d.kolka), 0);

  // Rozbicie: dni płatne (dniówka > 0) ORAZ dni oznaczone (wolne/urlop/L4)
  const rozbicie = getDniMiesiaca(m)
    .filter((iso) => {
      const typ = dni[iso]?.dayType ?? "pracujacy";
      return (dniowki[iso]?.dniowka ?? 0) > 0 || typ !== "pracujacy";
    })
    .map((iso) => ({
      data: iso,
      dayVersion: JSON.stringify([dni[iso]?.dayType ?? "pracujacy", parseNum(dni[iso]?.kolka), parseNum(dni[iso]?.szkolenie), parseNum(dni[iso]?.zlecenia), parseNum(dni[iso]?.stawkaZlecenia) || 100, dniowki[iso]?.dniowka ?? 0]),
      nrDnia: nrDnia(iso),
      skrotDnia: nazwaSkrotDnia(iso),
      sobota: isSobota(iso),
      niedziela: isNiedziela(iso),
      dayType: dni[iso]?.dayType ?? "pracujacy",
      kolka: parseNum(dni[iso]?.kolka),
      szkolenie: parseNum(dni[iso]?.szkolenie),
      zlecenia: parseNum(dni[iso]?.zlecenia),
      stawkaZlecenia: parseNum(dni[iso]?.stawkaZlecenia) || 100,
      kwotaZlecen: dniowki[iso]?.kwotaZlecen ?? 0,
      dniowka: dniowki[iso]?.dniowka ?? 0,
      dodatekNiedzielny: dniowki[iso]?.dodatekNiedzielny ?? 0,
    }));

  const liczbyDni = liczDniWgTypu(dni);

  const obciazenia = (dane.obciazenia ?? []).map((o) => ({
    id: o.id,
    data: o.data,
    nazwa: o.nazwa,
    kwota: parseNum(o.kwota),
    notatka: o.notatka,
  }));
  const obciazeniaSuma = sumaObciazen(dane.obciazenia);
  const { wynagrodzenieDoWyplaty } = obliczWyplatePoPotraceniach(
    wynagrodzenie,
    obciazeniaSuma
  );

  return {
    miesiac: m,
    nazwa: POLSKIE_MIESIACE[m],
    wynagrodzenie,
    sumaDniowek: Object.values(dniowki).reduce((s, d) => s + (d?.dniowka ?? 0), 0),
    premia,
    obciazeniaSuma,
    doWyplaty: wynagrodzenieDoWyplaty,
    dniPracy,
    kolka,
    liczbaSobot,
    wolneBezplatneRobocze,
    dodatkiZablokowaneOdLipca,
    liczbyDni,
    wyplata: { status: dane.wyplata?.status ?? "niewypłacone", paidAt: dane.wyplata?.paidAt },
    zamkniety: !!dane.zamkniety?.locked,
    dni: rozbicie,
    obciazenia,
    zgloszenia: visibleReports(dane.zgloszenia, profileId, rozbicie),
  };
}
