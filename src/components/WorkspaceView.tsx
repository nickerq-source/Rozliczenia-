"use client";

// Główny widok workspace — łączy header, zakładki miesięcy i zawartość

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useWorkspace } from "@/hooks/useWorkspace";
import { AppHeader } from "./AppHeader";
import { TabName } from "./TabSwitch";
import { PodsumowanieTab } from "./tabs/PodsumowanieTab";
import { ZarobekTab } from "./tabs/ZarobekTab";
import { KosztyTab } from "./tabs/KosztyTab";
import { RaportTab } from "./tabs/RaportTab";
import { PodatkiDoZaplatyTab } from "./tabs/PodatkiDoZaplatyTab";
import { ZleceniaTab } from "./tabs/ZleceniaTab";
import { WiadomosciTab } from "./tabs/WiadomosciTab";
import { LegendaWyplaty } from "./LegendaWyplaty";
import { UstawieniaTab } from "./tabs/UstawieniaTab";
import { getUstawienia, podatkiRoku } from "@/lib/tax";
import { companyPeriod } from "@/lib/company-settlement";
import { UserNameModal } from "./UserNameModal";
import { MiesiącId, Saldo5050Snapshot, WpisTankowania } from "@/lib/types";
import { domyslneDaneMiesiaca, formatZlCaly } from "@/lib/business-logic";
import { podsumujSaldo, zbierzPozycjeMiesiaca, tekstSalda } from "@/lib/rozliczenie-5050";
import { getUserName, setUserName } from "@/lib/push";
import { logChange } from "@/lib/audit";
import { IconLock, IconLockOpen } from "./ui/icons";
import { getWeeksOfMonth, POLSKIE_MIESIACE, MIESIACE_ZAKRESU, getDefaultMonth } from "@/lib/dates";
import { useAppBackLayer, useSwipeNavigation } from "@/lib/mobile-navigation";
import { getInvoiceWeekIndex } from "@/lib/invoice-weeks";
import { adminSearch, readAdminLocation, type AdminLocation } from "@/lib/admin-navigation";
import { AdminChoices, AdminNavigation, CompanyFrame, DriverSwitcher } from "./admin/AdminNavigation";
import { DriverHistory } from "./admin/DriverHistory";
import { DriverWorkspace } from "./admin/DriverWorkspace";
import { CompanyCosts } from "./admin/CompanyCosts";

function CompanyOrLegacyCosts({ company, ...props }: ComponentProps<typeof KosztyTab> & { company: boolean }) {
  return company ? <CompanyCosts {...props} /> : <KosztyTab {...props} />;
}

// Tło z obrazu + ciemna nakładka; karty leżą nad nakładką
function Background() {
  return (
    <>
      <div
        className="fixed inset-0 z-0"
        style={{
          backgroundImage: "url('/papitrans-bg.jpg')",
          backgroundSize: "cover",
          backgroundPosition: "center top",
          backgroundAttachment: "fixed",
          // Podbij kolory, żeby tło nie było szare pod nakładką
          filter: "saturate(1.35) contrast(1.08)",
        }}
        aria-hidden
      />
      <div
        className="fixed inset-0 z-0"
        style={{ background: "rgba(7, 12, 9, 0.78)" }}
        aria-hidden
      />
    </>
  );
}

// Skeleton cards podczas ładowania danych
function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="skeleton h-10 w-full" />
      <div className="skeleton h-64 w-full !rounded-2xl" />
      <div className="grid grid-cols-2 gap-3">
        <div className="skeleton h-24 !rounded-2xl" />
        <div className="skeleton h-24 !rounded-2xl" />
      </div>
    </div>
  );
}

