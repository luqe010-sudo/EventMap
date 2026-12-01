# Event Engine 2.0 — audyt, zmiany i plan (2026-11-30)

Cel: liczba poprawnych, unikalnych, przyszłych wydarzeń i ruch organiczny, nie liczba zadań. Ten dokument opisuje, co zmierzono, co zmieniono w kodzie, jak to sprawdzono i co zostaje.

## 1. Audyt — stan zmierzony na kopii bazy (30.11.2026, ok. 14:00)

| Wskaźnik | Brief | Zmierzone |
|---|---:|---:|
| Źródła w rejestrze | ~4400 | 4405 |
| Aktywne | 63 | 66 (33 schema.org, 27 API kalendarza WP, 4 ICS, 2 AI) |
| `no_integration` | 917 | 964 (918 z powodem „brak kanału ICS/JSON-LD/RSS”) |
| Z autopublikacją | ~20 | 23 |
| Zatwierdzone, czekają na integrację | — | 254 (249 zadań `integration.activate` w kolejce, prawie wszystkie z decyzji AI) |
| Odkryte, niesprawdzone | — | 2045 |
| Wydarzenia czekające na pinezkę / miasto | 198 | 147 `needs_geo` + 53 `needs_city` |
| W moderacji | 103 | 121 |
| Publikacje dziennie (27–30.11) | — | 121, 156, 7, 53 |

**Rzeczywiste wąskie gardła (w kolejności wpływu):**

1. **Ekstrakcja tylko z danych strukturalnych.** Próbka 130 losowych źródeł `no_integration` z podstawą prawną: **72 (55%) to WordPress, 66 z publicznym REST API**, tylko 3 z wtyczką Tribe (już obsługiwaną; sonda jej nie wykrywała, bo patrzyła na HTML strony głównej). Kolejne strony mają własne typy wpisów (`events`, `spektakl`, `kalendarium`, `sp_event`, `wydarzenia`) albo kategorie „wydarzenia”. ~22 strony mają w HTML listę z ≥5 datami. 30 nie miało linku do sekcji wydarzeń na stronie głównej, a sonda często wybierała złe podstrony („program czyste powietrze”, „usuwanie azbestu”).
2. **Decyzje AI zamieniały się w `no_integration`.** AI zatwierdza strony bez kanału strukturalnego (tak je wybrano), więc prawie każda zgoda kończyła się brakiem kanału; dalej szły tylko do odczytu przez AI (2 źródła / 30 min, zawsze moderacja).
3. **Geokodowanie blokowało poprawne wydarzenia** — wymagana była dokładna pinezka; nazwy sal („…, ul. Grodzka 5a – sala medialabowa, II piętro”), brak adresu, miasto jako kod pocztowy („33-100”), powiat albo puste pole.
4. **Autopublikacja:** sztywne „≥5 wydarzeń”; 18 wydarzeń karolinka.art.pl z wynikiem 0,98 czekało w moderacji. „00:00” traktowane jako godzina (kara 0,25) zamiast braku godziny.
5. **Rejestr:** web.archive.org było aktywnym źródłem ICS (L5); powielone domeny.
6. **Odkrywanie bez względu na zator:** 40 sond co 15 min niezależnie od 249 źródeł czekających na integrację.

## 2. Co zmieniono

