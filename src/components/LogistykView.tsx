"use client";

// Panel logistyka: zakładki miesięczne i rozliczenie według ustawień administratora. Read-only.

import { useEffect, useMemo, useState } from "react";
import { logoutPrivateSession } from "@/lib/private-session";
import { formatZl } from "@/lib/business-logic";
import { POLSKIE_MIESIACE } from "@/lib/dates";
import type { logisticsStatement, PublicLogisticsMonth } from "@/lib/logistyk";
import { documentOrderKey } from "@/lib/logistyk-orders";
import { MiesiącId } from "@/lib/types";
import { Card } from "./ui/Card";
import { IconUsers, IconMoneybag, IconLoader, IconLock } from "./ui/icons";
import { cn } from "@/lib/utils";
import { LogistykProwizja5Breakdown } from "./LogistykProwizja5Breakdown";
import { LogistykPdfOrderRow, PriorCommissionOrders } from "./LogistykPdfOrderRow";

const ddmm = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : iso);
type Zakladka = "wszystko" | MiesiącId;

function procent(value: number): string {
  return value.toLocaleString("pl-PL", { maximumFractionDigits: 2 });
}

export function LogistykView({ name }: { name: string }) {
  const [statement, setStatement] = useState<ReturnType<typeof logisticsStatement> | null>(null);
  const miesiace = statement?.miesiace;
  const [error, setError] = useState(false);
  const [aktywna, setAktywna] = useState<Zakladka>("wszystko");

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/logistyk/rozliczenie");
        if (!r.ok) throw new Error();
        const j: ReturnType<typeof logisticsStatement> = await r.json();
        setStatement(j);
        setAktywna(j.miesiace.filter(m => !m.prognoza).at(-1)?.miesiac ?? "wszystko");
      } catch {
        setError(true);
      }
    })();
  }, []);


  const wybrany = useMemo(
    () => (aktywna === "wszystko" ? null : miesiace?.find((m) => m.miesiac === aktywna) ?? null),
    [aktywna, miesiace]
  );

  return (
    <div className="min-h-screen bg-bg text-ink">
      <header className="pt-masthead sticky top-0 z-10 bg-surface/90 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <IconUsers size={20} className="text-amber-brand" />
            <div>
              <p className="pt-display">Logistyk</p>
              <p className="text-[11px] text-dim">{name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={logoutPrivateSession}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-dim hover:text-ink"
          >
            Wyloguj
          </button>
        </div>

        {/* Zakładki: Wszystko + miesiące */}
        {miesiace && miesiace.length > 0 && (
          <div className="flex gap-1 overflow-x-auto px-4 pb-2 scrollbar-none">
            <TabBtn active={aktywna === "wszystko"} onClick={() => setAktywna("wszystko")}>Wszystko</TabBtn>
            {miesiace.map((m) => (
              <TabBtn key={m.miesiac} active={aktywna === m.miesiac} onClick={() => setAktywna(m.miesiac)}>
                {POLSKIE_MIESIACE[m.miesiac].slice(0, 3)}{m.prognoza && " · prognoza"}
              </TabBtn>
            ))}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-2xl space-y-4 p-4">
        {error ? (
          <Card><p className="text-sm text-red-300">Nie udało się wczytać rozliczenia. Odśwież stronę.</p></Card>
        ) : !statement || !miesiace ? (
          <Card><p className="flex items-center gap-2 text-sm text-dim"><IconLoader size={15} /> Wczytuję rozliczenie…</p></Card>
        ) : miesiace.length === 0 ? (
          <Card><p className="text-sm text-dim">Brak rozliczeń (logistyk rozliczany od sierpnia 2026).</p></Card>
        ) : aktywna === "wszystko" ? (
          <>
            {/* Razem za okres */}
            <Card>
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-amber-brand/40 bg-amber-brand/10 text-amber-brand">
                  <IconMoneybag size={20} />
                </span>
                <div className="flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-dim">Należne narastająco do: {POLSKIE_MIESIACE[statement.biezacy]}</p>
                  <p className="text-2xl font-extrabold tabular-nums text-amber-brand">{formatZl(statement.razemOkres)}</p>
                  {miesiace.some(m => !m.prognoza && "premiaSzacunkowa" in m && m.premiaSzacunkowa) && <p className="text-xs text-amber-brand">Suma obejmuje wstępną premię.</p>}
                  {miesiace.some(m => m.prognoza) && <p className="text-xs text-dim">Prognoza do końca roku: {formatZl(statement.prognozaRoczna)}</p>}
                </div>
              </div>
              <p className="mt-2 text-[11px] text-dim">
                Każdy miesiąc jest liczony według stawek i składników ustawionych przez administratora.
                Wyliczenia szacunkowe — potwierdza księgowa.
              </p>
            </Card>

            {/* Skrót miesięcy — klik przechodzi do zakładki */}
            <Card>
              <div className="divide-y divide-line/50">
                {miesiace.map((m) => (
                  <button
                    key={m.miesiac}
                    type="button"
                    onClick={() => setAktywna(m.miesiac)}
                    className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:opacity-80"
                  >
                    <span className="text-sm font-bold text-white">{POLSKIE_MIESIACE[m.miesiac]} 2026{m.prognoza && " · prognoza"}</span>
                    <span className="tabular-nums text-base font-extrabold text-amber-brand">{formatZl(m.razem)}</span>
                  </button>
                ))}
              </div>
            </Card>
          </>
        ) : wybrany ? (
          <MiesiacCard m={wybrany} biezacy={statement.biezacy} />
        ) : (
          <Card><p className="text-sm text-dim">Brak danych za ten miesiąc.</p></Card>
        )}

        <p className="flex items-center justify-center gap-1.5 py-2 text-[11px] text-dim/60">
          <IconLock size={12} /> Widzisz tylko swoje rozliczenie.
        </p>
      </main>
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
        active ? "border-amber-brand bg-amber-brand text-amber-ink" : "border-line bg-surface2 text-dim hover:text-ink"
      )}
    >
      {children}
    </button>
  );
}