function buildCloseChecklist(dane: ReturnType<typeof domyslneDaneMiesiaca>, miesiac: MiesiącId) {
  const weeks = getWeeksOfMonth(miesiac);
  const tygodnieZFaktura = new Set(
    (dane.faktury ?? [])
      .map((f, index) => ({ f, index }))
      .filter(({ f }) => (f.kwota ?? 0) > 0)
      .map(({ f, index }) => getInvoiceWeekIndex(f, index, miesiac))
  );
  const koszty = [...(dane.tankowanie ?? []), ...(dane.inneKoszty ?? [])];
  const kosztyZKategoria = koszty.filter((k) => !!k.kategoria).length;
  const kosztyZeStatusem = koszty.filter((k) => k.documentStatus || k.hasInvoice !== undefined).length;
  const zgloszeniaOtwarte = (dane.zgloszenia ?? []).filter((z) => z.status === "zgloszony").length;

  return [
    {
      label: "Faktury wpisane",
      ok: tygodnieZFaktura.size === weeks.length,
      detail: `${tygodnieZFaktura.size}/${weeks.length} tygodni`,
    },
    {
      label: "Koszty mają kategorię",
      ok: koszty.length === 0 || kosztyZKategoria === koszty.length,
      detail: `${kosztyZKategoria}/${koszty.length}`,
    },
    {
      label: "Koszty mają status dokumentu",
      ok: koszty.length === 0 || kosztyZeStatusem === koszty.length,
      detail: `${kosztyZeStatusem}/${koszty.length}`,
    },
    {
      label: "Wypłata oznaczona",
      ok: dane.wyplata?.status === "wypłacone",
      detail: dane.wyplata?.status ?? "niewypłacone",
    },
    {
      label: "Zgłoszenia kierowcy rozwiązane",
      ok: zgloszeniaOtwarte === 0,
      detail: zgloszeniaOtwarte === 0 ? "OK" : `${zgloszeniaOtwarte} oczekuje`,
    },
  ];
}

interface Props {
  token: string;
  // Z profilu Supabase Auth — gdy podane, pomijamy modal pytania o imię
  initialUserName?: string;
  isAdmin?: boolean;
}

