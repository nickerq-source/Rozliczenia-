"use client";

// Zakładka Ustawienia (admin) — koszty/VAT, paliwo, sprzedaż, podatek dochodowy, zdrowotna.
// Każda zmiana trafia do audit logu.

import { KosztPayer, UstawieniaPodatkowe } from "@/lib/types";
import { Card, CardTitle } from "../ui/Card";
import { NumInput } from "../ui/NumInput";
import { logChange } from "@/lib/audit";
import { cn } from "@/lib/utils";
import { describeDivisionScale, isStandardDivisionScale, STANDARD_DIVISION_SCALE } from "@/lib/income-tax-calculation";

interface Props {
  ustawienia: UstawieniaPodatkowe;
  onUpdate: (patch: Partial<UstawieniaPodatkowe>) => void;
  token: string;
  userName: string;
}

export function UstawieniaTab({ ustawienia: u, onUpdate, token, userName }: Props) {
  function zmien(patch: Partial<UstawieniaPodatkowe>, opis: string) {
    onUpdate(patch);
    logChange({
      workspaceId: token,
      userName,
      action: "ustawienia_zmienione",
      entity: "settings",
      newValue: patch as Record<string, unknown>,
      description: `${userName} ${opis}`,
    });
  }

  function setDivisionScale() {
    if (u.incomeTaxScope === "company_division" && isStandardDivisionScale(u)) return;
    if (!window.confirm(`Zastosować skalę działu: ${describeDivisionScale(STANDARD_DIVISION_SCALE)} Bez kwoty wolnej. Zmiana zastąpi obecny próg i stawki w ustawieniach firmy.`)) return;
    zmien({ incomeTaxScope: "company_division", ...STANDARD_DIVISION_SCALE }, "ustawił skalę działu: 12% / 32%, próg 120 000 zł, bez kwoty wolnej");
  }

  const selectCls = "bg-input border border-line rounded-[10px] px-3 py-2 text-sm text-ink";
  const labelCls = "text-sm text-dim flex-1";
  const rowCls = "flex items-center gap-3 py-2 border-b border-line last:border-0";

  return (
    <div className="space-y-4">
      <p className="text-xs text-dim/70 px-1">
        Podatki są szacunkiem pomocniczym. Ostateczne rozliczenie potwierdza księgowa.
      </p>

      {/* ── KOSZTY ───────────────────────────────────────────────────────── */}
      <Card>
        <CardTitle>Koszty</CardTitle>
        <p className="text-xs text-dim mb-3">
          Domyślnie koszty wchodzą do rozliczeń podatkowych, dopóki przy koszcie nie ustawisz „brak dokumentu”.
        </p>
        <div className={rowCls}>
          <span className={labelCls}>Koszty domyślnie rozliczane podatkowo</span>
          <input
            type="checkbox"
            checked={u.defaultCostHasInvoice}
            onChange={(e) =>
              zmien({ defaultCostHasInvoice: e.target.checked }, `zmienił domyślne rozliczenie podatkowe kosztów na ${e.target.checked ? "tak" : "nie"}`)
            }
            className="accent-[#f5a524] w-4 h-4"
          />
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Tryb wpisywanej kwoty</span>
          <select
            value={u.defaultCostAmountMode}
            onChange={(e) =>
              zmien({ defaultCostAmountMode: e.target.value as "netto" | "brutto" }, `zmienił domyślny tryb kwoty kosztu na ${e.target.value}`)
            }
            className={selectCls}
          >
            <option value="brutto">brutto</option>
            <option value="netto">netto</option>
          </select>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Domyślny płatnik nowych kosztów</span>
          <select
            value={u.defaultPayer ?? "Firma"}
            onChange={(e) =>
              zmien({ defaultPayer: e.target.value as KosztPayer }, `zmienił domyślnego płatnika kosztów na ${e.target.value}`)
            }
            className={selectCls}
          >
            <option value="Firma">Firma</option>
            <option value="Artur">Artur</option>
            <option value="Damian">Damian</option>
          </select>
        </div>
        <p className="text-[11px] text-dim/60 mt-2">
          Stawkę VAT i odliczenie dobiera automatycznie AI dla każdego kosztu
          (gdy AI niedostępne — domyślnie 23%). Możesz je nadpisać ręcznie przy
          koszcie (przycisk „VAT”). Wyjątki stałe: ubezpieczenie = zw, opłaty = np.
        </p>
      </Card>

      {/* ── PALIWO ───────────────────────────────────────────────────────── */}
      <Card>
        <CardTitle>Paliwo</CardTitle>
        <div className={rowCls}>
          <span className={labelCls}>Odliczenie VAT od paliwa/AdBlue</span>
          <div className="flex gap-1">
            {[100, 50].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() =>
                  zmien({ fuelVatDeductionPercent: p }, `zmienił odliczenie VAT od paliwa na ${p}%`)
                }
                className={cn(
                  "px-3 py-1.5 rounded-lg text-sm font-bold border transition-colors",
                  u.fuelVatDeductionPercent === p
                    ? "bg-amber-brand text-amber-ink border-amber-brand"
                    : "border-line text-dim hover:text-ink"
                )}
              >
                {p}%
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* ── SPRZEDAŻ ─────────────────────────────────────────────────────── */}
      <Card>
        <CardTitle>Sprzedaż</CardTitle>
        <div className={rowCls}>
          <span className={labelCls}>Tryb kwot faktur sprzedaży</span>
          <select
            value={u.invoiceAmountMode}
            onChange={(e) =>
              zmien({ invoiceAmountMode: e.target.value as "netto" | "brutto" }, `zmienił tryb kwot sprzedaży na ${e.target.value}`)
            }
            className={selectCls}
          >
            <option value="netto">netto</option>
            <option value="brutto">brutto</option>
          </select>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Stawka VAT sprzedaży</span>
          <select
            value={u.defaultSalesVatRate}
            onChange={(e) =>
              zmien({ defaultSalesVatRate: Number(e.target.value) }, `zmienił stawkę VAT sprzedaży na ${Number(e.target.value) * 100}%`)
            }
            className={selectCls}
          >
            <option value={0.23}>23%</option>
            <option value={0.08}>8%</option>
            <option value={0}>0%</option>
          </select>
        </div>
      </Card>

      {/* ── PODATEK DOCHODOWY ────────────────────────────────────────────── */}
      <Card>
        <CardTitle>Podatek dochodowy</CardTitle>
        <div className={rowCls}>
          <span className={labelCls}>Forma opodatkowania</span>
          <div className="flex gap-1">
            {(["skala", "liniowy"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  if (u.taxForm === f) return;
                  zmien({ taxForm: f }, `zmienił formę opodatkowania: ${u.taxForm} → ${f}`);
                }}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-sm font-bold border transition-colors",
                  u.taxForm === f
                    ? "bg-amber-brand text-amber-ink border-amber-brand"
                    : "border-line text-dim hover:text-ink"
                )}
              >
                {f === "skala" ? "Skala (12/32%)" : "Liniowy (19%)"}
              </button>
            ))}
          </div>
        </div>

        {u.taxForm === "skala" ? (
          <>
            <div className="py-3 border-b border-line">
              <span className="mb-2 block text-sm text-dim">Zakres rozliczenia</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={setDivisionScale}
                  className={cn(
                    "min-h-11 rounded-lg border px-2 py-2 text-xs font-bold transition-colors",
                    u.incomeTaxScope === "company_division"
                      ? "border-amber-brand bg-amber-brand text-amber-ink"
                      : "border-line text-dim hover:text-ink"
                  )}
                >
                  Część tej samej firmy
                </button>
                <button
                  type="button"
                  onClick={() => zmien(
                    { incomeTaxScope: "standalone" },
                    "ustawił PapiTrans jako samodzielne rozliczenie podatkowe"
                  )}
                  className={cn(
                    "min-h-11 rounded-lg border px-2 py-2 text-xs font-bold transition-colors",
                    u.incomeTaxScope === "standalone"
                      ? "border-amber-brand bg-amber-brand text-amber-ink"
                      : "border-line text-dim hover:text-ink"
                  )}
                >
                  Samodzielne rozliczenie
                </button>
              </div>
            </div>

            {u.incomeTaxScope === "company_division" ? (
              <div className="my-3 rounded-xl border border-amber-brand/35 bg-amber-brand/10 p-3">
                <p className="text-xs font-bold text-amber-brand">
                  Podatek liczony od pierwszej złotówki
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-dim">
                  Bez kwoty wolnej i bez kwoty zmniejszającej: {describeDivisionScale(u)}{" "}
                  Kalkulator zmienia stawkę automatycznie i sumuje dane zapisane
                  w aplikacji od czerwca. Nie uwzględnia dochodu ze stycznia–maja
                  ani innych części firmy — te wartości potwierdź z księgową.
                </p>
                {!isStandardDivisionScale(u) && (
                  <button type="button" onClick={setDivisionScale} className="mt-2 min-h-11 text-sm font-bold text-amber-brand">
                    Przywróć skalę działu: 12% / 32%, próg 120 000 zł
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className={rowCls}>
                  <span className={labelCls}>Kwota wolna (rocznie)</span>
                  <div className="w-32">
                    <NumInput
                      value={u.taxFreeAmount}
                      onChange={(v) => zmien({ taxFreeAmount: v }, `zmienił kwotę wolną na ${v} zł`)}
                      className="!py-1.5 !text-sm"
                    />
                  </div>
                </div>
                <div className={rowCls}>
                  <span className={labelCls}>Próg podatkowy</span>
                  <div className="w-32">
                    <NumInput
                      value={u.firstTaxThreshold}
                      onChange={(v) => zmien({ firstTaxThreshold: v }, `zmienił próg podatkowy na ${v} zł`)}
                      className="!py-1.5 !text-sm"
                    />
                  </div>
                </div>
                <div className={rowCls}>
                  <span className={labelCls}>Stawki (do progu / powyżej)</span>
                  <span className="text-sm text-ink tabular-nums">
                    {u.firstTaxRate * 100}% / {u.secondTaxRate * 100}%
                  </span>
                </div>
                <div className={rowCls}>
                  <span className={labelCls}>Kwota zmniejszająca podatek</span>
                  <div className="w-32">
                    <NumInput
                      value={u.taxReducingAmount}
                      onChange={(v) => zmien({ taxReducingAmount: v }, `zmienił kwotę zmniejszającą na ${v} zł`)}
                      className="!py-1.5 !text-sm"
                    />
                  </div>
                </div>
              </>
            )}
          </>
        ) : (
          <div className={rowCls}>
            <span className={labelCls}>Stawka liniowa</span>
            <span className="text-sm text-ink tabular-nums">{u.linearTaxRate * 100}%</span>
          </div>
        )}
      </Card>

      {/* ── ZDROWOTNA ────────────────────────────────────────────────────── */}
      <Card>
        <CardTitle>Składka zdrowotna</CardTitle>
        <div className={rowCls}>
          <span className={labelCls}>Stawka (wg formy opodatkowania)</span>
          <span className="text-sm text-ink tabular-nums">
            {u.taxForm === "skala"
              ? `${(u.healthRateSkala * 100).toFixed(1)}% (skala)`
              : `${(u.healthRateLiniowy * 100).toFixed(1)}% (liniowy)`}
          </span>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Minimalna składka miesięczna</span>
          <div className="w-32">
            <NumInput
              value={u.healthMinMonthly}
              onChange={(v) => zmien({ healthMinMonthly: v }, `zmienił minimalną składkę zdrowotną na ${v} zł`)}
              className="!py-1.5 !text-sm"
            />
          </div>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Stosuj minimalną składkę</span>
          <input
            type="checkbox"
            checked={u.healthMinEnabled}
            onChange={(e) =>
              zmien({ healthMinEnabled: e.target.checked }, `${e.target.checked ? "włączył" : "wyłączył"} minimalną składkę zdrowotną`)
            }
            className="accent-[#f5a524] w-4 h-4"
          />
        </div>
      </Card>

      {/* ── WYNAGRODZENIE PRACOWNIKA (OFICJALNE) ─────────────────────────── */}
      <Card>
        <CardTitle>Wynagrodzenie pracownika (oficjalne)</CardTitle>
        <p className="text-xs text-dim mb-3">
          Stałe obciążenia poniżej są doliczane w każdym miesiącu, w którym
          kierowca ma wypłatę. Przełącznik określa dodatkowo, czy podatek firmy
          ma uwzględniać oficjalną kwotę z umowy zamiast całej wypłaty kierowcy.
        </p>
        <div className={rowCls}>
          <span className={labelCls}>Rozliczaj podatkowo wg umowy</span>
          <input
            type="checkbox"
            checked={u.pracownikOficjalnyEnabled}
            onChange={(e) =>
              zmien(
                { pracownikOficjalnyEnabled: e.target.checked },
                `${e.target.checked ? "włączył" : "wyłączył"} rozliczanie podatkowe wg oficjalnej pensji`
              )
            }
            className="accent-[#f5a524] w-4 h-4"
          />
        </div>
        <div className={rowCls}>
          <span className={labelCls}>Oficjalny brutto / mies. (umowa)</span>
          <div className="w-32">
            <NumInput
              value={u.pracownikBruttoMies}
              onChange={(v) => zmien({ pracownikBruttoMies: v }, `zmienił oficjalny brutto pracownika na ${v} zł`)}
              className="!py-1.5 !text-sm"
            />
          </div>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>
            Podatek dochodowy pracownika / mies.
            <span className="block text-[10px] text-dim/60">zaliczka odprowadzana za pracownika</span>
          </span>
          <div className="w-32">
            <NumInput
              value={u.pracownikPodatekDochodowyMies}
              onChange={(v) => zmien({ pracownikPodatekDochodowyMies: v }, `zmienił podatek dochodowy pracownika na ${v} zł`)}
              className="!py-1.5 !text-sm"
            />
          </div>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>
            Składka zdrowotna pracownika / mies.
            <span className="block text-[10px] text-dim/60">składka zdrowotna odprowadzana za pracownika</span>
          </span>
          <div className="w-32">
            <NumInput
              value={u.pracownikSkladkaZdrowotnaMies}
              onChange={(v) => zmien({ pracownikSkladkaZdrowotnaMies: v }, `zmienił składkę zdrowotną pracownika na ${v} zł`)}
              className="!py-1.5 !text-sm"
            />
          </div>
        </div>
        <div className={rowCls}>
          <span className={labelCls}>
            Pozostałe składki ZUS / mies.
            <span className="block text-[10px] text-dim/60">pozostałe składki odprowadzane za pracownika</span>
          </span>
          <div className="w-32">
            <NumInput
              value={u.pracownikPozostaleSkladkiZusMies}
              onChange={(v) => zmien({ pracownikPozostaleSkladkiZusMies: v }, `zmienił pozostałe składki ZUS pracownika na ${v} zł`)}
              className="!py-1.5 !text-sm"
            />
          </div>
        </div>
        <p className="text-[11px] text-dim/60 mt-2">
          Domyślnie: 107 zł + 120,30 zł + 165 zł = 392,30 zł miesięcznie.
          Kwoty są naliczane tylko wtedy, gdy w danym miesiącu występuje wypłata.
        </p>
      </Card>
    </div>
  );
}
