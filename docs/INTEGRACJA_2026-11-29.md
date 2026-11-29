# Integracja rozliczeń i dostępu kierowców

Gałąź lokalna: `codex/integracja-zabezpieczen-20261129`. Punktem wyjścia jest
oczyszczona historia produkcji oraz przygotowane na niej wydanie dostępu 015.
Oryginalny, niezacommitowany katalog pracy pozostaje nietknięty.

## Rozstrzygnięcia

- Zapis rozliczenia weryfikuje administratora, workspace, rewizję, autorstwo
  i odbiorców, a następnie zamknięte miesiące, faktury i dziennik przelewów.
- Zmiana stanu oczekującego tankowania lub zgłoszenia Żeni wymaga komendy
  decyzji. Transakcja 016 zapisuje dane, historię i powiadomienie; push
  następuje dopiero po potwierdzonym zapisie, bez drugiego wpisu.
- Rozliczenie logistyka rozróżnia kwotę należną od prognozy. Wylogowanie
  zachowuje mechanizm produkcyjny; pełne finanse nie trafiają do localStorage.
- Konta kierowców mają osobne powiązania, zdjęcia, wypłaty i wiadomości.
  Domyślne przypisanie do Żeni ani nazwisko nie zastępują powiązania.
- Prywatna faktura testowa, jej transkrypcja, zdjęcia i powiązane lokalne
  scenariusze nie należą do publicznego wydania.

## Stan produkcji

Weryfikacja katalogu produkcyjnego 29 listopada: brak kolumn
`drivers.app_driver_id`, `notifications_log.recipient_profile_id`,
`push_subscriptions.ownership_verified` oraz funkcji
`register_owned_push_subscription` i `commit_driver_decision`.
Nie wdrożono aplikacji, nie zmieniono danych ani schematu produkcji.

Najpierw [procedura 015/016](../supabase/RELEASE-015.md): potwierdzona kopia
do odtworzenia, okno serwisowe, kontrola ról i oddzielnych przypisań.
Po zmianie bazy należy ponowić `npm run check:release-schema`, wykonać
kontrole SQL, a następnie sprawdzić docelowe wdrożenie oraz oba konta.
Sam pozytywny odczyt katalogu nie dowodzi poprawności uprawnień.
