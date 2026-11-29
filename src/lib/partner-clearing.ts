import { MIESIACE_ZAKRESU } from "./dates";
import { openClearings, podsumujSaldo, zbierzPozycjeMiesiaca } from "./rozliczenie-5050";
import { getUstawienia } from "./tax";
import type { MiesiącId, WorkspaceData } from "./types";

/** One confirmed net settlement, allocated to the specified expense months. */
export function recordPartnerClearing(data: WorkspaceData, expected: ReadonlyMap<MiesiącId, number>,
  batchId: string, confirmedAt: string, confirmedBy: string): WorkspaceData {
  if (!expected.size || !batchId || !confirmedBy || !Number.isFinite(Date.parse(confirmedAt))) throw new Error("Brak danych potwierdzenia.");
  if (Object.values(data.miesiace).some(m => m?.partnerClearings?.some(e => e.batchId === batchId))) throw new Error("To wyrównanie jest już zapisane.");
  const settings = getUstawienia(data);
  const months = { ...data.miesiace };
  for (const [month, signedCents] of expected) {
    const current = months[month];
    if (!MIESIACE_ZAKRESU.includes(month) || !current || current.zamkniety?.locked) throw new Error("Miesiąc niedostępny lub zamknięty.");
    const net = podsumujSaldo(zbierzPozycjeMiesiaca(current, settings, month), openClearings(current)).net;
    if (!Number.isSafeInteger(signedCents) || !signedCents || signedCents !== Math.round(net * 100)) throw new Error("Saldo miesiąca zmieniło się. Nie zapisano wyrównania.");
    months[month] = { ...current, partnerClearings: [...openClearings(current), { batchId, month, signedCents, confirmedBy, confirmedAt }] };
  }
  return { ...data, miesiace: months };
}
