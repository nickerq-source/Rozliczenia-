import { costDriver } from "./driver-costs";
import type { DriverId } from "./admin-navigation";
import type { FuelVehicleConfig, MiesiącId, Notatka, WorkspaceData, WpisTankowania, ZgloszenieDnia } from "./types";

export class WorkspaceDriverFieldError extends Error {}
type RecipientLookup = (key: DriverId) => Promise<string | null>;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new WorkspaceDriverFieldError(message);
}
function object(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function driverKey(value: unknown): value is DriverId {
  return value === "zenia" || value === "rafal";
}
function rows<T extends { id: string }>(value: T[] | undefined, label: string): T[] {
  if (value === undefined) return [];
  check(Array.isArray(value), `Nieprawidłowa lista: ${label}.`);
  for (const row of value) check(object(row) && typeof row.id === "string" && row.id.trim().length > 0,
    `Brak identyfikatora: ${label}.`);
  return value;
}
function index<T extends { id: string }>(items: T[], label: string) {
  const byId = new Map<string, T>();
  for (const row of items) {
    check(!byId.has(row.id), `Powtórzony identyfikator: ${label}. Zapis wstrzymany.`);
    byId.set(row.id, row);
  }
  return byId;
}

async function reconcileNotes(stored: Notatka[] | undefined, submitted: Notatka[] | undefined,
  author: string, recipient: RecipientLookup): Promise<Notatka[] | undefined> {
  const previous = index(rows(stored, "notatki"), "notatki");
  if (submitted === undefined) return stored;
  const next = index(rows(submitted, "notatki"), "notatki");
  const result: Notatka[] = [];
  for (const n of next.values()) {
    const old = previous.get(n.id);
    if (old) {
      // Keeping the original address on an explicitly retargeted edit could deliver
      // the new text to the wrong person. Missing metadata in legacy clients is OK.
      check((n.kanal === undefined || n.kanal === (old.kanal ?? "admin")) &&
        (n.driverId === undefined || n.driverId === old.driverId) &&
        (n.driverProfileId === undefined || n.driverProfileId === old.driverProfileId),
        "Nie można zmienić odbiorcy ani kanału istniejącej notatki.");
      check(n.tresc === undefined || typeof n.tresc === "string", "Nieprawidłowa treść notatki.");
      result.push({ ...old, tresc: n.tresc ?? old.tresc });
      continue;
    }

    check(typeof n.tresc === "string" && n.tresc.trim() && Number.isInteger(n.miesiac) &&
      typeof n.dataUtworzenia === "string" && Number.isFinite(Date.parse(n.dataUtworzenia)) &&
      (n.dataWydarzenia === undefined || typeof n.dataWydarzenia === "string"),
      "Nieprawidłowe dane nowej notatki.");
    check((n.odKierowcy === undefined || n.odKierowcy === false) && n.readByDriverAt === undefined &&
      n.readByDriverId === undefined && n.reminderSentAt === undefined,
      "Nowa notatka administratora nie może zawierać potwierdzenia ani podpisu kierowcy.");
    const note: Notatka = { id: n.id, tresc: n.tresc, miesiac: n.miesiac, kanal: n.kanal ?? "admin",
      autor: author, dataUtworzenia: n.dataUtworzenia, dataWydarzenia: n.dataWydarzenia };
    if (note.kanal === "kierowca") {
      check(driverKey(n.driverId) && typeof n.driverProfileId === "string" && n.driverProfileId.length > 0 &&
        await recipient(n.driverId) === n.driverProfileId, "Nie można potwierdzić przypisania odbiorcy nowej notatki.");
      note.driverId = n.driverId;
      note.driverProfileId = n.driverProfileId;
    } else {
      check(note.kanal === "admin" && n.driverId === undefined && n.driverProfileId === undefined,
        "Notatka wewnętrzna nie może mieć odbiorcy wśród kierowców.");
    }
    result.push(note);
  }
  return result;
}

function reconcileReports(stored: ZgloszenieDnia[] | undefined, submitted: ZgloszenieDnia[] | undefined) {
  const previous = index(rows(stored, "zgłoszenia dni"), "zgłoszenia dni");
  if (submitted === undefined) return stored;
  const next = index(rows(submitted, "zgłoszenia dni"), "zgłoszenia dni");
  for (const id of next.keys()) check(previous.has(id), "Nowe zgłoszenie może zapisać tylko kierowca dla własnego dnia.");
  // Only the admin decision is writable. The signed day, version, proposed changes
  // and original author come from the stored report, even if a client omits the row.
  return stored?.map(old => {
    const n = next.get(old.id);
    if (!n) return old;
    check((n.dzien === undefined || n.dzien === old.dzien) && (n.profileId === undefined || n.profileId === old.profileId),
      "Nie można przenieść zgłoszenia na inny dzień ani na innego kierowcę.");
    if (n.status === undefined || n.status === old.status) return old;
    check(n.dayVersion === undefined || n.dayVersion === old.dayVersion,
      "Decyzja dotyczy innej wersji zgłoszenia. Odśwież dane.");
    check(old.status === "zgloszony" && (n.status === "przyjety" || n.status === "odrzucony"),
      "Nieprawidłowa decyzja dotycząca zgłoszenia dnia.");
    return { ...old, status: n.status, rozwiazano: new Date().toISOString() };
  });
}

async function reconcileFuel(old: WpisTankowania | undefined, submitted: WpisTankowania,
  current: WorkspaceData, recipient: RecipientLookup) {
  const n = { ...submitted };
  check(n.driverId === undefined || driverKey(n.driverId), "Nieprawidłowy kierowca tankowania.");
  if (!old) {
    check(n.createdBy === undefined && n.dodaneBy === undefined, "Nowy wpis administratora nie może być podpisany przez kierowcę.");
    return n;
  }
  check(n.createdBy === undefined || n.createdBy === old.createdBy, "Nie można zmienić autora tankowania.");
  if (n.status === undefined && old.status !== undefined) n.status = old.status;
  for (const field of ["createdBy", "dodaneBy", "createdAt"] as const) {
    if (old[field] !== undefined) n[field] = old[field];
    else delete n[field];
  }
  if (old.driverId !== undefined) {
    check(n.driverId === undefined || old.driverId === n.driverId, "Nie można zmienić kierowcy istniejącego tankowania.");
    n.driverId = old.driverId;
  } else if (n.driverId !== undefined) {
    // The vehicle editor pins the previous assignment before reassigning a vehicle.
    // For driver submissions only the actual creator's binding can establish this key.
    check(old.createdBy ? await recipient(n.driverId) === old.createdBy : costDriver(old, current.vehicles) === n.driverId,
      "Nie można potwierdzić historycznego przypisania tankowania.");
  }
  return n;
}

function reconcileVehicles(stored: FuelVehicleConfig[] | undefined, submitted: FuelVehicleConfig[] | undefined) {
  if (submitted === undefined) return stored;
  const previous = index(rows(stored, "pojazdy"), "pojazdy");
  return [...index(rows(submitted, "pojazdy"), "pojazdy").values()].map(v => {
    check(typeof v.name === "string" && (v.driverId === undefined || driverKey(v.driverId)),
      "Nieprawidłowy pojazd lub przypisanie kierowcy.");
    const previousKey = previous.get(v.id)?.driverId;
    return v.driverId === undefined && previousKey !== undefined ? { ...v, driverId: previousKey } : v;
  });
}

/** Apply after If-Match and before the existing fuel recalculation and conditional write. */
export async function preserveWorkspaceDriverFields(current: WorkspaceData, submitted: WorkspaceData,
  author: string, lookup: RecipientLookup): Promise<WorkspaceData> {
  check(object(submitted) && object(submitted.miesiace), "Nieprawidłowe dane miesięcy.");
  const next = { ...submitted, miesiace: { ...submitted.miesiace } };
  const verified = new Map<DriverId, string | null>();
  const recipient: RecipientLookup = async id => {
    if (!verified.has(id)) verified.set(id, await lookup(id));
    return verified.get(id) ?? null;
  };
  const priorFuel = index(Object.values(current.miesiace).flatMap(m => rows(m?.tankowanie, "tankowania")), "tankowania");
  const seenFuel = new Set<string>();
  for (const [m, old] of Object.entries(current.miesiace)) {
    if (old?.rafal || old?.tankowanie?.length || old?.zgloszenia?.length) {
      check(Object.hasOwn(next.miesiace, m), "Nie można pominąć całego miesiąca z danymi kierowcy.");
    }
  }
  for (const [month, candidate] of Object.entries(next.miesiace)) {
    check(/^(?:[1-9]|1[012])$/.test(month) && candidate && object(candidate), "Nieprawidłowy miesiąc.");
    const m = Number(month) as MiesiącId;
    const old = current.miesiace[m];
    const draft = { ...candidate };
    const fuel = rows(candidate.tankowanie === undefined ? old?.tankowanie : candidate.tankowanie, "tankowania");
    draft.tankowanie = [];
    for (const entry of fuel) {
      check(!seenFuel.has(entry.id), "Tankowanie występuje w kilku pozycjach. Zapis wstrzymany.");
      seenFuel.add(entry.id);
      draft.tankowanie.push(await reconcileFuel(priorFuel.get(entry.id), entry, current, recipient));
    }
    const reports = reconcileReports(old?.zgloszenia, draft.zgloszenia);
    if (reports !== undefined) draft.zgloszenia = reports;
    else delete draft.zgloszenia;
    // Rafal's separate payroll, including its report list, has dedicated writers.
    if (old?.rafal !== undefined) draft.rafal = old.rafal;
    else delete draft.rafal;
    next.miesiace[m] = draft;
  }
  next.notatki = await reconcileNotes(current.notatki, submitted.notatki, author, recipient);
  next.vehicles = reconcileVehicles(current.vehicles, submitted.vehicles);
  return next;
}
