# Poprawki rozliczeń i porównanie bez zapisu

Punkt odniesienia do porównania: `5b7b14b5d66dc48fff220a4746df2532c618cf43` (wersja z zakupami w menu firmy i wyrównaniami wspólników). Nie ma migracji historii, automatycznego ponownego importu PDF ani zmiany reguł umowy Żeni. Kwoty rzeczywistej firmy nie są częścią repozytorium.

| Obszar audytu | Nowe zachowanie | Dowód |
|---|---|---|
| Faktury F1–F6 | Numer złamany na dwie linie, osobne decyzje /D i /I, kontrola sumy przed zapisem, identyfikacja przy podmianie PDF i zakres dodatków. Starsze premie zachowują źródło i VAT; przychód z faktury premiowanej Żeni nie zwiększa jego wypłaty. | [Testy obu ścieżek zapisu](../tests/invoice-integrity.test.cjs) |
| Podatki T1, T2, T4–T7 i dokumenty E1 | Korekty ze znakiem, aktywność miesiąca korekty, data z dokumentu, podatkowe kwoty paragonu i zgodność eksportu. Korekta nie oznacza zwrotu VAT na konto ani drugiej wypłaty kierowcy. | [Przypadki podatkowe](../tests/tax-corrections.test.cjs) |
| Zamknięcia T3 | Serwer utrwala kwoty, salda narastające i ustawienia podatków przy **nowym, jawnym zamknięciu**. Późniejszy miesiąc korzysta z zachowanego salda. Zapis wpływający na wynik wcześniejszego zamknięcia lub otwarcie kolejnego zamkniętego okresu wymaga odblokowania. Stare zamknięcia bez wyliczenia nie są uzupełniane w tle; panel je odróżnia. | [Blokada, ustawienia i saldo](../tests/closed-remittance.test.cjs), [kontrola serwerowa](../src/lib/closed-periods.ts) |
| Koszty i logistyka K1–K2, L1–L5 | Zerowy wpis leasingowy nie kasuje starej raty. Przy brakującej dopłacie za zlecenia znane kółka zachowują wartość. Jedna pozycja nie daje dwóch prowizji; odrębne zlecenia nie giną przez tę samą kwotę i dzień. Należność logistyka pozostaje oddzielona od zaksięgowanego kosztu. **Nie dodawać kosztu ponownie**, jeżeli został już ujęty. | [Koszty i prowizje](../tests/logistyk-ledger-regression.test.cjs) |
| Status płatności E2 | Upływ terminu może zmienić status wystawionej/wysłanej faktury na „opóźniona”, nie na „opłacona”. Termin nie zmienia podatku ani przelewów do właściciela. Zadanie pomija miesiące zamknięte; wcześniejszych statusów nie odwraca. | [Reguła terminu płatności](../src/lib/invoice-payment-status.ts) |

## Jak powtórzyć zestawienie

Narzucony punkt odniesienia wymaga lokalnego repozytorium z wymienionym wyżej commitem (nie tylko płytkiej kopii). Po nowym zamknięciu poprzednia należność przy odblokowaniu trafia do archiwum dostępnego w zakładce Podatki; formularz nie może przepisać tego archiwum.