export function WorkspaceView({ token, initialUserName, isAdmin = false }: Props) {
  const { data, loading, loadFailed, saveStatus, saveError, fleetBusy, saveFleet, savePending, updateMiesiac, updateWorkspace, updateNotatki, updateUstawienia } = useWorkspace(token);
  const [location, setLocation] = useState<AdminLocation>(() => readAdminLocation(""));
  const [classic, setClassic] = useState(false);
  const useMenu = isAdmin && !classic;
  const companyVisible = !useMenu || location.area === "firma";
  const choose = useCallback((next: AdminLocation) => {
    setLocation(next); setAktywnyMiesiac(next.month); setAktywnaZakladka(next.tab);
    window.history.pushState(null, "", `${window.location.pathname}${adminSearch(next)}`);
    window.scrollTo({ top: 0 });
  }, []);
  // Domyślnie aktualny miesiąc (nie zawsze Czerwiec). URL param ma priorytet — patrz efekt niżej.
  const [aktywnyMiesiac, setAktywnyMiesiac] = useState<MiesiącId>(getDefaultMonth());
  const [aktywnaZakladka, setAktywnaZakladka] = useState<TabName>("podsumowanie");
  const [focusZgloszenie, setFocusZgloszenie] = useState<string | null>(null);
  const tabHistory = useRef<TabName[]>([]);
  const [tabBackDepth, setTabBackDepth] = useState(0);

  // Deep-link z powiadomienia: /admin?miesiac=6&zakladka=koszty&zgloszenie=ID
  useEffect(() => {
    if (isAdmin && new URLSearchParams(window.location.search).get("uklad") !== "klasyczny") {
      const read = () => {
        const next = readAdminLocation(window.location.search);
        setLocation(next); setAktywnyMiesiac(next.month); setAktywnaZakladka(next.tab);
        setFocusZgloszenie(new URLSearchParams(window.location.search).get("zgloszenie"));
      };
      read(); window.addEventListener("popstate", read);
      return () => window.removeEventListener("popstate", read);
    }
    setClassic(true);
    const params = new URLSearchParams(window.location.search);
    // Priorytet miesiąca: URL (?miesiac= albo ?month=) > aktualny miesiąc (init).
    const m = Number(params.get("miesiac") ?? params.get("month"));
    const z = params.get("zakladka");
    const zgl = params.get("zgloszenie");
    if (MIESIACE_ZAKRESU.includes(m as (typeof MIESIACE_ZAKRESU)[number])) {
      setAktywnyMiesiac(m as MiesiącId);
    }
    const zNorm = z === "historia" ? "wiadomosci" : z; // alias starych linków
    if (zNorm === "podsumowanie" || zNorm === "zarobek" || zNorm === "koszty" || zNorm === "zlecenia" || zNorm === "raport" || zNorm === "podatki" || zNorm === "wiadomosci" || zNorm === "legenda" || zNorm === "ustawienia") {
      setAktywnaZakladka(zNorm as TabName);
    }
    if (zgl) setFocusZgloszenie(zgl);
    // Wyczyść query, żeby odświeżenie nie wracało do deep-linku
    if (m || z || zgl) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [isAdmin]);

  // Imię: z profilu auth, fallback do localStorage (legacy)
  const [userName, setUserNameState] = useState<string | null>(initialUserName ?? null);
  useEffect(() => {
    if (initialUserName) {
      setUserName(initialUserName); // synchronizuj localStorage dla push/notatek
      setUserNameState(initialUserName);
    } else {
      setUserNameState(getUserName());
    }
  }, [initialUserName]);

  function handleSaveUserName(name: string) {
    setUserName(name);
    setUserNameState(name);
  }

  const changeZakladka = useCallback(
    (tab: TabName) => {
      if (useMenu) { choose({ ...location, area: "firma", tab }); return; }
      if (tab === aktywnaZakladka) return;
      tabHistory.current.push(aktywnaZakladka);
      setTabBackDepth(tabHistory.current.length);
      setAktywnaZakladka(tab);
    },
    [aktywnaZakladka, useMenu, choose, location]
  );

  const cofnijZakladke = useCallback(() => {
    const prev = tabHistory.current.pop();
    setTabBackDepth(tabHistory.current.length);
    if (!prev) return true;
    setAktywnaZakladka(prev);
    return true;
  }, []);

  useAppBackLayer(tabBackDepth > 0, "admin-tab-history", cofnijZakladke, 10);

  const swipeTabs = useMemo<TabName[]>(
    () => (isAdmin
      ? ["podsumowanie", "zarobek", "koszty", "raport", "wiadomosci"]
      : ["podsumowanie", "zarobek", "koszty", "raport"]),
    [isAdmin]
  );

  const przelaczSwipe = useCallback(
    (offset: number) => {
      const idx = swipeTabs.indexOf(aktywnaZakladka);
      if (idx < 0) return;
      const next = swipeTabs[idx + offset];
      if (next) changeZakladka(next);
    },
    [aktywnaZakladka, changeZakladka, swipeTabs]
  );

  const swipeHandlers = useSwipeNavigation({
    enabled: !loading && !loadFailed && companyVisible,
    onSwipeLeft: () => przelaczSwipe(1),
    onSwipeRight: () => przelaczSwipe(-1),
  });

  const daneMiesiaca = data.miesiace[aktywnyMiesiac] ?? domyslneDaneMiesiaca(aktywnyMiesiac);
  const ustawienia = getUstawienia(data);
  const taxYear = useMemo(() => isAdmin ? podatkiRoku(data) : [], [data, isAdmin]);
  const period = useMemo(() => companyPeriod(taxYear, aktywnyMiesiac), [taxYear, aktywnyMiesiac]);
  const podatki = period.months.at(-1);
  const monthLocked = !!daneMiesiaca.zamkniety?.locked;
  const closeChecklist = buildCloseChecklist(daneMiesiaca, aktywnyMiesiac);
  const lockedMonths = MIESIACE_ZAKRESU.filter(
    (m) => !!data.miesiace[m as MiesiącId]?.zamkniety?.locked
  ) as number[];

  function handleUpdateMiesiac(updater: (prev: typeof daneMiesiaca) => typeof daneMiesiaca) {
    // Zamknięty miesiąc = readonly (dodatkowo inputy blokuje <fieldset disabled>)
    if (monthLocked) return;
    updateMiesiac(aktywnyMiesiac, updater);
  }

  function moveTankowanieDoMiesiaca(
    id: string,
    targetMonth: MiesiącId,
    patch: Partial<WpisTankowania>
  ): boolean {
    if (monthLocked) return false;
    if (data.miesiace[targetMonth]?.zamkniety?.locked) {
      window.alert(`Miesiąc ${POLSKIE_MIESIACE[targetMonth]} jest zamknięty.`);
      return false;
    }

    updateWorkspace((prev) => {
      const source = prev.miesiace[aktywnyMiesiac] ?? domyslneDaneMiesiaca(aktywnyMiesiac);
      const target = prev.miesiace[targetMonth] ?? domyslneDaneMiesiaca(targetMonth);
      const entry = source.tankowanie.find((t) => t.id === id);
      if (!entry) return prev;
      if (targetMonth === aktywnyMiesiac) {
        return {
          ...prev,
          miesiace: {
            ...prev.miesiace,
            [aktywnyMiesiac]: {
              ...source,
              tankowanie: source.tankowanie.map((t) => (t.id === id ? { ...t, ...patch } : t)),
            },
          },
        };
      }
      return {
        ...prev,
        miesiace: {
          ...prev.miesiace,
          [aktywnyMiesiac]: {
            ...source,
            tankowanie: source.tankowanie.filter((t) => t.id !== id),
          },
          [targetMonth]: {
            ...target,
            tankowanie: [...(target.tankowanie ?? []), { ...entry, ...patch }],
          },
        },
      };
    });
    return true;
  }

  function toggleMonthLock() {
    const nazwa = POLSKIE_MIESIACE[aktywnyMiesiac];
    // Saldo 50/50 liczone teraz (miesiąc jeszcze otwarty) — snapshot na zamknięcie.
    const saldo = podsumujSaldo(zbierzPozycjeMiesiaca(daneMiesiaca, ustawienia, aktywnyMiesiac));
    const saldoTekst = tekstSalda(saldo, formatZlCaly);

    if (monthLocked) {
      if (
        !window.confirm(
          `Odblokować miesiąc ${nazwa} 2026?\n\nUWAGA: odblokowanie cofnie status rozliczenia 50/50 i koszty tego miesiąca znów wejdą do bieżącego salda Artur/Damian.`
        )
      )
        return;
    } else {
      const braki = closeChecklist.filter((x) => !x.ok);
      const detail = braki.length
        ? `\n\nDo sprawdzenia:\n${braki.map((x) => `- ${x.label}: ${x.detail}`).join("\n")}`
        : "";
      if (
        !window.confirm(
          `Zamknąć miesiąc ${nazwa} 2026? Wszystkie pola staną się tylko do odczytu.\n\nRozliczenie 50/50 zostanie uznane za rozliczone: ${saldoTekst}${detail}`
        )
      )
        return;
    }
    const newLocked = !monthLocked;
    const snapshot: Saldo5050Snapshot | undefined = newLocked
      ? {
          arturPaid: saldo.arturPaid,
          damianPaid: saldo.damianPaid,
          firmaPaid: saldo.firmaPaid,
          kosztyRazem: saldo.kosztyRazem,
          kto: saldo.kto,
          ile: saldo.ile,
          settledAt: new Date().toISOString(),
          settledBy: userName ?? "",
        }
      : undefined;
    updateMiesiac(aktywnyMiesiac, (prev) => ({
      ...prev,
      zamkniety: {
        locked: newLocked,
        lockedBy: userName ?? "",
        lockedAt: new Date().toISOString(),
        saldo5050: snapshot,
      },
    }));
    logChange({
      workspaceId: token,
      userName: userName ?? "",
      action: newLocked ? "miesiac_zamkniety" : "miesiac_odblokowany",
      entity: "month",
      entityId: String(aktywnyMiesiac),
      description: newLocked
        ? `${userName} zamknął miesiąc ${nazwa} 2026. Rozliczenie 50/50: ${saldoTekst}`
        : `${userName} odblokował miesiąc ${nazwa} 2026. Snapshot 50/50 został cofnięty.`,
      url: `/admin?miesiac=${aktywnyMiesiac}&zakladka=podsumowanie`,
    });
  }

  // Ręczny ślad „podatki opłacone za miesiąc" — nie zmienia żadnych wyliczeń.
  function oznaczPodatekOplacony(miesiac: MiesiącId, oplacono: boolean) {
    updateWorkspace((prev) => ({
      ...prev,
      podatkiOplacone: {
        ...(prev.podatkiOplacone ?? {}),
        [miesiac]: oplacono
          ? { oplacono: true, oplaconoAt: new Date().toISOString(), oplaconoBy: userName ?? "" }
          : { oplacono: false },
      },
    }));
    logChange({
      workspaceId: token,
      userName: userName ?? "",
      action: oplacono ? "podatki_oplacone" : "podatki_oplacone_cofniete",
      entity: "month",
      entityId: String(miesiac),
      description: `${userName} ${oplacono ? "oznaczył podatki jako opłacone" : "cofnął opłacenie podatków"} za ${POLSKIE_MIESIACE[miesiac]} 2026`,
      url: `/admin?zakladka=podatki`,
    });
  }

  return (
    <div className={`flex min-h-dvh flex-col text-ink ${useMenu ? "fleet-console" : ""}`}>
      <Background />

      <div className="relative z-[1] flex-1">
        <AppHeader
          saveStatus={saveStatus}
          aktywnyMiesiac={aktywnyMiesiac}
          onMiesiacChange={month => useMenu ? choose({ ...location, month }) : setAktywnyMiesiac(month)}
          aktywnaZakladka={aktywnaZakladka}
          onZakladkaChange={changeZakladka}
          userName={userName ?? ""}
          showHistoria={isAdmin}
          lockedMonths={lockedMonths}
          navigation={useMenu ? <AdminNavigation location={location} onChange={choose} /> : undefined}
        />

        {/* Jednorazowy modal imienia (userName === "" po odczycie localStorage) */}
        {userName === "" && <UserNameModal onSave={handleSaveUserName} />}

        <main
          {...swipeHandlers}
          className={`app-swipe-surface mx-auto px-3 sm:px-6 py-4 space-y-4 pb-0 ${useMenu ? location.area === 'firma' || location.area === 'kierowcy' && location.driver ? 'max-w-[680px] lg:max-w-[960px]' : 'max-w-[680px]' : 'max-w-[480px]'}`}
        >
          {saveError && <div role="alert" className="rounded-lg border border-red-400/40 bg-surface p-3 text-sm text-red-300">{saveError}{saveStatus === "conflict" && <button className="mt-2 block underline" onClick={() => { if (window.confirm("Odświeżyć dane? Niezapisane zmiany w tej karcie zostaną utracone.")) window.location.reload(); }}>Odśwież dane</button>}</div>}
          {loading ? (
            <LoadingSkeleton />
          ) : loadFailed ? <button className="underline" onClick={() => window.location.reload()}>Spróbuj ponownie</button> : (
            <>
              {useMenu && (location.area === "start" || location.area === "kierowcy" && !location.driver) && <AdminChoices location={location} onChange={choose} />}
              {useMenu && location.area === "kierowcy" && location.driver && <div className="grid gap-5 lg:grid-cols-[200px_minmax(0,1fr)]">
                <DriverSwitcher location={location} onChange={choose} />
                <div className="min-w-0 space-y-4">
                  <DriverWorkspace key={location.driver} data={data} month={aktywnyMiesiac} driver={location.driver} view={location.view} onView={view => choose({ ...location, view })}
                    token={token} userName={userName ?? ""} status={saveStatus} busy={fleetBusy} save={saveFleet} savePending={savePending}
                    updateMonth={handleUpdateMiesiac} updateWorkspace={updateWorkspace} moveFuel={moveTankowanieDoMiesiaca} focus={focusZgloszenie}
                    onCompany={() => choose({ ...location, area: "firma", tab: "zarobek", driver: undefined })} />
                {monthLocked && <p className="text-sm text-amber-brand">Miesiąc zamknięty. Odblokowanie jest dostępne w podsumowaniu firmy.</p>}
                <DriverHistory key={`${location.driver}-${aktywnyMiesiac}`} driver={location.driver} month={aktywnyMiesiac} token={token}
                  history={data.fleetHistory} disabled={fleetBusy || monthLocked} onUndo={id => void saveFleet({ kind: "undo", id })} />
                </div>
              </div>}
              {companyVisible && <CompanyFrame location={location} onChange={choose} enabled={useMenu}>
              {/* Baner zamkniętego miesiąca */}
              {monthLocked && aktywnaZakladka !== "raport" && aktywnaZakladka !== "wiadomosci" && aktywnaZakladka !== "legenda" && aktywnaZakladka !== "ustawienia" && (
                <div className="flex items-center gap-2 rounded-xl bg-surface2 border border-line px-4 py-2.5 text-sm text-dim">
                  <IconLock size={15} className="text-amber-brand" />
                  Miesiąc {POLSKIE_MIESIACE[aktywnyMiesiac]} 2026 jest zamknięty — tylko do odczytu.
                </div>
              )}

              {/* fieldset disabled = wszystkie pola i przyciski readonly */}
              <fieldset disabled={fleetBusy || (monthLocked && aktywnaZakladka !== "podsumowanie")} className={monthLocked ? "opacity-80" : undefined}>
                <div className="space-y-4">
                  {aktywnaZakladka === "podsumowanie" && (
                    <PodsumowanieTab
                      months={data.miesiace}
                      scope={useMenu ? "company" : undefined}
                      miesiac={aktywnyMiesiac}
                      dane={daneMiesiaca}
                      token={token}
                      userName={userName ?? ""}
                      onUpdate={monthLocked ? undefined : handleUpdateMiesiac}
                      isAdmin={isAdmin}
                      period={isAdmin ? period : undefined}
                      podatki={podatki}
                      taxForm={ustawienia.taxForm}
                      ustawienia={ustawienia}
                    />
                  )}
                  {aktywnaZakladka === "zarobek" && (
                    <ZarobekTab
                      sharedDrivers={useMenu}
                      miesiac={aktywnyMiesiac}
                      dane={daneMiesiaca}
                      onUpdate={handleUpdateMiesiac}
                      token={token}
                      userName={userName ?? ""}
                      ustawienia={ustawienia}
                    />
                  )}
                  {aktywnaZakladka === "koszty" && (
                    <CompanyOrLegacyCosts
                      company={useMenu}
                      miesiac={aktywnyMiesiac}
                      dane={daneMiesiaca}
                      onUpdate={handleUpdateMiesiac}
                      token={token}
                      userName={userName ?? ""}
                      ustawienia={ustawienia}
                      wszystkieMiesiace={data.miesiace}
                      vehicles={data.vehicles}
                      saveStatus={saveStatus}
                      focusZgloszenieId={focusZgloszenie}
                      onMoveTankowanie={moveTankowanieDoMiesiaca}
                    />
                  )}
                  {aktywnaZakladka === "zlecenia" && isAdmin && (
                    <ZleceniaTab
                      miesiac={aktywnyMiesiac}
                      data={data}
                      onUpdate={handleUpdateMiesiac}
                      token={token}
                      userName={userName ?? ""}
                    />
                  )}
                </div>
              </fieldset>

              {isAdmin && aktywnaZakladka === "raport" && <RaportTab data={data} period={period} />}
              {aktywnaZakladka === "podatki" && isAdmin && (
                <PodatkiDoZaplatyTab data={data} period={period} onToggle={oznaczPodatekOplacony} saveTransfer={saveFleet} busy={fleetBusy || saveStatus === "conflict"} />
              )}
              {aktywnaZakladka === "wiadomosci" && isAdmin && (
                <WiadomosciTab
                  token={token}
                  miesiac={aktywnyMiesiac}
                  notatki={data.notatki ?? []}
                  userName={userName ?? ""}
                  onUpdateNotatki={updateNotatki}
                />
              )}
              {aktywnaZakladka === "legenda" && isAdmin && <LegendaWyplaty lang="pl" />}
              {aktywnaZakladka === "ustawienia" && isAdmin && (
                <UstawieniaTab
                  ustawienia={ustawienia}
                  onUpdate={updateUstawienia}
                  token={token}
                  userName={userName ?? ""}
                />
              )}

              {/* Zamknięcie / odblokowanie miesiąca (poza fieldsetem) */}
              {isAdmin && aktywnaZakladka !== "raport" && aktywnaZakladka !== "podatki" && aktywnaZakladka !== "wiadomosci" && aktywnaZakladka !== "legenda" && aktywnaZakladka !== "ustawienia" && (
                <div className="space-y-2">
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-dim">
                      Checklista zamknięcia
                    </p>
                    <div className="space-y-1.5">
                      {closeChecklist.map((item) => (
                        <div key={item.label} className="flex items-center gap-2 text-xs">
                          <span className={item.ok ? "text-green-300" : "text-amber-brand"}>
                            {item.ok ? "✓" : "!"}
                          </span>
                          <span className="flex-1 text-ink">{item.label}</span>
                          <span className="tabular-nums text-dim">{item.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <button
                    onClick={toggleMonthLock}
                    className="w-full flex items-center justify-center gap-2 py-2.5 min-h-[44px] rounded-xl border border-line text-sm text-dim hover:text-ink hover:border-dim transition-all duration-150"
                  >
                    {monthLocked ? <IconLockOpen size={15} /> : <IconLock size={15} />}
                    {monthLocked
                      ? `Odblokuj miesiąc ${POLSKIE_MIESIACE[aktywnyMiesiac]}`
                      : `Zamknij miesiąc ${POLSKIE_MIESIACE[aktywnyMiesiac]}`}
                  </button>
                </div>
              )}
              </CompanyFrame>}
            </>
          )}
        </main>
      </div>
      <footer className="relative px-3 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-xs font-medium text-dim uppercase">
        PapiTrans · Flota 2026
      </footer>
    </div>
  );
}