function MiesiacCard({ m, biezacy }: { m: PublicLogisticsMonth; biezacy: MiesiącId }) {
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold uppercase tracking-wider text-white">{POLSKIE_MIESIACE[m.miesiac]} 2026{m.prognoza && " · prognoza"}</h2>
        <span className="tabular-nums text-lg font-extrabold text-amber-brand">{formatZl(m.razem)}</span>
      </div>

      <div className="space-y-1 text-sm">
        <Wiersz
          label={`${procent(m.ustawienia.prowizjaZlecenProcent)}% z netto zleceń (${formatZl(m.zleceniaNettoRazem)})${m.ustawienia.liczProwizjeZlecen ? "" : " — wyłączone"}`}
          value={m.prowizja12}
        />
        {"naCzysto" in m && <LogistykProwizja5Breakdown rozliczenie={m} />}
        <PriorCommissionOrders rows={m.powtorzoneZlecenia} />
        <Wiersz
          label={`Za auta (${m.perAuto.filter(a => a.plate).length} × ${formatZl(m.ustawienia.bonusZaAuto)})${m.ustawienia.liczBonusZaAuta ? "" : " — wyłączone"}`}
          value={m.autaBonus}
        />
        <Wiersz label={`Należne narastająco do: ${POLSKIE_MIESIACE[Math.min(m.miesiac, biezacy)]}`} value={m.nalezneNarastajaco} />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {m.perAuto.map((a) => (
          <div key={a.plate} className="rounded-xl border border-line bg-surface2 p-3">
            <p className="text-sm font-bold text-white">{a.kierowca}</p>
            <p className="text-[10px] text-dim">{a.plate || "Bez bonusu za auto"}</p>
            <div className="mt-2 space-y-0.5 text-[11px]">
              <div className="flex justify-between"><span className="text-dim">Zleceń</span><span className="tabular-nums text-ink">{a.liczbaZlecen}</span></div>
              <div className="flex justify-between"><span className="text-dim">Wartość zleceń netto</span><span className="tabular-nums text-ink">{formatZl(a.zleceniaNetto)}</span></div>
              <div className="flex justify-between"><span className="text-dim">Prowizja od zleceń ({procent(m.ustawienia.prowizjaZlecenProcent)}%)</span><span className="tabular-nums text-ink">{formatZl(a.prowizja12)}</span></div>
              <div className="flex justify-between"><span className="text-dim">Stały dodatek za auto</span><span className="tabular-nums text-green-300">{formatZl(a.bonus)}</span></div>
              {a.prowizja5 !== undefined && a.prowizja5 > 0 && (
                <div className="flex justify-between"><span className="text-dim">{procent(m.ustawienia.prowizjaNaCzystoProcent)}% z „na czysto”</span><span className="tabular-nums text-ink">{formatZl(a.prowizja5)}</span></div>
              )}
              <div className="flex justify-between border-t border-line/60 pt-1 font-bold"><span className="text-white">Razem dla logistyka z tego auta</span><span className="tabular-nums text-amber-brand">{formatZl(a.lacznie)}</span></div>
              {a.automatyczne && <p className="text-[10px] text-amber-brand">kierowca · zlecenia z faktur</p>}
            </div>
          </div>
        ))}
      </div>

      {(m.zleceniaAutomatyczne.length > 0 || m.wykluczoneDodatkiAutomatyczne.length > 0) && (
        <div className="mt-3 border-t border-line/60 pt-2">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-green-400">
            Automatycznie z faktur
          </p>
          <div>
            {m.zleceniaAutomatyczne.map((z) => (
              <LogistykPdfOrderRow key={documentOrderKey(z)} order={z} />
            ))}
          </div>

          {m.wykluczoneDodatkiAutomatyczne.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-brand/35 bg-amber-brand/5 px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-brand">
                Odrzucone z PDF ({m.wykluczoneDodatkiAutomatyczne.length})
              </p>
              <p className="mt-1 text-[10px] leading-relaxed text-dim">
                Te pozycje nie są liczone jako zlecenia. Rozwiń wpis, aby zobaczyć pełny opis i powód odrzucenia.
              </p>
              <div className="mt-1">
                {m.wykluczoneDodatkiAutomatyczne.map((order) => (
                  <LogistykPdfOrderRow key={documentOrderKey(order)} order={order} variant="rejected" />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {m.zleceniaReczneDoRozliczenia.length > 0 && (
        <div className="mt-3 border-t border-line/60 pt-2">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-dim">Dopisane ręcznie</p>
          <div className="divide-y divide-line/40">
            {m.zleceniaReczneDoRozliczenia.map((z) => (
              <div key={z.id} className="flex items-center justify-between gap-2 py-1.5 text-[12px]">
                <span className="min-w-0 break-words text-ink">
                  <span className="tabular-nums">{ddmm(z.data)}</span> · {z.kierowca}{" "}
                  {z.plate && <span className="text-dim">({z.plate})</span>}
                  {z.opis ? <span className="text-dim"> · {z.opis}</span> : null}
                </span>
                <span className="shrink-0 tabular-nums font-bold text-white">{formatZl(z.wartoscNetto)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function Wiersz({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="text-dim">{label}</span>
      <span className="shrink-0 tabular-nums font-bold text-white">{formatZl(value)}</span>
    </div>
  );
}