1. Na kopii offline (plik JSON zawierający `miesiace` lub obiekt `data`): `node scripts/compare-owner-remittance.cjs --file <plik>`.
2. Na uprawnionym komputerze właściciela, wyłącznie odczyt: `node --env-file=<prywatny-plik-env> scripts/compare-owner-remittance.cjs --live-read-only`. Pobiera jeden obszar pracy przypisany do administratora PapiTrans, nie zapisuje kopii na dysku i nie wykonuje aktualizacji w bazie.
3. Opcjonalnie podać `--pdf-dir <lokalny-katalog>`. Odczyt obejmuje dokumenty pasujące do zapisanych importów, a nie losowe pliki PDF. Oprócz samej nazwy sprawdzane są numer wewnątrz PDF, suma kontrolna, historyczne filtry i zakres. Brak oryginału, sprzeczne kopie albo pozycja do weryfikacji nie są automatycznie rozstrzygane. Różnice liczone są tylko na kopii w pamięci.
4. `before` to wynik starego kodu na **tej samej wersji danych**, a nie rekonstrukcja rachunku bankowego w dniu zamknięcia. `after` to nowy kalkulator na pierwotnych zapisach. `afterConfirmedReimports` to symulacja z ponownie odczytanymi, dostępnymi dokumentami. `paid` to dziennik przelewów, nie stare pole „podatki opłacone”. Przyszłe miesiące wykazywać oddzielnie od sumy do bieżącego miesiąca.
5. Przed wdrożeniem lub korektą danych ponownie sprawdzić aktualną rewizję. Każdą historyczną fakturę wymagającą korekty uzgodnić indywidualnie. Opublikowanie kodu nie oznacza zgody na zmianę faktury lub wykonanie przelewu.

## Pliki w zestawie zmian (łącznie z raportem i testem wcześniejszego audytu)

- `docs/`: `AUDYT_SPOJNOSCI_ROZLICZEN_2026-11-29.md`, `NAPRAWA_ROZLICZEN_2026-11-29.md`.
- `scripts/`: `compare-owner-remittance.cjs`.
- `src/app/api/admin/driver-decision/`: `route.ts`.
- `src/app/api/admin/fleet/`: `route.ts`.
- `src/app/api/admin/recalculate-fuel/`: `route.ts`.
- `src/app/api/cron/auto-pay-invoices/`: `route.ts`.
- `src/app/api/driver/fuel/`: `route.ts`.
- `src/app/api/import-invoice/`: `route.ts`.
- `src/app/api/scan-receipt/`: `route.ts`.
- `src/app/api/workspace/[token]/`: `route.ts`.
- `src/components/`: `ImportModal.tsx`, `LogistykInvoicesPanel.tsx`, `LogistykPdfOrderRow.tsx`, `LogistykProwizja5Breakdown.tsx`, `LogistykView.tsx`, `PodatkiCard.tsx`, `WorkspaceView.tsx`.
- `src/components/admin-preview/`: `AdminPreview.tsx`, `PreviewDriver.tsx`.
- `src/components/admin/`: `CompanyTaxSummary.tsx`, `DriverWorkspace.tsx`, `RafalWorkCalendar.tsx`.
- `src/components/tabs/`: `KosztyTab.tsx`, `PodatkiDoZaplatyTab.tsx`, `PodsumowanieTab.tsx`, `RaportTab.tsx`, `UstawieniaTab.tsx`, `ZarobekTab.tsx`, `ZleceniaTab.tsx`.
- `src/hooks/`: `useWorkspace.ts`.
- `src/lib/`: `admin-preview.ts`, `business-logic.ts`, `closed-periods.ts`, `confirmed-month-locks.ts`, `fleet-commands.ts`, `fleet.ts`, `fuel-document-period.ts`, `income-tax-calculation.ts`, `income-tax-money.js`, `invoice-amounts.ts`, `invoice-import.ts`, `invoice-payment-status.ts`, `invoice-premium.ts`, `invoice-settlement.ts`, `invoice-table.ts`, `invoice-weeks.ts`, `logistyk-orders.ts`, `logistyk-rafal.ts`, `logistyk.ts`, `monthly-income-tax.ts`, `purchase-amounts.ts`, `tax.ts`, `taxGlossary.ts`, `types.ts`, `vat-settlement.ts`, `workspace-save.ts`.
- `tests/`: `closed-remittance.test.cjs`, `driver-access-approval.test.cjs`, `fleet.test.cjs`, `invoice-integrity.test.cjs`, `invoice-weeks.test.mjs`, `logistyk-ledger-regression.test.cjs`, `logistyk-rafal-profit.test.cjs`, `shared-invoice-drivers.test.cjs`, `shared-invoice-to-owner.test.cjs`, `tax-corrections.browser.cjs`, `tax-corrections.test.cjs`.
