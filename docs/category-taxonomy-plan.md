# Nowe kategorie i hasztagi — plan wdrożenia

Status 2026-12-04: **etap 0 na produkcji (PR #20, merge `c0af2e0`); etap 1 wykonany przez właściciela 2026-12-04 w Supabase SQL Editor; etap 2 zastosowany 2026-12-04 (1654 zmiany, raport `category-taxonomy-runs/2026-12-04-applied.json`); etap 3 — część publiczna na produkcji (PR #22), panele na gałęzi `claude/tag-panels-1b1b07` (SQL [`category-taxonomy-tag-write-policies.sql`](category-taxonomy-tag-write-policies.sql) wykonany przez właściciela 2026-12-04); etap 4 przed nami.** Decyzje z sekcji „Do potwierdzenia” zatwierdzone 2026-12-04 (punkty 1–3), czeka wynik inwentaryzacji. Właściciel zatwierdził model 2026-12-04:

- **kategoria** mówi, jakiego rodzaju jest wydarzenie, i każde wydarzenie ma dokładnie jedną (`events.category_id`);
- **odbiorcy, cel, sezon, miejsce i gatunek** są tagami (`tags`, `event_tags`) pokazywanymi na stronie jak hasztagi (`#DlaDzieci`).

Lista kategorii powstała z porównania trzech propozycji (Claude, Gemini, ChatGPT). Plan nie tworzy nowych tabel i nie zmienia kolumn, korzysta z istniejących `categories.parent_id`, `tags` i `event_tags`.

Pliki:

- [inwentaryzacja](category-taxonomy-inventory.sql) — tylko odczyt, uruchomić przed wszystkim innym;
- [migracja etapu 1](category-taxonomy-proposal.sql) — jedna transakcja, preflight i post-check;
- [rollback etapu 1](category-taxonomy-rollback.sql);
- [sprzątanie, etap 4](category-taxonomy-cleanup-proposal.sql) — z rollbackiem w komentarzu na końcu;
- [polityki zapisu tagów, etap 3 punkt 7](category-taxonomy-tag-write-policies.sql) — jeden blok `DO`, rollback w komentarzu;
- [rozszerzenie słownika hasztagów](hashtags-expansion-proposal.sql) i [jego rollback](hashtags-expansion-rollback.sql) — jeden blok `DO` każdy.

## Stan na 2026-12-04

Odczyt publicznym kluczem (tylko opublikowane, publiczne, nieanulowane):

| Kategoria (slug) | Nazwa | Publiczne | Nadchodzące |
|---|---|---:|---:|
| `koncerty` | Koncerty | 1008 | 601 |
| `kultura` | Kultura | 903 | 646 |
| `rodzinne` | Rodzinne (w UI „Dla dzieci”) | 302 | 228 |
| `inne` | Inne | 245 | 231 |
| `targi` | Targi | 115 | 84 |
| `imprezy` | Imprezy | 85 | 57 |
| `sport` | Sport | 98 | 65 |
| `stand-up` | Stand-Up | 50 | 45 |
| `kabaret` | Kabaret | 48 | 43 |
| `festiwale` | Festiwale | 62 | 21 |
| `mecze` | Mecze | 31 | 21 |
| `charytatywne` | Charytatywne | 26 | 21 |
| `motoryzacja` | Motoryzacja | 16 | 12 |
| `dozynki` | Dozynki | 2 | 0 |
| `festyny` | Festyny | 0 | 0 |

Wnioski:

- **Kultura** (646 nadchodzących) i **Inne** (231) to razem prawie 40% oferty, a nie mówią użytkownikowi nic konkretnego. Najwięcej da ich rozbicie na nowe kategorie.
- **Festyny** są puste, bo Event Engine kieruje festyny, dożynki i pikniki do „Imprez” (`engine/src/quality.ts`, reguła `imprezy`).
- Tabela `tags` jest dla klienta anonimowego pusta. Czy jest pusta naprawdę, czy blokuje ją RLS, pokaże inwentaryzacja.
- Liczb dla szkiców i wydarzeń w moderacji nie widać publicznym kluczem. Też pokaże je inwentaryzacja.

## Docelowe kategorie

Zachowane kategorie trzymają dotychczasowe slugi, więc ich adresy się nie zmieniają.

| Slug | Nazwa | Skąd | Co obejmuje |
|---|---|---|---|
| `koncerty` | Koncerty | bez zmian | muzyka na żywo, recitale, filharmonie |
| `festiwale` | Festiwale | bez zmian | wielodniowe, wielu wykonawców, dowolny temat |
| `imprezy` | Imprezy klubowe | nowa nazwa | kluby, DJ, dyskoteki, potańcówki, bale, sylwester |
| `teatr` | Teatr i spektakle | nowa | teatr, opera, balet, musical, teatrzyki dla dzieci |
| `stand-up` | Stand-up i kabaret | + `kabaret` | stand-up, kabaret, impro |
| `wystawy` | Wystawy i sztuka | nowa | wystawy, wernisaże, muzea, oprowadzania |
| `kino` | Kino i film | nowa | seanse, kino plenerowe, przeglądy, maratony |
| `warsztaty` | Warsztaty i edukacja | nowa | warsztaty, wykłady, spotkania autorskie, konkursy |
| `sport` | Sport | + `mecze` | mecze, biegi, turnieje, zawody (z wynikami) |
| `turystyka` | Turystyka i rekreacja | nowa | wycieczki, spacery z przewodnikiem, rajdy, spływy (bez rywalizacji) |
| `festyny` | Festyny i pikniki | nowa nazwa, + `dozynki` | dni miasta, dożynki, pikniki, odpusty, mikołajki plenerowe |
| `targi` | Targi i jarmarki | nowa nazwa | targi, jarmarki, kiermasze, giełdy |
| `kulinaria` | Kulinaria | nowa | food trucki, degustacje, festiwale smaków |
| `gry` | Gry i konwenty | nowa | planszówki, e-sport, konwenty fantastyki |
| `motoryzacja` | Motoryzacja | bez zmian | zloty, pokazy, rajdy samochodowe |
| `inne` | Inne | bez zmian | tylko gdy nic nie pasuje |
| `kultura` | Kultura | staje się nadrzędna | nie ma własnych wydarzeń; `/kultura` pokazuje teatr, wystawy, kino i warsztaty |

**Znikają:** `kabaret`, `mecze`, `dozynki` (etap 1, połączone) oraz `rodzinne`, `charytatywne` (etap 4, zostają jako tagi).

**Reguły pierwszeństwa** (dla organizatorów, Event Engine i skryptu reklasyfikacji):

1. Festiwale tylko dla wydarzeń wielodniowych z wieloma wykonawcami. Jednodniowy zlot food trucków to Kulinaria, przegląd filmów to Kino.
2. Sport to rywalizacja z wynikami. Rekreacja bez wyników to Turystyka.
3. Spektakl dla dzieci to Teatr z tagiem `#DlaDzieci`. Odbiorcy nigdy nie decydują o kategorii.
4. Charytatywny koncert to Koncerty z tagiem `#Charytatywne`.

## Hasztagi

Tagi tworzy tylko admin. Organizator wybiera z listy (najwyżej 5) i może zaproponować nowy. Event Engine przypisuje tylko tagi z listy. Swobodne wpisywanie hasztagów odpada, bo po kilku tygodniach daje duplikaty (`#dladzieci`, `#dla_dzieci`, `#rodzinne`) i rozbija filtry.

Etap 1 zakłada 24 tagi:

| Grupa | Tagi (slug) |
|---|---|
| Dla kogo | `dla-dzieci`, `rodzinne`, `dla-mlodziezy`, `dla-seniorow`, `dla-par`, `z-psem` |
| Miejsce | `plener`, `pod-dachem` |
| Cel i sezon | `charytatywne`, `wosp`, `dozynki` |
| Forma w połączonej kategorii | `kabaret`, `mecze` |
| Gatunek i temat | `jazz`, `rock`, `metal`, `rap`, `muzyka-klasyczna`, `disco-polo`, `elektronika`, `folk`, `koledy`, `planszowki`, `food-trucki` |

Slugi grup „Dla kogo” i „Miejsce” odpowiadają etykietom, które już czyta `engine/src/event-classification.ts` (np. `dla-dzieci` → „dla dzieci” → odbiorca `children`). Zapisany tag od razu wzmacnia więc obecne odkrywanie i rekomendacje.

Tabela `tags` nie ma kolumny na grupę. Grupy trzyma kod (`lib/event-tags.ts`, etap 3). Kolumnę można dodać później osobną migracją, jeśli lista urośnie.

**Hasztagi wyliczane, nie zapisywane:**

- `#Bezpłatne` z ceny (`isFreeEvent()`);
- sezonowe (`#Święta`, `#Sylwester`, `#Mikołajki`, `#NocMuzeów`…) z `lib/seasons.ts`.

Na stronie pokazuje się suma tagów zapisanych i wyliczonych.

### Rozszerzenie słownika hasztagów (2026-12-04)

Na prośbę właściciela (lista grup: charakter, odbiorcy, dostępność, zainteresowania, aktywności, okazje) słownik urósł z 24 do 80 tagów. Kod: `TAG_DEFINITIONS` w `lib/event-tags.ts`; SQL: [`hashtags-expansion-proposal.sql`](hashtags-expansion-proposal.sql) (**do wykonania ręcznie**, rollback w [`hashtags-expansion-rollback.sql`](hashtags-expansion-rollback.sql)).

| Grupa (w kodzie) | Nowe tagi (slug) |
|---|---|
| Dla kogo (`audience`) | `dla-maluchow`, `dla-studentow`, `dla-doroslych`, `dla-singli` |
| Okazje i cel (`occasion`) | `ferie-zimowe`, `walentynki`, `dzien-kobiet`, `wielkanoc`, `noc-muzeow`, `dzien-matki`, `dzien-dziecka`, `dzien-ojca`, `wakacje`, `dni-miasta`, `halloween`, `swieto-niepodleglosci`, `andrzejki`, `boze-narodzenie` |
| Muzyka (`music`) | `blues`, `muzyka-filmowa`, `szanty`, `muzyka-na-zywo` |
| Zainteresowania (`interest`) | `kuchnia-regionalna`, `degustacje`, `rekodzielo`, `folklor`, `historia`, `rekonstrukcje`, `ksiazki`, `fotografia`, `taniec`, `moda`, `nauka`, `technologia`, `ekologia`, `zwierzeta`, `podroze`, `gaming`, `fantastyka`, `anime`, `motocykle` |
| Aktywność (`activity`) | `aktywnie`, `na-wodzie`, `zwiedzanie`, `dni-otwarte`, `gry-terenowe`, `edukacyjne`, `relaks`, `zdrowie`, `networking` |
| Charakter (`character`) | `kameralne`, `lokalne`, `integracyjne`, `cykliczne` (obok `plener` — nazwa zmieniona na „Plenerowe” — i `pod-dachem`) |
| Dostępność (`access`) | `zapisy` („Wymagane zapisy”), `bez-barier` (PJM, audiodeskrypcja, pętla indukcyjna, spektakle wyciszone) |

Dawna grupa „Gatunek i temat” rozpadła się na „Muzyka” i „Zainteresowania”, „Miejsce” weszło do „Charakteru”, „Cel i sezon” to „Okazje i cel”. Kolejność grup to kolejność w formularzu i na karcie.

**Z listy właściciela pominięte albo połączone** (żeby jeden sygnał nie miał dwóch hasztagów, a hasztag nie powtarzał kategorii):

- `Bezpłatne`, `Płatne`, `Wolny wstęp`, `Wejście z biletem`, `Bilety online` — wynikają z ceny; `#Bezpłatne` jest wyliczane z `price_type`/ceny (na karcie i stronie widać cenę lub etykietę „Bezpłatne”). Bilety online nie da się wyliczyć: `ticketUrl` to adres źródła, nie sklepu z biletami;
- `Wymagana rejestracja`, `Wymagane zapisy`, `Ograniczona liczba miejsc` → jeden tag `zapisy`;
- `Rodzinne`/`Dla rodzin` → istniejący `rodzinne`; `Plenerowe`/`Na świeżym powietrzu` → `plener`; `Sportowo` → `aktywnie`; `Street food` → `food-trucki`; `Wellness` → `zdrowie`; `Tradycja` → `folklor`;
- `Motoryzacja`, `Sztuka`, `Warsztaty`, `Wycieczki` — to kategorie (Motoryzacja, Wystawy i sztuka, Warsztaty i edukacja, Turystyka i rekreacja);
- `Tematyczne`, `Sezonowe`, `Dla wszystkich`, `Masowe`, `Gry i zabawy` — nic nie odróżniają albo nie da się ich wiarygodnie rozpoznać;
- `Sylwester`, `Mikołajki` — już są sezonowymi hasztagami ze stronami (`/sylwester`, `/mikolajki`);
- `Majówka`, `Długi weekend`, `Wielodniowe`, `Nocne` — wyliczane z dat (niżej), więc działają też dla nowych importów.

**Dodane od siebie:** `dla-maluchow`, `bez-barier`, `rekonstrukcje`, `podroze`, `gry-terenowe`, `dni-otwarte`, `noc-muzeow`, `dni-miasta`, `swieto-niepodleglosci`, `dzien-ojca`, `szanty`, `blues`, `muzyka-filmowa`.

**Hasztagi wyliczane z dat** (`timeHashtags` w `lib/event-tags.ts`, bez strony, bez zapisu w bazie):

- `#Majówka` i `#DługiWeekend` — dzień startu w ciągu co najmniej 3 wolnych dni (weekend, święto ustawowe, „most” między nimi) ze świętem; 1 lub 3 maja daje majówkę. Wielkanoc i Boże Narodzenie się nie liczą, to osobne święta. Święta: `lib/long-weekends.ts` (stałe + ruchome od Wielkanocy, Wigilia od 2025);
- `#Wielodniowe` — koniec innego dnia, czas trwania od 24 h do 14 dni (dłużej to zwykle wystawa);
- `#Nocne` — start od 22:00 albo 1:00–3:59, albo wieczór kończący się między 1:00 a 8:00 (do 12 h). Start o północy to „godzina nieznana” (tak zapisują się importy bez godziny), więc nie daje `#Nocne`.

Kolejność na karcie: tagi zapisane (według grup), sezonowe, z dat, `#Bezpłatne` (ukryte w komponencie).

**Przypisanie istniejącym wydarzeniom.** Słowa kluczowe przetestowane na 2 991 opublikowanych wydarzeniach (2026-12-04, publiczny klucz, przegląd próbek ręcznie; po poprawkach 1 552 tagi na 1 205 wydarzeniach). Reguły czytają tytuł i własny krótki opis; szablonowy krótki opis („Koncert: sobota, 12 grudnia…, ul. …”) jest pomijany, a nazwy ulic i miejsc wycinane — inaczej `al. Niepodległości` dawała `#ŚwiętoNiepodległości`, „Dom Muzyki i Tańca” `#Taniec`, „Łódź Fabryczna” `#NaWodzie`. `zapisy` i `bez-barier` czytają też pełny opis (silnik pisze tam „Obowiązują wcześniejsze zapisy” na podstawie faktów ze źródła). Okazje mają okno miesiąca startu (np. `boze-narodzenie` XI–I, `wielkanoc` III–IV, bo „świąteczny” znaczy co innego w kwietniu i w grudniu). Migracja nie rusza tagów etapu 1 (`dla-dzieci`, `charytatywne`, `dozynki`, `kabaret`, `mecze`), bo rollback nie odróżniłby ich od nowych.

**Event Engine taguje na bieżąco** (zgoda właściciela 2026-12-04, niezmiennik 6 w `docs/event-engine/AGENTS.md`): te reguły są przeniesione do `engine/src/event-tags.ts` (w postaci dla tekstu bez polskich znaków, z kilkoma poprawkami z żywych danych — opis w `docs/event-engine/STATE.md`). Nowe importy dostają tagi przed publikacją, a zadanie `publish.tag_backfill` uzupełnia nadchodzące wydarzenia silnika po każdej zmianie reguł. Hasztagi wyliczane z dat działają od razu dla wszystkich wydarzeń.

**Wygląd:**

- na stronie wielkie litery na początku słów i polskie znaki (`#DlaDzieci`, `#Dożynki`), bo czytniki ekranu czytają to lepiej;
- w adresie slug (`/tag/dla-dzieci`);
- na karcie 2–3 hasztagi, na stronie wydarzenia wszystkie, klikalne.

## Etapy

Kolejność jest ważna. Kod z etapu 0 działa zarówno ze starymi, jak i z nowymi kategoriami, więc wdraża się go przed jakimkolwiek SQL.

### Etap 0 — kod zgodny wstecz (przed SQL)

**Zrobione 2026-12-04** (gałąź `claude/category-taxonomy`). Odstępstwa i doprecyzowania względem opisu niżej:

- Dane taksonomii są w `engine/src/category-taxonomy.ts`, a `lib/category-taxonomy.ts` je re-eksportuje (jak `lib/event-classification.ts`), bo silnik jest wdrażany bez `lib/`. Strona dokłada `legacyCategoryRedirectPath()` i `isFamilyEvent()`.
- `toPluralCategorySlug` korzysta ze wspólnej mapy form URL (`koncert` → `koncerty`, `kabaret` → `kabarety`…), ale **nie** z mapy połączeń: przed migracją `kabaret` i `mecze` są nadal prawdziwymi kategoriami, a przepisanie ich slugów zderzyłoby je ze `stand-up` i `sport`. Połączenia działają tylko w przekierowaniach 308, gdy bazie brakuje kategorii.
- Przekierowania tagów: `/rodzinne` → `/tag/dla-dzieci`, `/rodzinne/<miasto>` → `/tag/dla-dzieci/<miasto>`, słowo czasu (`/dzis`, `/weekend`, `/ten-tydzien`) → parametr `kiedy` (`today`, `weekend`, `week`), `/lokalizacja` → `/tag/<slug>` z zachowanym zapytaniem. Strony tagów z etapu 3 muszą więc obsłużyć tylko `/tag/<slug>` i `/tag/<slug>/<miasto>` z filtrami w zapytaniu. Przekierowania połączonych kategorii zachowują resztę ścieżki.
- Silnik ma dwa zestawy reguł: obecny (`LEGACY_CATEGORY_RULES`, bez zmian) i docelowy (`CATEGORY_RULES`). Przełącza się sam, gdy w katalogu są wszystkie dzieci `kultura` (`hasTargetTaxonomy`), więc przed migracją klasyfikuje dokładnie jak dotąd.
- Po migracji `assignableCategorySlugs()` wyklucza `kultura`, `rodzinne` i `charytatywne` z reguł, podpowiedzi AI i odpowiedzi AI, choć kategorie jeszcze istnieją. Bez tego silnik dalej dopisywałby wydarzenia do `rodzinne`/`charytatywne`, a preflight etapu 4 nigdy by nie przeszedł.
- Pamięci SQLite ze starymi slugami nie trzeba przemapowywać jednorazowo: `default_category` jest tłumaczone przy odczycie (`mecze` → `sport`, `kultura` → pomijane, wtedy decyduje nazwa źródła), a zapamiętana odpowiedź AI spoza nowego zestawu jest zadawana ponownie raz. `category_shares` liczy się co przebieg od nowa z Supabase.
- Ikona `wystawy` w migracji: `Palette` zamiast `Frame` (w Lucide `Frame` to znacznik kadrowania, nie rama obrazu).
- Zapasowa lista kategorii w `lib/events.ts` to docelowe kategorie, których slugi istnieją przed i po migracji (bez 7 nowych), więc każdy link z fallbacku działa.
- Sekcja „Gdzie wybrać się z dziećmi?” i `classifyEventForDiscovery` czytają kategorię `rodzinne` albo tag `dla-dzieci` (tag daje odbiorców `family` i `children`). Link „zobacz wszystkie” tej sekcji nadal filtruje kategorię `Rodzinne` — do zmiany na filtr tagu w etapie 3.
- Testy: `tests/category-taxonomy.test.ts`, `engine/test/category-taxonomy.test.ts`, rozszerzone `tests/public-route-search.test.ts` (308 dla starych slugów i strony wydarzenia).

Opis z planu:

1. **`lib/category-taxonomy.ts`**: jedno źródło prawdy, które zawiera:
   - slugi i nazwy kategorii, reguły pierwszeństwa, kategorię nadrzędną `kultura`;
   - mapę starych slugów: `kabaret`/`kabarety` → `stand-up`, `mecze` → `sport`, `dozynki` → `festyny`, `rodzinne` → `/tag/dla-dzieci`, `charytatywne` → `/tag/charytatywne`.

   `toPluralCategorySlug`/`toPluralCategoryName` w `lib/slugs.ts` korzystają z tej mapy.
2. **Przekierowania 308** w `app/[category]/page.tsx` i `app/[category]/[city]/page.tsx`, łącznie z wariantami `/dzis`, `/weekend`, `/ten-tydzien`. Uruchamiają się tylko wtedy, gdy kategorii nie ma w bazie, więc przed migracją nic nie zmieniają.
3. **Strona wydarzenia** (`app/[category]/[city]/[event]/page.tsx:203`) przekierowuje na kanoniczny adres przez `redirect()`, czyli tymczasowo (307). Po reklasyfikacji zmieni się adres ponad tysiąca wydarzeń (kategoria jest w URL), dlatego trzeba to zmienić na `permanentRedirect()`, żeby Google przeniósł indeks.
4. **Wygląd nowych slugów**:
   - ikony i etykiety w `components/CategoryLook.tsx`;
   - kolory pinezek w `lib/map-category-palette.ts`;
   - `components/EventVisual.tsx`, `lib/event-cover-media.ts`, `components/EventCarousel.tsx`, `components/EventDetailView.tsx`.
5. **Event Engine**. Reguły odpalają się tylko dla kategorii, które istnieją w katalogu (`classifyCategory(facts, available)`), więc wdrożenie przed migracją jest bezpieczne:
   - `engine/src/quality.ts` `CATEGORY_RULES`: nowe reguły przed obecną regułą `kultura`; `kabaret` dopisany do reguły `stand-up`; `festyn|dozynk|piknik|dni miasta` przeniesione do `festyny`; `SOURCE_NAME_RULES` (muzeum, galeria → `wystawy`; teatr → `teatr`; biblioteka → `warsztaty`); `TIMED_CATEGORIES`;
   - `engine/src/ai/tasks.ts` `CATEGORY_HINTS`, `engine/src/content.ts` `CATEGORY_NOUN`, `tiers.ts`, `growth.ts`, `lead-time.ts`, `media.ts`, `agents/ai.ts`, `agents/ops.ts`;
   - pamięć SQLite ze starymi slugami (`default_category`, `category_shares`, `ai_category`) — rozwiązane przy odczycie, bez jednorazowej migracji (zob. wyżej);
   - zaktualizować `docs/event-engine/STATE.md`.
6. **Pozostałe miejsca**:
   - zapasowa lista kategorii w `lib/events.ts` (nieaktualna już dziś);
   - `lib/event-discovery.ts` (filtr `rodzinne`) i `classifyEventForDiscovery` (`category === "rodzinne"`) mają czytać też tag `dla-dzieci`.
7. Testy jednostkowe dla mapy aliasów i nowych reguł Event Engine.

Formularze admina i organizatora czytają kategorie z bazy, więc nowe pokażą się w nich same.

### Etap 1 — migracja SQL (ręcznie)

[`category-taxonomy-proposal.sql`](category-taxonomy-proposal.sql) robi w jednej transakcji sześć rzeczy:

1. dodaje 7 kategorii;
2. zmienia nazwy 4 kategorii i ustawia `sort_order`;
3. zakłada 24 tagi;
4. taguje wydarzenia z `rodzinne`, `charytatywne`, `dozynki`, `kabaret` i `mecze`;
5. łączy `kabaret` → `stand-up`, `mecze` → `sport`, `dozynki` → `festyny` i usuwa te trzy kategorie.
6. dodaje polityki RLS tylko do odczytu dla `tags` i `event_tags` (dziś RLS jest włączony bez polityk, więc strona nie widzi tagów).

Preflight przerywa migrację, jeśli brakuje oczekiwanej kategorii, nowy slug jest zajęty albo któryś tag już istnieje. Post-check sprawdza, że żadne wydarzenie nie straciło kategorii, a sumy po połączeniach się zgadzają.

Event Engine zaczyna od razu używać nowych kategorii dla nowych importów. Do czasu etapu 2 nowe przyciski mogą być prawie puste. Etap 1 i 2 warto więc przeprowadzić tego samego dnia.

### Etap 2 — reklasyfikacja istniejących wydarzeń

SQL nie przeniesie sensownie wydarzeń z `kultura`, `inne`, `rodzinne`, `charytatywne`, `imprezy` i części `festiwale`, bo wymaga to czytania tytułów. Robi to skrypt `scripts/reclassify-categories.mjs`, wzorowany na `scripts/import-curated-events.mjs` (klucz `service_role` tylko lokalnie, nigdy w `NEXT_PUBLIC_*`):

1. `--dry-run` (domyślnie). Używa reguł z etapu 0 (tytuł, słowa kluczowe, nazwa źródła) i zapisuje raport `docs/category-taxonomy-runs/<data>.md` + `.json`. Raport zawiera wydarzenie, kategorię obecną i proponowaną, regułę, która zadziałała, oraz listę „do przeglądu”.
2. Przegląd raportu i poprawki reguł.
3. `--apply`. Zapisuje w porcjach po 100 (inwentaryzacja nie pokazała triggera webhooka na `events`, więc porcje służą głównie temu, by błąd przerwał zapis w przewidywalnym miejscu). Zapisuje raport zmian `od → do`.
4. `--revert <raport>`. Cofa dokładnie zmiany z raportu.

| Obecna kategoria | Główne przeniesienia | Gdy nic nie pasuje |
|---|---|---|
| `kultura` | teatr, wystawy, kino, warsztaty, turystyka, gry | nazwa źródła (teatr → teatr, muzeum/galeria → wystawy, biblioteka/dom kultury → warsztaty), potem lista do przeglądu |
| `inne` | kulinaria, gry, turystyka, warsztaty, pozostałe kategorie | zostaje w `inne` |
| `rodzinne` | teatr (teatrzyki, spektakle), warsztaty, kino, festyny (pikniki, mikołajki), koncerty | lista do przeglądu; tag `#DlaDzieci` już nadany |
| `charytatywne` | koncerty, sport (biegi), festyny (finały WOŚP) | aukcje i zbiórki → `inne`; tag `#Charytatywne` już nadany |
| `imprezy` | festyny (festyn, dożynki, piknik) | zostaje |
| `festiwale` | festyny (dni miasta, jednodniowe) | zostaje |

Listę do przeglądu admin rozstrzyga w panelu wydarzeń. Przy okazji skrypt może proponować tagi gatunków (`#Jazz`, `#Rock`…) z tytułu, ale zapisuje je tylko z flagą `--with-tags`.

### Etap 3 — hasztagi w aplikacji

**Część publiczna zrobiona 2026-12-04** (gałąź `claude/category-stage3`). Odstępstwa i doprecyzowania względem opisu niżej:

- Tag przechodzi przez istniejące kontrolki kategorii jako slug `tag/<slug>` (opcja kategorii „Dla dzieci” ma slug `tag/dla-dzieci`). Dzięki temu `/${slug}` i `/${slug}/<miasto>` same prowadzą na strony tagów, a `categorySlug=tag/<slug>` w API filtruje po tagu. API przyjmuje też `tag=<slug>`.
- Przekierowania 308 `rodzinne`/`charytatywne` → `/tag/…` działają od razu, gdy w bazie jest docelowa taksonomia, a nie dopiero po etapie 4 (`redirectRetiredCategoryPath` w `lib/canonical-path.ts`). Po etapie 2 te kategorie są puste, więc ich listy pokazywały 0 wydarzeń.
- `/kultura` filtruje po kategoriach podrzędnych z `PARENT_CATEGORIES`, nie po `categories.parent_id` (ten ustawi dopiero etap 4). Wynik jest ten sam.
- Ukrywanie pustych przycisków działa w dwóch warstwach. `publicCategoryOptions` usuwa kategorie bez nadchodzących wydarzeń w całej Polsce (liczniki z cache 1 h) i ustala kolejność. Na tej liście strona ukrywa przyciski bez wydarzeń przy bieżących filtrach (punkt 8, zrobiony 2026-12-04, gałąź `claude/empty-categories-e3a7a8`): miejscowość lub punkt z promieniem, termin, cena, fraza. Liczniki: `searchPublicCategoryButtonCounts` w `lib/events.ts` (te same reguły co lista, bez filtra kategorii, terminy jednego wydarzenia w jednym miejscu liczone raz; klucze to slugi przycisków, także `kultura` i `tag/…`), endpoint `GET /api/events/category-counts`, widoczność `lib/category-buttons.ts`. Wybrana kategoria zawsze zostaje. Strony z `HomePage` podają liczniki do pierwszego renderowania (`initialCategoryButtonCounts`).
- `#Bezpłatne` nie jest pokazywany jako hasztag, bo karta ma cenę, a strona wydarzenia etykietę „Bezpłatne”.
- Tagi wydarzeń czyta osobne zapytanie do `event_tags`, a nie złączenie w `EVENT_SELECT`. Projekt bez uprawnień do `event_tags` pokazuje wtedy wydarzenia bez hasztagów zamiast błędu (tak jak już działało rankingowe wyszukiwanie).
- **Punkt 7 (panele) zrobiony 2026-12-04** (gałąź `claude/tag-panels-1b1b07`), działa po wykonaniu [`category-taxonomy-tag-write-policies.sql`](category-taxonomy-tag-write-policies.sql):
  - stan RLS przed zmianą: tylko polityki odczytu z kroku 6 etapu 1; zapis kluczem publicznym do `tags` i `event_tags` kończy się 42501 (sprawdzone 2026-12-04 zapytaniami, które i tak musiały się nie udać: zajęty slug, brak wydarzenia). Polityk dla roli `authenticated` nie dało się odczytać z repozytorium — preflight propozycji wypisuje istniejące i przerywa przy nieoczekiwanych;
  - propozycja SQL (jeden blok `DO`, preflight, post-check, rollback w komentarzu): `event_tags` — admin wszystko, organizator odczyt własnych wydarzeń oraz dodawanie i usuwanie tylko dla własnych, nieopublikowanych; `tags` — admin dodaje i zmienia nazwy, nikt nie usuwa;
  - formularze: `components/EventTagPicker.tsx`, zapis w `lib/organizer-events.ts` (`saveOrganizerEventTags`: właściciel przez `organizer_users`, status inny niż `published`, limit 5) i `lib/admin-events.ts` (bez limitu); wspólne `replaceEventTags`, `listEventTagGroups`, `readEventTagIds` w `lib/event-editor-server.ts`, walidacja w `lib/tag-editor.ts`;
  - lista tagów: `/admin/tags` (`lib/admin-tags.ts`) — dodawanie i zmiana nazwy; slug stały, bo jest w adresie i w `lib/event-tags.ts`;
  - odstępstwo: „organizator może zaproponować nowy tag” nie jest zrobione (wymagałoby miejsca na propozycje w bazie);
  - ograniczenie: strona bierze nazwy 24 znanych tagów z `lib/event-tags.ts`, więc zmiana nazwy w panelu nie zmienia ich hasztagów na stronie (nowe tagi spoza listy dostają nazwę ze sluga).

Opis z planu:

1. **`lib/event-tags.ts`**:
   - grupy tagów;
   - formatowanie `#DlaDzieci`;
   - wyliczanie `#Bezpłatne` i tagów sezonowych;
   - odczyt tagów przez funkcje w `lib/`, nie w komponentach.
2. **Filtry**:
   - parametr `tag` w wyszukiwaniu, mapie i inwentarzu `lib/public-read-cache.ts` (tagi są już w projekcji publicznej, `PUBLIC_DISCOVERY_TAG_SELECT`);
   - przyciski „Dla dzieci” i „Charytatywne” obok kategorii, filtrujące po tagu.
3. **Strony tagów**:
   - `app/tag/[tag]/page.tsx` i `app/tag/[tag]/[city]/page.tsx` (statyczny segment `tag` ma pierwszeństwo przed `[category]`; żaden slug kategorii ani miasta nie może brzmieć `tag`);
   - indeksowanie tylko przy co najmniej 3 wydarzeniach, jak w stronach tematycznych (`docs/discovery.md`);
   - sitemap `sitemap-tags.xml`.
4. **Strona `/kultura`**: lista wydarzeń z kategorii podrzędnych (`parent_id`). `kultura` nie pokazuje się jako przycisk.
5. **Przekierowania 308**:
   - `/rodzinne` → `/tag/dla-dzieci`, `/rodzinne/<miasto>` → `/tag/dla-dzieci/<miasto>`;
   - to samo dla `charytatywne`.
6. **Hasztagi na stronie**: karta (2–3), strona wydarzenia (wszystkie, klikalne).
7. **Panele**:
   - formularz organizatora: wybór do 5 tagów z listy, zapis w `event_tags` przez funkcje w `lib/organizer-events.ts`, ze sprawdzeniem właściciela wydarzenia po stronie serwera;
   - formularz admina: to samo bez limitu;
   - prosta lista tagów w panelu admina (dodawanie, zmiana nazwy).

   Przed tym trzeba potwierdzić w Supabase RLS dla `event_tags` (zapis organizatora tylko dla własnych wydarzeń). Jeśli wymaga to nowych polityk, będzie osobna propozycja SQL.

   **Silnik taguje od 2026-12-04** (zgoda właściciela: „przystosuj Event Engine do tagowania wydarzeń”; niezmiennik 6 w `docs/event-engine/AGENTS.md`): reguły w `engine/src/event-tags.ts`, tylko dodawanie, tylko tagi z `tags`, maks. 5. Szczegóły i pomiar: `docs/event-engine/STATE.md`.
8. **Przyciski kategorii**:
   - ukrywanie kategorii bez nadchodzących wydarzeń w wybranym mieście i terminie;
   - kolejność według popularności (`lib/category-popularity.ts` już to liczy).

### Etap 4 — sprzątanie (ręcznie)

[`category-taxonomy-cleanup-proposal.sql`](category-taxonomy-cleanup-proposal.sql):

- ustawia `parent_id = kultura` dla teatru, wystaw, kina i warsztatów;
- usuwa `rodzinne` i `charytatywne`.

Preflight odmawia, dopóki którakolwiek z tych trzech kategorii ma jeszcze wydarzenia.

### Etap 5 — dokumentacja i pomiar

- Ponownie wygenerować `database.types.ts` (struktura się nie zmienia, ale typ się nie zestarzeje).
- Zaktualizować:
  - `docs/business-rules.md` (kategorie, reguły pierwszeństwa, tagi);
  - `docs/current-features.md` (hasztagi, strony tagów);
  - `docs/database.md`;
  - `docs/architecture.md` (`lib/category-taxonomy.ts`, `lib/event-tags.ts`).
- Po 2 i 4 tygodniach porównać w Search Console adresy starych kategorii i nowych stron (`npm run seo:gsc -- --page-regex ...`).
- W GA4 sprawdzić `discovery_no_results` dla nowych kategorii i tagów.

## Ryzyka

| Ryzyko | Zabezpieczenie |
|---|---|
| Spadek w Google po zmianie adresów | slugi zachowanych kategorii bez zmian; 308 ze starych adresów; `permanentRedirect` dla stron wydarzeń; `/kultura` zostaje jako strona zbiorcza |
| Puste nowe przyciski między etapem 1 i 2 | oba etapy jednego dnia; ukrywanie pustych kategorii z etapu 3 |
| Fala odświeżeń cache przy masowej zmianie | porcje po 100 w skrypcie; zapasowa świeżość 60 s działa nawet przy wstrzymanym webhooku |
| Błędne przypisania z reguł | najpierw próba bez zapisu i przegląd; `--revert` z raportu |
| Event Engine przypisuje stare slugi | etap 0 przed SQL; reguły zależne od dostępnych kategorii |
| Organizator w trakcie edycji ma wybraną usuniętą kategorię | etap 1 usuwa tylko kategorie po połączeniu; formularz odświeży listę z bazy; zapis ze starym `category_id` odrzuci klucz obcy z czytelnym błędem |

## Do potwierdzenia przed etapem 1

1. ✅ **`kultura` jako kategoria nadrzędna** — zatwierdzone 2026-12-04. Zachowuje 900+ zaindeksowanych adresów `/kultura/<miasto>`.
2. ✅ **Slug `imprezy` zostaje** przy nowej nazwie „Imprezy klubowe” — zatwierdzone 2026-12-04.
3. ✅ **Adres stron tagów `/tag/<slug>`** — zatwierdzone 2026-12-04.
4. ✅ **Wynik inwentaryzacji** (2026-12-04, sekcja 7 `category-taxonomy-inventory.sql`):
   - wszystkie wydarzenia (w tym szkice i moderacja): kultura 1092 (89 w moderacji), koncerty 1090 (17), inne 440 (67), rodzinne 318 (5), targi 124, sport 109, imprezy 88, festiwale 65, stand-up 54, kabaret 50, mecze 36 (5), charytatywne 29, motoryzacja 20, dozynki 2, festyny 0; brak wydarzeń bez kategorii;
   - `tags` i `event_tags` puste, nowe slugi kategorii i tagów wolne — preflight przejdzie;
   - `categories.slug` i `tags.slug` unikalne; `events_category_id_fkey` bez `ON DELETE` (kategorii z wydarzeniami nie da się usunąć); `event_tags` kasuje się kaskadowo z wydarzeniem i tagiem; do `categories` odwołują się tylko `events.category_id` i `categories.parent_id`;
   - jedyny trigger na `events` to `guard_organizer_event_write` (BEFORE INSERT/UPDATE), który dla `postgres` i `service_role` od razu przepuszcza zapis. **Na `events` i `categories` nie ma triggera webhooka** — publiczne cache odświeżą się same w swoim limicie świeżości (pakiet mapy najwyżej 5 min);
   - RLS włączony na `categories`, `tags`, `event_tags`. `categories`: odczyt dla wszystkich, INSERT/UPDATE dla admina. **`tags` i `event_tags` nie mają żadnej polityki**, więc klucz publiczny nie widzi tagów. Migracja etapu 1 dostała krok 6: polityki tylko do odczytu (wszystkie tagi; tagi opublikowanych publicznych wydarzeń), z preflightem, post-checkiem i usunięciem w rollbacku. Polityki zapisu dla paneli — osobna propozycja w etapie 3.
5. Otwarte, niewymagane do etapu 1: czy przyciski kategorii mają pokazywać krótkie etykiety („Teatr”, „Warsztaty”) zamiast pełnych nazw z bazy („Teatr i spektakle”, „Warsztaty i edukacja”). Dziś `components/CategoryLook.tsx` nadpisuje etykietę tylko dla `rodzinne` („Dla dzieci”).

## Wykonanie SQL (ręcznie, po przeglądzie)

> **Edytor SQL Supabase zatwierdza każdą instrukcję osobno**, mimo `begin`/`commit` w skrypcie (sprawdzone przy etapie 1: tabela tymczasowa `on commit drop` znikła od razu, post-check padł, a kroki 1–6 były już zapisane). Skrypty zmieniające dane piszemy więc jako jeden blok `DO` — wtedy wykonują się w całości albo wcale. Tak są napisane rollback etapu 1 i etap 4.

1. ✅ `category-taxonomy-inventory.sql` → wynik w sekcji „Do potwierdzenia”, punkt 4.
2. ✅ Wdrożyć kod etapu 0 na produkcję (merge do `main`) — PR #20, 2026-12-04.
3. Kopia zapasowa albo punkt przywracania w Supabase.
4. ✅ `category-taxonomy-proposal.sql` — wykonane 2026-12-04. Post-check nie zadziałał (zob. uwaga wyżej); sprawdzenie zastępcze: [`category-taxonomy-stage1-verify.sql`](category-taxonomy-stage1-verify.sql) oraz publiczne API (19 kategorii, 24 tagi, 409 tagów opublikowanych wydarzeń = 302 + 26 + 2 + 48 + 31; publicznie stand-up 98 = 50 + 48, sport 129 = 98 + 31, festyny 2). Produkcja: `/kabarety` → 308 `/stand-up`, `/mecze/warszawa` → 308 `/sport/warszawa`, `/dozynki/dzis` → 308 `/festyny/dzis`, `/teatr` 200. Event Engine wymaga restartu, żeby wczytał reguły etapu 0.
5. Etap 2: dry-run → przegląd → `--apply`.
6. ✅ Przed wdrożeniem paneli etapu 3: `category-taxonomy-tag-write-policies.sql` — według właściciela wykonane 2026-12-04. Oczekiwany komunikat: `tag write policies: PASS`.
7. Po wdrożeniu etapu 3: `category-taxonomy-cleanup-proposal.sql`. Oczekiwany komunikat: `category taxonomy stage 4: PASS`.
8. Opcjonalnie przenieść wykonane pliki do `supabase/migrations/` z datą wykonania.
