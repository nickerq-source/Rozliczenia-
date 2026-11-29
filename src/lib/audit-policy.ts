import { notificationDestination } from "../../public/notification-destination";
import { czyWidoczneDlaKierowcy } from "./driver-visibility";
import type { DriverId } from "./admin-navigation";

// Only reports produced by the existing admin UI. Server mutation, cron and
// driver route events are not accepted through the generic endpoint.
const actions = new Map(Object.entries({
  cost: ["koszt_dodany", "koszt_usuniety", "koszt_skan", "koszt_dokument_status", "koszt_zalacznik_dodany",
    "koszt_platnik_zmieniony", "koszt_5050_zmieniony", "kategoria_auto", "kategoria_zmieniona",
    "kategoria_ai_potwierdzona", "koszt_podatkowy_zmieniony", "vat_zmieniony",
    "tankowanie_archiwum", "tankowanie_zatwierdzone", "tankowanie_odrzucone"],
  invoice: ["faktura_zapisana", "faktura_kwota_premiowana", "faktura_premiowana_opis", "faktura_status",
    "faktura_przelana_na_alior", "faktura_cofnieto_przelew_na_alior"],
  deduction: ["obciazenie_dodane", "obciazenie_usuniete"],
  payroll_day: ["wyplata_zmieniona", "zgloszenie_przyjete", "zgloszenie_odrzucone"],
  driver_day: ["typ_dnia"], payroll: ["wyplata_cofnieta", "wyplata_oznaczona"],
  month: ["miesiac_zamkniety", "miesiac_odblokowany", "podatki_oplacone", "podatki_oplacone_cofniete",
    "podatek_dochodowy_stawka_miesieczna", "ustawienia_logistyka_zmienione"],
  note: ["notatka", "notatka_kierowca"], vehicle: ["pojazd_przypisany"], settings: ["ustawienia_zmienione"],
  zlecenie: ["zlecenie_dodane", "zlecenie_usuniete", "zlecenie_pdf_przywrocone"],
  logistics_invoice: ["faktura_zlecen_damiana_dodana", "faktura_zlecen_damiana_usunieta"],
  notification: ["test_push"], faktura: ["faktura"], koszt: ["koszt"], notatka: ["notatka"],
}));

interface AuditReport {
  action: string;
  entity: string;
  entityId?: string;
  description: string;
  url: string;
  recipientDriverKey?: DriverId;
  recipientProfileId?: string;
}

export function parseAuditReport(input: unknown): AuditReport | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { action, entity, entityId, description, url: rawUrl, recipientDriverKey, recipientProfileId } =
    input as Record<string, unknown>;
  const url = rawUrl === undefined ? "/dashboard" : notificationDestination(rawUrl);
  if (typeof action !== "string" || typeof entity !== "string" || !actions.get(entity)?.includes(action) ||
      !url || typeof description !== "string" || !description.trim() || description.length > 2000 ||
      (entityId !== undefined && (typeof entityId !== "string" || entityId.length > 256))) return null;
  if (recipientDriverKey !== undefined && recipientDriverKey !== "zenia" && recipientDriverKey !== "rafal") return null;
  if (recipientProfileId !== undefined && (typeof recipientProfileId !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(recipientProfileId) || !recipientDriverKey)) return null;
  if (recipientDriverKey && !czyWidoczneDlaKierowcy(action)) return null;
  return { action, entity, entityId, description: description.trim(), url, recipientDriverKey, recipientProfileId };
}