### Ekstrakcja (Etap 2)
- `extract/dom.ts` — lekki, tolerancyjny parser HTML (bez nowych zależności).
- `extract/pldate.ts` — polskie daty: słowne, numeryczne, ISO, rzymskie miesiące, zakresy w miesiącu i między miesiącami, godziny („godz. 18:00”, „/ 18.00”). Daty z etykietą publikacji odrzucane; data bez roku tylko w oknie 120 dni (krótsze okno = mniej „zeszłorocznych” newsów).
- `extract/html.ts` — odczyt listy (powtarzalny blok kart/wierszy, każde wydarzenie w granicach własnego kontenera, pomijanie menu/stopek/tekstu „sr-only”) i strony szczegółów (etykiety „Data:”, „Miejsce:”, `<time>` bez klasy publikacji, data w tytule albo jedyna data w treści; kilka dat bez etykiety = odrzucenie).
- **Potwierdzanie:** wydarzenie z listy z własną podstroną czeka (`awaiting_confirmation`, maks. 2 doby), aż strona szczegółów potwierdzi ten sam dzień i tytuł; potwierdzenie dokłada godzinę, miejsce i cenę. Niezgodność = wydarzenie się nie publikuje (metryka `html_detail_mismatch`).
- `extract/wordpress.ts` + aktywacja: `/wp-json/` → Tribe (strukturalnie) → typy wpisów wydarzeń → kategorie wydarzeń; z API bierzemy tylko link i tytuł, datę czyta odczyt strony szczegółów. RSS korzysta teraz z tego samego odczytu stron szczegółów.
- `integration.activate`: po kanałach strukturalnych próbuje WordPress, potem do 5 stron listy (budżet 14 pobrań na źródło). `integration.reprocess` co 30 min ponawia źródła `no_integration` (raz na wersję ekstraktora), najcenniejsze najpierw, 20% na eksplorację.
- Sonda: lepszy wybór stron listy (wykluczenia stron urzędowych, więcej słów kluczowych).

### Legalność
- Reguła L5 w zatwierdzonym brzmieniu wymienia kanały (ICS, RSS, schema.org, API kalendarza WP). **Odczyt HTML dla L5 czeka na decyzję właściciela** (`owner_policy/html_l5`, kolejka decyzji). L4, L6 i decyzje per źródło (L1) nie wymieniają kanałów — tam HTML mieści się w podstawie. AI nie rozstrzyga polityk właściciela.
- Archiwa internetowe (web.archive.org, archive.ph…) zablokowane jako źródła (`maintenance.registry_cleanup`, rekordy wycofywane archiwizacją).
- Bez zmian: robots.txt, TDM, zakazy w regulaminach, lista zablokowanych domen, tylko fakty, brak zdjęć.

### Geokodowanie (Etap 1)
- Lokalna baza obiektów `venues` (SQLite, migracja v3): nazwa, nazwa bez sali, ulica; zasilana lokalizacjami serwisu (odczyt publiczny, raz na dobę na miasto), trafieniami geokodera i współrzędnymi źródeł w promieniu miasta. Kolejne wydarzenia w tym samym obiekcie nie pytają Nominatim.
- Ulica wyciągana z nazwy miejsca; nazwa bez „sala …, piętro” do geokodera.
- Miasto: kod pocztowy / powiat / puste → miejscowość źródła (np. „Gmina Siechnice” → Siechnice); nowe miasto weryfikowane już od 1 wydarzenia (było 3).
- **Brak pewnej pinezki = publikacja bez współrzędnych** (`pin = none`, mała kara 0,05). UI już to obsługuje: wydarzenie na listach i stronach miasta, bez znacznika na mapie i bez udziału w filtrze promienia. Środek miasta nigdy nie jest pinezką. Ograniczenie zgłoszone niżej.
- Źródło-obiekt (teatr, dom kultury) bez miejsca w danych → siedziba jako miejsce, z flagą `venueAssumed` i karą 0,15 (moderacja).
- `geo.reprocess_stuck` co 6 h ponawia `needs_geo`, `needs_city`, `awaiting_confirmation`.

### Jakość i autopublikacja
- Rozdzielone oceny: podstawa prawna (`legal_rule`), pewność parsera (metoda + `evidence`), jakość (`quality_score`), potencjał wydarzenia (EOS), potencjał źródła (SOS).
- „00:00” bez końca → wydarzenie całodniowe (sama data), nie fałszywa północ.
- Kary: brak adresu 0,10 (0,03 gdy jest pinezka), brak pinezki 0,05, HTML bez potwierdzenia 0,15, rok wywnioskowany 0,05, miejsce przyjęte 0,15, HTML bazowo 0,05.
- Autopublikacja źródeł zależna od kanału (opis w `AGENTS.md`, niezmiennik 5); HTML tylko z polityką `html_autopublish` (decyzja właściciela).

