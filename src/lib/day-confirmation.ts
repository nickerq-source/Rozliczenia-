import type { DaneMiesiaca, DzienKierowcy, ZgloszenieDnia } from "./types";

export function dayVersion(day: DzienKierowcy | undefined, amount: number) {
  return JSON.stringify([day?.dayType ?? "pracujacy", Number(day?.kolka) || 0, Number(day?.szkolenie) || 0,
    Number(day?.zlecenia) || 0, Number(day?.stawkaZlecenia) || 100, amount]);
}

export function currentDayReport(report: ZgloszenieDnia, day: DzienKierowcy | undefined, amount: number) {
  // Legacy open requests can still be reviewed; an unversioned approval is not proof.
  if (!report.dayVersion) return report.status === "zgloszony" && report.kolkaSystem === (Number(day?.kolka) || 0);
  return report.dayVersion === dayVersion(day, amount);
}

export function invalidateEditedDays(before: DaneMiesiaca, after: DaneMiesiaca): DaneMiesiaca {
  if (!after.zgloszenia?.length || before.dni === after.dni) return after;
  return { ...after, zgloszenia: after.zgloszenia.filter(z => z.status === "zgloszony" ||
    dayVersion(before.dni[z.dzien], 0) === dayVersion(after.dni[z.dzien], 0)) };
}
