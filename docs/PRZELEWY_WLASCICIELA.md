# Podatki: rozliczenie działu transportu

Menu główne → Podatki. Domyślny widok dotyczy działu transportu, nie deklaracji całej firmy. „Poprzedni widok” otwiera dotychczasowe rozliczenie, listę opłaconych podatków i prognozę; zmiana widoku nie zapisuje żadnych danych.

- Naliczenie dla właściciela = VAT do zapłaty po przeniesieniu + rezerwa na dochodowy + dotychczasowa rezerwa na zdrowotną właściciela + zobowiązania obu kierowców. Wspólne źródło to `companyTaxLiabilities`; nie zmieniono stawek, minimalnej zdrowotnej ani podatków Żeni.
- Wynik z faktur pozostaje wspólnym wynikiem wykorzystywanym w raportach. Od faktur brutto odejmuje się wypłaty, zakupy brutto i pełne naliczenie. Sprzedaż netto jest informacyjna, nie jest drugim przychodem.
- „Odnotuj przelew” rejestruje wykonaną operację. Nie zleca przelewu w banku. Zarejestrowana kwota zmniejsza wyłącznie saldo do przekazania za wskazany miesiąc. Nadwyżka jest widoczna osobno. Znacznik „opłacono” i znacznik Alior na fakturze nie tworzą wpisów.
- Fajka „Przelano z Alior Banku na Nest Bank” zapisuje tylko pozostałą kwotę za wybrany miesiąc, z dzisiejszą datą w Polsce. Wcześniejsze wpłaty pozostają w historii. Stan wynika z kwot, więc po zwiększeniu naliczenia znów widać dopłatę. Cofnięcie fajki po potwierdzeniu dotyczy tylko jej wpisu; inne wpisy można cofnąć osobno w historii. Fajka nie zmienia statusu opłacenia podatków w poprzednim widoku.
- Wpis oraz jego cofnięcie zapisują autora i czas w historii miesiąca. Uprawnienie administratora i rewizja są sprawdzane po stronie serwera. Potwierdzone przelewy można notować również po zamknięciu miesiąca bez zmiany jego rozliczenia.
- Format jest dodatkiem do danych workspace, bez migracji tabel. Aby wyłączyć nowy interfejs, wystarczy wrócić do poprzedniego widoku. Nie trzeba usuwać przelewów ani odtwarzać bazy.

Bieżące faktury kosztowe (brutto, po korektach) są pod sprzedażą. Po rozwinięciu widać pozycje, nie liczbę dokumentów. Paragony, wydatki bez faktury i ujęta rata bez dokumentu są oddzielnie. Inwestycje odejmuje się dopiero od wyniku po podatkach. VAT do zapłaty, dochodowy, zdrowotna i zobowiązania kierowców są widoczne bez rozwijania szczegółów.

## Zmienione pliki

- Panel i nawigacja: `src/components/admin/TransportTaxPanel.tsx`, `src/components/tabs/PodatkiDoZaplatyTab.tsx`, `src/components/WorkspaceView.tsx`.
- Dane i zapis: `src/lib/types.ts`, `src/lib/owner-transfers.ts`, `src/app/api/admin/owner-transfers/route.ts`, `src/hooks/useWorkspace.ts`, `src/lib/workspace-save.ts`.
- Testy: `tests/owner-transfers.test.cjs`, `scripts/audit-financial-reports.cjs`, `scripts/test-admin-workspace-ui.cjs`.
