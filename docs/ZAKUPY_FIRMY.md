# Zakupy i leasing

W każdym miesiącu rata jest na liście „Zapisane zakupy i pozycje leasingu”. Numer wynika z numerowanej raty tej samej umowy (np. sierpień: 5., wrzesień: 6.). „Edytuj ratę” zmienia ten wpis, nie dodaje drugiego. Wpłata początkowa, inne umowy i ubezpieczenie nie dostają numeru tej raty. Starsza rata bez rozbicia VAT nie odlicza VAT przed zapisem danych z faktury; planowana rata w nieaktywnym miesiącu nie zwiększa sumy.

Menu główne → Koszty → Zakupy. Nowy zakup jest kosztem firmy, niezależnie od płatnika. Edycja starszego zakupu zachowuje jego przypisanie. Przepisanie dawnej miesięcznej raty zastępuje ją dokumentem, zamiast dodawać drugi koszt.

**Edycja kosztu:** w miesiącu zakupu wybierz przy istniejącym wpisie „Edytuj koszt”, popraw kwotę lub datę z dokumentu i wybierz „Zapisz zmiany”. Na przykład w grudniu możesz poprawić sierpień: wpis, VAT i koszt do podatku dochodowego pozostają w sierpniu. Sam dzień wykonania poprawki nie jest datą zakupu. Starszy wpis bez daty można poprawić kwotowo bez dopisywania fikcyjnej daty.

**Edycja leasingu:** wybierz miesiąc → „Edytuj ratę” → wpisz brutto → „Zapisz zmiany”. Tak samo działa dawne pole miesięczne: zapis zastępuje je jedną ratą na fakturze (domyślnie VAT 23%, odliczenie 100%). Anulowanie lub samo wyświetlenie nie zmienia podatków. We wcześniej zapisanych dokumentach pozostają ich stawki i wyjątki. Data płatności jest opcjonalna i nie przenosi kosztu ani VAT między miesiącami. „Dodaj leasing” / „Dodaj osobną ratę” służy wyłącznie do nowej opłaty. Ubezpieczenie zwolnione z VAT na tej samej fakturze jest osobnym kosztem, nie częścią brutto raty opodatkowanej.

Formularz działa na kopii roboczej. Ręczne wprowadzenie, aparat i galeria prowadzą do tego samego przycisku **Zapisz**. Odczyt zdjęcia jest opcjonalny. Potwierdzenie pojawia się po zapisie z kontrolą wersji. Anulowanie nie zmienia rozliczeń. Zamknięty miesiąc jest tylko do odczytu.

Podgląd korzysta z `rozbijWpis`, tak jak rozliczenie podatkowe. Wydatek brutto wpływa na wynik gotówkowy. VAT do odliczenia i koszt do podatku dochodowego zależą od dokumentu i ustawień odliczenia, nie od płatnika. Koszt do dochodowego to kwota pomniejszająca dochód, nie sam podatek.

Płatność firmy jest poza saldem 50/50. Prywatną płatność Artura lub Damiana można oznaczyć do rozliczenia ze wspólnikiem. Oznaczenie inwestycji zmienia sposób prezentacji wyniku, nie odlicza podatku drugi raz.

Testy: `npm test`, `npm run test:financial-reports`, scenariusze Playwright w `scripts/test-admin-workspace-ui.cjs` z opcjami `--cost-entry-only`, `--cost-edit-only`, `--lease-edit-only` oraz `--company-payer-only`.
