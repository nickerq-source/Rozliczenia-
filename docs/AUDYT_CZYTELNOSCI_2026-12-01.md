# Czytelność rozliczeń transportu, 1 grudnia 2026

Zakres: panel administratora (podsumowanie, raport, koszty, podatki i zlecenia), rozpiska logistyka oraz sprawdzenie znaczenia pozycji wypłaty Rafała. To przegląd opisów i prezentacji liczb, nie audyt prawa podatkowego, bazy produkcyjnej ani wszystkich ekranów kierowcy.

| Pytanie użytkownika | Co może wprowadzić w błąd | Rozwiązanie |
|---|---|---|
| Ile zostało z faktur? | „Realnie zostaje” brzmi jak stan rachunku. „Najlepszy miesiąc” porównywał wynik przed podatkami obok wyniku po podatkach. | Nazwać okres, dział i etap. W raporcie między wynikiem przed i po podatkach pokazać VAT, dochodowy i rezerwę zdrowotną. Zobowiązania kierowców są już w kosztach. |
| Ile mam przelać właścicielowi? | Kwota naliczona, przelew i ręczna fajka „opłacone” to trzy różne zdarzenia. | Pozostało = naliczenie za miesiąc minus odnotowane przelewy, nie mniej niż zero; nadwyżka osobno. Fajka w poprzednim widoku nie jest przelewem. |
| Dlaczego leasing jest taki wysoki? | Okres raportu sugerował liczbę rat; pojedynczy wydatek może być wpłatą początkową. | Jedna suma brutto, pod nią rozwijane wpisy według miesiąca z oryginalnym opisem. Wartość ze starego pola miesięcznego nie udaje zapłaconej faktury. |
| Czy znów potrącono pieniądze? | „Pracownik” nie wyjaśnia, którego kierowcy dotyczy kwota ani czy to podatek czy potrącenie z dniówki. | Nazwać kierowcę, rozdzielić wypłatę i zobowiązania umowne. Żadnej zmiany stawek i zasad naliczania. |
| Co dostał logistyk? | „Łącznie za auto” wygląda jak wynik samochodu. | Oddzielnie: wartość zleceń netto, prowizja, stały dodatek i suma dla logistyka. Prowizja to nie cała wartość zlecenia. Wynagrodzenie logistyka obniża wynik transportu, jeśli jest wpisane w kosztach. |
| Czemu składniki nie dają sumy? | Ujemną korektę zakupu obcinano do zera w szczegółach mimo poprawnej sumy w silniku. | Pokazać wartość ze znakiem. Test: −123 zł brutto przy pełnym odliczeniu 23% VAT daje −100 zł kosztu podatkowego, nie zero. |

### Wzorce porównawcze

- [ERPNext: raport przepływów](https://github.com/frappe/erpnext/blob/develop/erpnext/accounts/report/cash_flow/cash_flow.py) oddziela zmiany w okresie od salda otwarcia i zamknięcia oraz grupuje wiersze z sumą. W PapiTrans nie ma tutaj salda bankowego: pokazujemy wynik z faktur i rozbicie jego składników.
- [Actual Budget: przelewy między kontami](https://github.com/actualbudget/docs/blob/master/docs/transactions/transfers.md) odróżnia transfer od wydatku. W PapiTrans analogicznie oddzielamy odnotowanie przelewu właścicielowi od naliczenia podatków; nie kopiujemy zasad podatkowych ani algorytmów z tych projektów.

### Zmienione pliki

- Raport i źródła leasingu: `src/components/tabs/RaportTab.tsx`, `src/components/tabs/KosztyTab.tsx`, `src/lib/business-logic.ts`.
- Podsumowanie, podatki i podpowiedzi: `src/components/tabs/PodsumowanieTab.tsx`, `src/components/tabs/PodatkiDoZaplatyTab.tsx`, `src/components/PodatkiCard.tsx`, `src/components/admin/CompanyTaxSummary.tsx`, `src/components/admin/TransportTaxPanel.tsx`, `src/lib/taxGlossary.ts`.
- Zlecenia i panel logistyka: `src/components/tabs/ZleceniaTab.tsx`, `src/components/LogistykView.tsx`.
- Sprawdzenie: `tests/company-tax-presentation.test.cjs`, `scripts/audit-financial-reports.cjs`, `scripts/test-admin-workspace-ui.cjs --report-labels-only`. Scenariusze używają wyłącznie danych próbnych.

### Następny krok

Osobny przebieg dla statusów faktury: wystawienie dokumentu, zapłata od kontrahenta i przelanie środków na Alior to różne zdarzenia. Nie zmieniać statusów historycznych na podstawie samej etykiety. Przy ocenie kolejnych ekranów sprawdzać: czyja kwota, za jaki okres, brutto czy netto, naliczona czy zapłacona i czy jest już ujęta w sumie.
