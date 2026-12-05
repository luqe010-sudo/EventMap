# Otwarte i partnerskie bazy wydarzeń — przegląd (2026-12-05)

Status: rozpoznanie z 2026-12-05. Tego samego dnia właściciel odpowiedział „Tak, zaczynaj” i powstał adapter **„Odkryj kulturę”** (`engine/src/extract/odkryj-kulture.ts`, integracja `mkidn_csv`). Od 16:02 adapter działa na żywo: L6, 479 wydarzeń, szczegóły w STATE.md. **PIK Wrocław odpadł**, powody niżej. Pytanie właściciela: „Czy możesz znaleźć portale, które udostępniają swoje bazy wydarzeń za darmo do wykorzystania, i podpiąć się do nich? Np. informacja-lokalna.pl, Planer IKM, Ticketmaster, kupbilecik i inne.”

Strony czytano przez narzędzie WebFetch (infrastruktura Anthropic), a nie z komputera właściciela ani z silnika. To nie jest porada prawna. Ramy prawne (prawo producenta bazy danych, regulamin, TDM) opisuje [ticket-portals.md](ticket-portals.md).

## Wynik w skrócie

| Źródło | Dostęp maszynowy | Licencja / warunki | Ocena |
|---|---|---|---|
| **informacja-lokalna.pl** | Tak: JSON `/api/v1/wydarzenia/?miasto=<slug>` (50 na stronę, parametry `kiedy`, `klimat`, `q`, `strona`), ICS `/kalendarz/<miasto>.ics` (do 100 wydarzeń), `/miasto/<miasto>.json`, serwer MCP `/mcp`. Bez klucza, limit 120 żądań/min ([/dla-agentow/](https://informacja-lokalna.pl/dla-agentow/)) | **Brak licencji na dane wydarzeń.** Serwis jest agregatorem i korzysta m.in. „z katalogów biletowych” ([/zasady/](https://informacja-lokalna.pl/zasady/)). Operator to sama marka, bez nazwy firmy ([/wydawca/](https://informacja-lokalna.pl/wydawca/)). robots.txt pozwala | Konkurencyjny agregator, czyli kategoria L0. Techniczna dostępność to nie licencja. Rekomendacja: nie publikować z niego. Najwyżej źródło **tropów** (adres organizatora), po decyzji właściciela i po pisemnej zgodzie operatora |
| **Planer (IKM / Metropolia GGS)** | Kiedyś REST API, XML i RSS ([jak dołączyć](https://metropoliagdansk.pl/otwartabaza/planer/jak-dolaczyc-do-planera/)), wyłącznie woj. pomorskie | Regulamin (PDF) niedostępny | **Martwy**: ostatni wpis z 07.2019, `planer.info.pl` przekierowuje do sklepu z domenami, `otwartabaza.pl` nie istnieje |
| **Ticketmaster** | Discovery API v2, darmowy klucz samoobsługowy, 5000 wywołań/dobę, 2–5 żądań/s ([getting started](https://developer.ticketmaster.com/products-and-docs/apis/getting-started/)) | Treść należy do organizatorów i Ticketmastera. Przechowywanie tylko „for reasonable periods”, usunięcie na żądanie w 24 h, zakaz zastępowania ich serwisu, zakaz przychodu z API poza programem afiliacyjnym (Impact; Polska jest na liście rynków) ([terms](https://developer.ticketmaster.com/support/terms-of-use/), [FAQ](https://developer.ticketmaster.com/support/faq/)) | Jedyny portal biletowy z oficjalnym, darmowym API. **Nie wiadomo, czy `countryCode=PL` zwraca wydarzenia**: dokumentacja nie wymienia Polski, trzeba to sprawdzić kluczem. Feed (Discovery Feed) tylko dla zatwierdzonych partnerów |
| **KupBilecik** | Brak publicznego API i feedu. Jest program partnerski dla stron WWW, a warunki są „negocjowane indywidualnie” ([rejestracja partnera](https://www.kupbilecik.pl/pl/partners/register)) | Regulamin jest w PDF ([/pl/rules](https://www.kupbilecik.pl/pl/rules)), nie został przeczytany | Tylko droga mailowa przez program partnerski |
| **MKiDN „Odkryj kulturę”** — adapter `mkidn_csv` | Wyszukiwarka wydarzeń z całej Polski (od 18.11.2025, [ogłoszenie](https://www.gov.pl/web/kultura/odkryj-kulture--nowa-wyszukiwarka-wydarzen-kulturalnych-z-calej-polski)). Na stronie jest przycisk „Pobierz dane do pliku” i osadzony plik CSV (`;`) z polami: nazwa, data od/do, godzina, miejscowość, województwo, opis, www, organizator, grupa docelowa ([strona](https://www.gov.pl/web/kultura/odkryj-kulture)) | Sektor publiczny (ISP). Stopka gov.pl: teksty na CC BY-SA 4.0. Licencji dla samego zbioru nie potwierdzono | **Najlepszy kandydat** (L6, ogólnopolski). Do sprawdzenia: stały adres pliku, liczba wierszy i częstotliwość aktualizacji. Opisów nie publikujemy, tylko fakty |
| **PIK Wrocław** | `https://pik.wroclaw.pl/wp-json/pik-kalendarz/v1/events?from=…&to=…` (zgodnie z kodem [wydarzenia-wroclaw](https://github.com/Woland-IT/wydarzenia-wroclaw)). Test zwrócił 429 | [robots.txt](https://pik.wroclaw.pl/robots.txt) zabrania `/wp-json/` dla `*` i botów AI (pozwala tylko wyszukiwarkom). Operator to „Grupa medialna PIK PLUS”, nie miasto | **Odrzucony**: L2 robots i brak podstawy L6. Adaptera nie ma |
| **Karnet (Krakowskie Biuro Festiwalowe)** | Brak widocznego kanału ([karnet.krakowculture.pl](https://karnet.krakowculture.pl/)) | Nieznane | Instytucja miejska. Odczyt HTML przez AI `decide`/L6, bez osobnej integracji |
| **Kultura w Zasięgu (KPCK, kujawsko-pomorskie)** | Brak kanału, ok. 1577 wydarzeń ([kalendarz](https://kulturawzasiegu.pl/kalendarz-wydarzen/)) | Nieznane | Jak Karnet |
| **POT polska.travel** | Brak kanału ([wydarzenia](https://www.polska.travel/wydarzenia/)), do sprawdzenia [RIT](https://rit.pot.gov.pl/) | Nieznane | Niski priorytet (tylko duże festiwale) |
| **Poznań / Warszawa / Gdańsk – otwarte dane** | Brak zbioru wydarzeń. Poznań ma w otwartych danych tylko warstwy przestrzenne (warunek: podanie źródła). api.um.warszawa.pl odrzucił połączenie, gdansk.pl/open-data zwraca 404 | — | `kultura.poznan.pl` jest już w rejestrze silnika (`no_integration`) |
| Eventbrite, Songkick, PredictHQ | Brak darmowego dostępu z wyszukiwaniem po kraju (wiedza ogólna, niesprawdzona w tej sesji) | — | Pominięte |

W rejestrze silnika (kopia `engine-2026-12-05T12-32-06.sqlite`, 4452 źródła) z tej listy jest tylko `kultura.poznan.pl`.

## Propozycja

1. **Zrobione (2026-12-05): adapter `Odkryj kulturę`.**
   - Robots.txt gov.pl to `Allow: /`, teksty serwisu są na CC BY-SA 4.0, a „korzystanie z materiałów urzędowych” nie wymaga zgody ([prawa autorskie](https://www.gov.pl/web/gov/prawa-autorskie)).
   - Pobieramy fakty. Opis jest tylko danymi roboczymi, a strona organizatora trafia do `noteLinkedSite`, więc organizatorzy z rejestru mogą sami zostać źródłami po własnej ocenie prawnej.
   - Kolumny z miejscem nie ma, więc miejscem jest siedziba organizatora (`venueAssumed`, kara 0,15).
   - Wiersze bez organizatora są pomijane, bo inaczej miejscem zostałoby ministerstwo.
   - Przebieg na żywo potwierdził osadzenie: obiekt `"sourceType":"FILE"` w skrypcie, CSV w RFC 4180 z CRLF w opisach.
   - `PIK Wrocław` odrzucony (robots.txt).
2. **Ticketmaster:** właściciel zakłada konto deweloperskie (silnik nie zakłada kont) i daje klucz jako sekret `ENGINE_TICKETMASTER_API_KEY` tylko w roli `worker`. Najpierw jedno ręczne zapytanie `countryCode=PL` mówi, czy w ogóle są dane. Potem integracja `partner_feed` według drogi 1+2 z [ticket-portals.md](ticket-portals.md): portal jako trop i potwierdzenie, publikacja od organizatora, limit udziału, wyjątek od L0 tylko dla API (L1 per portal).
3. **KupBilecik, eBilet, Going.:** zapytanie o feed partnerski wysyła właściciel. Droga jest taka sama jak dla Ticketmastera.
4. **informacja-lokalna.pl:** proponuję dopisać do `BLOCKED_DOMAINS` jako konkurencyjny agregator bez licencji, chyba że operator da pisemną zgodę na ponowne wykorzystanie.
5. **Planer:** pominąć.