### Growth Intelligence (Etap 3)
- `growth.ts`: EOS 0–100 (wagi z briefu, konfigurowalne w panelu), SOS 0–100; każdy wynik ma `signals` i poziom pewności. Bez danych analitycznych pewność jest „niska (heurystyka)”; sygnał mierzony: to samo wydarzenie w innych źródłach, liczba nadchodzących wydarzeń w mieście (serwis).
- Wpięcie w kolejki: priorytet źródeł (`growth.score` co godzinę), kolejność crawlingu, ponownej integracji, sondowania i publikacji przy limicie dziennym. Eksploracja 20%. Odwołania (`publish.cancel`) zawsze z wysokim priorytetem.
- Dynamiczny przydział: sondowanie nowych domen 40 → 15 → 5 na turę, gdy w kolejce integracji czeka >100 / >400 źródeł.
- Panel: zakładka **„Wartość i wzrost”** (`GET /api/growth`): nowe publikacje dziś/7/30 dni osobno od aktualizacji, duplikatów i awansów z moderacji, skuteczność integracji/ekstrakcji, % autopublikacji, koszt 1000 wydarzeń, wąskie gardła, rankingi (wydarzenia, źródła, czekające źródła, kategorie, miasta), uzasadnienia ocen, formularz wag. Ruch organiczny pokazywany tylko zmierzony.

## 3. Weryfikacja

- `npm test`: 72 pliki, 767 testów (nowe: `engine/test/html-extract.test.ts`, `engine/test/engine2.test.ts` — w tym przebieg end-to-end aktywacja HTML → lista → potwierdzenie → blokada L5); typecheck czysty.
- Próbka 130 stron: ekstraktor listy znalazł wydarzenia na 7 z ~100 pobranych stron listy już przy pierwszej, złej podstronie z sondy (np. TCK 7, MDK Stalowa Wola 15 z godzinami, MNK 30, Cavatina Hall 170).
- Test kontrolowany na kopii bazy (bez zapisu do Supabase): wyniki w `STATE.md`.

## 4. Kryteria sukcesu — jak mierzyć

Panel „Wartość i wzrost” i `metrics_daily`: `integration_html`, `integration_wp_posts`, `html_confirmed`, `html_detail_mismatch`, `geo_no_pin`, nowe publikacje vs. awanse vs. aktualizacje. Porównanie przed/po: skuteczność integracji (aktywne / sprawdzone), publikacje dziennie, odsetek moderacji, wydarzenia bez pinezki, koszt (AI = 0 zł przy Codex).

## 5. Decyzje i dostępy właściciela

1. **`owner_policy/html_l5`** — odczyt HTML dla ok. 350 źródeł L5 (kolejka decyzji w panelu).
2. **`owner_policy/html_autopublish`** — autopublikacja potwierdzonych wydarzeń z HTML po okresie próbnym (bez tej zgody idą do moderacji, której właściciel nie ma czasu robić).
3. **Search Console w silniku** — klucz konta serwisowego (rola Restricted) istnieje lokalnie; podłączenie wymaga zgody, bo silnik pobierałby dane zewnętrznego konta. GA4: brak dostępu.
4. **Pinezka przybliżona** — `locations` nie ma pola precyzji. Dziś wydarzenie bez pewnej pinezki nie ma znacznika na mapie. Pokazanie „przybliżonego” znacznika wymagałoby nowej kolumny w Supabase (migracja do zatwierdzenia) i zmiany UI.

## 6. Następne kroki (Etap 4)

- AI Parser Builder: deklaratywne konfiguracje parsera (selektory + reguły) w JSON, wersjonowane w SQLite, z testami regresji i rollbackiem; AI tylko proponuje konfigurację, kod ją waliduje i uruchamia w trybie próbnym.
- Adaptery CMS rozpoznawane po stopce/generatorze (Joomla iCagenda/JEvents, popularne CMS-y gmin: „strona-NNNN-…html”, „/asp/kalendarz”), na podstawie metryk `no_channel`.
- Integracja Search Console (pkt 5.3) → EOS z pomiarem zamiast heurystyki.
- Lokalny gazeter TERYT/SIMC (z Wikidata, CC0) zamiast Nominatim do weryfikacji miejscowości.
