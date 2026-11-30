# Event Engine — STATE

## Automatyczna publikacja zatrzymana — 28.11.2026

Na wyraźne polecenie właściciela „Nie publikuj więcej automatycznie” wstrzymano Publishera przez oficjalny handler sterowania (agent.publisher.pause; wpis w audycie), a w ignorowanym engine/deploy/env/local-pilot.env ustawiono ENGINE_PUBLISH_MODE=off. Potwierdzono paused=1 i zero zadań Publishera w stanie running. Lokalny API na 127.0.0.1:8787 nie działał; nie uruchamiano silnika. Wstrzymano również harmonogram Codex eventmap-codzienne-uzupe-nianie-wydarze (PAUSED). Automatyczną publikację można wznowić dopiero na nowe wyraźne polecenie właściciela.

**Ostatnia aktualizacja: 2026-11-30**

## Panel w zakładkach (2026-11-30)

- Prośba właściciela: panel `/admin/engine` wymagał przewijania całej strony. Teraz ma zakładki: **Przegląd** (stan silnika, konfiguracja, 4 wskaźniki dnia z porównaniem do wczoraj, „Wymaga uwagi”, pasek statusów źródeł, zużycie budżetu i AI, agenci w skrócie), **Decyzje**, **Źródła**, **Agenci** („Teraz w toku” + karty agentów), **Pokrycie**, **Koszty i AI**, **Dziennik** (incydenty, historia, raporty dzienne). Plakietki na zakładkach: otwarte decyzje, źródła z awarią, agenci z problemem, otwarte incydenty.
- Wszystkie zakładki renderuje serwer; `components/EngineTabs.tsx` pokazuje jedną i zapisuje ją w `?tab=`. Formularze wysyłają ukryte pole `tab` (oraz `sources` przy filtrze rejestru), więc akcje w `lib/engine-control-actions.ts` wracają do tej samej zakładki. „Teraz w toku” nie odpytuje silnika, gdy zakładka Agenci jest ukryta.
- Testy: `tests/admin-engine-page.test.ts` (wybór zakładki z `?tab=`/`?sources=`), nowy `tests/engine-control-actions.test.ts` (powrót do zakładki, odrzucenie nieznanych wartości). Typecheck i lint zmienionych plików czyste. Wygląd sprawdzony na statycznym renderze z danymi testowymi silnika (1280 px i 375 px); nie sprawdzono na żywym panelu z zalogowanym adminem.

## Ciemna kolorystyka panelu (2026-11-30)

- Po usunięciu przełączania motywu panel `/admin/engine` stosuje dotychczasowe ciemne style dla stanów, komunikatów i wpisów dziennika od pierwszego renderowania.
- Przeszły testy renderowania panelu. Odbiór w przeglądarce z zalogowanym administratorem pozostaje otwarty.

## Decyzje o źródłach podejmuje AI (2026-11-30, ok. 12:30)

- Właściciel: „silnik daje bardzo dużo decyzji właściciela … niech moduł AI (Codex) je podejmuje”. Stan lokalnej bazy przed zmianą: **856 otwartych `source_approval`**. 851 z nich to „Brak jednoznacznej podstawy” (strony bez kanału ICS/JSON-LD/RSS: 424 gminy, 209 instytucji, 152 organizatorów, 67 obiektów z historii kuratorskiej), a 5 to „Regulamin może zakazywać”. Do tego 1 otwarta pozycja „Brakujące miasta”.
- Nowe zadanie AI `decide` (`ai.decide_batch`, kolejkowane przez `ai.sweep`): paczki po 25 decyzji. Model dostaje fakty z rejestru, tytuł strony, do 700 znaków tekstu strony głównej z sondy i cytaty z regulaminu. Zgoda tylko przy pewnej ocenie, że to oficjalna strona organizatora lub jednostki publicznej, a regulamin nie zakazuje kopiowania treści. Pozostałe przypadki są odrzucane. Kod sam odrzuca listę zablokowanych domen, agregatory i strony z zastrzeżeniem TDM, a polityka (`evaluateSource`, `decisionBy: "ai"`) nie pozwala decyzji AI obejść robots.txt, TDM ani listy zablokowanych.
- Skutki są wspólne z panelem (`engine/src/decisions.ts`): zgoda → `approved`, `legal_rule = L1_ai` → `integration.activate`; przy braku kanału źródło przechodzi na `no_integration` → odczyt AI → zawsze moderacja. Odrzucenie → `blocked`. Audyt `decision.resolve_ai`, metryki w raporcie dziennym.
- Dla właściciela zostają: reguły prawne, naprawy kodu i przeglądy poprawek, brakujące miasta (teraz zawsze jedna pozycja, bo starsze miesiące wygasają) oraz ponowne decyzje z „Sprawdź ponownie”. Panel: przełącznik zadania w „Zgody i limity AI”, sekcja „Ostatnie decyzje AI” z przyciskiem „Zmień decyzję”.
- Limit: `decide` zostawia pozostałym zadaniom AI 10 wywołań i 150 tys. tokenów dziennie. Paczka 25 źródeł to ok. 22 tys. tokenów, więc przy obecnym limicie 600 tys. tokenów zostaje miejsce na ok. 20 paczek (ok. 500 decyzji) na dobę. 856 decyzji zejdzie w ok. 2 doby; szybciej, jeśli właściciel podniesie limit tokenów (pułap serwera: 2 mln).
- Próba na żywo (tylko odczyt, bez zapisu do bazy): 14 prawdziwych decyzji w jednym wywołaniu Codex (`gpt-reserve`, 14,6 tys. tokenów, 26 s). Zatwierdzone: 9 stron gmin, miast, biblioteki, kina i klubu sportowego. Odrzucone: strona nieoficjalna (swit.nsk.pl), dwie strony z zakazem kopiowania materiałów w regulaminie (szafarnia.art.pl, rabkoland.pl) i projektarado.pl (niska pewność). stutthof.org zatwierdzone mimo trafienia wzorca „All Rights Reserved” — model uznał, że to nie zakaz pobierania faktów.
- Testy: `engine/test/ai-decide.test.ts` (weryfikacja, strażnicy, przebieg z atrapą dostawcy, zgoda, ponowna decyzja właściciela), render panelu. `npm test` 69 plików / 739 testów, typecheck i lint czyste (10 starszych ostrzeżeń).
- Ok. 12:43 silnik zrestartowany z nowym kodem (wyłącznik włączony przed zakończeniem procesu, publisher bez zadań w toku; launcher podniósł go po ok. 10 s; wyłącznik wyłączony). API pokazuje zadanie `decide`, agenci pracują.
- **Zadanie `decide` nadal wyłączone.** Właściciel poprosił o włączenie, ale klasyfikator uprawnień sesji zablokował zapis ustawień AI przez API (tak samo jak wcześniej zatwierdzanie decyzji przez agenta). Właściciel zaznacza je sam w `/admin/engine` → „Zgody i limity AI”. Nie sprawdzono przebiegu przez silnik (zapis decyzji) ani panelu z zalogowanym adminem. Nic nie zacommitowane.

## Publikacja 2026-11-28

- 11:07 (czasu polskiego) sesja Codex na prośbę właściciela wstrzymała publishera („Nie publikuj więcej automatycznie”) i ustawiła `ENGINE_PUBLISH_MODE=off`. Silnik nie działał od 2026-11-27 ok. 22:02 UTC (koniec sesji, która go uruchomiła).
- Ok. 11:15 właściciel w czacie zdecydował o pełnej autopublikacji: `local-pilot.env` z powrotem `publish` (limit 300/dobę, próg 0,85), publisher wznowiony przez API (audyt `agent.resume`, aktor `claude:owner-chat:full-autopublish`). Zaległa kolejka 65 gotowych: 6 opublikowanych (sprawdzone publicznym klientem), 53 do moderacji, 6 duplikatów.

## Silnik dodaje brakujące miasta (2026-11-28, ok. 12:20–12:40)

- Właściciel zgodził się, żeby silnik dodawał miasta. Tabela `cities` miała tylko 89 miast, więc wydarzenia z nowych źródeł w mniejszych miejscowościach utykały w `needs_city`.
- Przepływ: `geo.resolve` → przy co najmniej 3 wydarzeniach czekających na tę samą nazwę `geo.verify_city` (Nominatim: dokładna nazwa, typ city/town/village, właściwe województwo, jednoznaczność; odrzucone nazwy ponownie po 30 dniach) → `publish.create_city` (Publisher, maks. 30 miast na dobę, slug jak w panelu, homonimy z województwem, audyt `city.created`) → ponowne `geo.resolve` czekających. Strony i sitemapy powstają z wydarzeń, więc nowe miasto nie pojawi się bez wydarzeń. Kod: `engine/src/cities.ts`, test `engine/test/cities.test.ts`.
- Dodane dziś: **Świdnica** (dolnośląskie, 20 wydarzeń biblioteki) i **Ciechocinek** (kujawsko-pomorskie, 10). Wydarzenia trafiły do moderacji, bo źródła są nowe i nie mają jeszcze autopublikacji. 23 wydarzenia nadal czekają na miasto: nazwy z mniej niż 3 wydarzeniami albo brak miasta w danych.
- Geokodowanie: Nominatim nie rozumie „ul.”, „al.” ani numerów lokali („19/01”). `streetForGeocoding` normalizuje ulicę, a przy błędnym kodzie pocztowym jest druga próba bez kodu. Ponowne geokodowanie 108 zablokowanych wydarzeń: bez pinezki zostało 41 (wcześniej 85).
- Naprawiony launcher autostartu: dzielił konsolę z silnikiem i po zabiciu silnika sam kończył pracę (0xC000013A). Teraz silnik ma własne ukryte okno, a launcher ignoruje Ctrl+C i łapie wyjątki. Sprawdzone celowym zabiciem procesu: silnik wrócił po 20 s.
- `npm test`: 66 plików, 727 testów; typecheck i lint silnika czyste.

## Autostart i limit 1000/dobę (2026-11-28, ok. 12:00)

- Na prośbę właściciela silnik startuje sam po zalogowaniu do Windows: zadanie „MapaImprez Event Engine” → `engine/deploy/windows/start-engine.ps1` (restart po awarii, logi w `engine/.data/logs`, ochrona przed drugą kopią). Instrukcja: RUNBOOK §11. Silnik przekazany z podglądu sesji do zadania o 11:58 (pauza wyłącznikiem); działa i przetwarza zadania.
- `ENGINE_PUBLISH_DAILY_CAP=1000` w `local-pilot.env` (wcześniej 300). Ten sam limit obejmuje awanse z moderacji (`events_promoted`).
- Odkrywanie źródeł działa ciągle: `discovery.probe_due` co 15 min (40 stron na turę, ok. 160/h; w kolejce ok. 3,6 tys. z Wikidata — ok. doby pracy), odświeżenie Wikidata i seedu co 7 dni, ponowne sondowanie `no_integration` po 30 dniach. Wąskie gardło: **306 otwartych decyzji `source_approval`** (źródła bez dopasowanej reguły L4–L6) — czekają na właściciela.

## Codex: odczyt stron i opisy włączone (2026-11-30, ok. 12:20)

- Do tej pory Codex robił tylko `categorize` (12 udanych wywołań od 28.11). Na prośbę właściciela włączone przez API (aktor `claude:owner-chat:enable-extract-describe`) zadania AI `extract` i `describe`; `repair` nadal wyłączone (działa i tak tylko po zatwierdzeniu zgłoszenia „Naprawa kodu”). Limity bez zmian: 40 wywołań / 600 tys. tokenów na dobę.
- `extract`: `ai.sweep` co 30 min kolejkuje do 2 źródeł `no_integration` z regułą prawną (755 takich), z rezerwą 5 wywołań. Wydarzenia odczytane przez AI zawsze idą do moderacji, a źródła `ai_html` nie dostają automatycznej autopublikacji.
- `describe`: nowe wydarzenia czekają na paczkę opisów (12 na wywołanie); po wyczerpaniu limitu dostają opis z szablonu i publikują się bez czekania. Opisy mogą zjadać limit wywołań kosztem `extract` — do obserwacji.

## Uśpienie komputera, brak sieci i automatyczna autopublikacja (2026-11-30)

- Diagnoza „silnik nic nie wrzuca”: komputer spał 29.11 ok. 17:30–00:00 i 30.11 02:01–11:25. Zaraz po wybudzeniu `crawl.due` odpytał źródła przed powrotem DNS: 28 działających źródeł dostało `ENOTFOUND` i karę opóźnienia (2 h). Do tego ~85 wydarzeń z nowych źródeł (Świdnica, Kielce WDK, Filharmonia Szczecin, MNP, Kino Janosik, Ciechocinek, Borne Sulinowo) czekało w moderacji, bo te źródła nie miały autopublikacji.
- Brak sieci ≠ awaria źródła: `engine/src/net/connectivity.ts` (`looksLikeNetworkError`, `createConnectivityProbe` — HEAD do originu Supabase, cache 20 s). `crawl.source` i ogólna obsługa błędów w `runtime.ts` odkładają zadanie o 5 min bez zużycia próby i bez kary dla źródła, gdy sonda mówi „offline”. `runtime.start()` po przerwie > 2 min między taktami czeka 60 s.
- Automatyczna autopublikacja (zgoda właściciela 2026-11-30): `publish.enable_autopublish` co 30 min, reguła w `engine/src/autopublish.ts` (≥ 5 sprawdzonych wydarzeń, 0 `quality_failed`, ≥ 60% z wynikiem ≥ progu, nie `ai_html`, właściciel nie wyłączył). Po włączeniu kolejkowane jest `publish.promote`. Niezmiennik 5 w `AGENTS.md` opisuje wyjątek.
- Launcher padł 29.11 z kodem 0xC000013A (zamknięte okno konsoli / Ctrl+C), silnik działał dalej bez nadzoru. Zadanie uruchamia teraz launcher przez `conhost.exe --headless`, launcher ignoruje Ctrl+C (`SetConsoleCtrlHandler`). Zadanie zarejestrowane ponownie.
- Na prośbę właściciela („Tak, nie usypiaj”) launcher blokuje usypianie komputera przy bezczynności (`SetThreadExecutionState`; log „keep-awake on”). Sprawdzone: launcher wymieniony, dwukrotne zabicie silnika → restart po 20 s, wyłącznik wyłączony. `powercfg /requests` wymaga administratora, więc potwierdzeniem jest wynik wywołania w logu.
- Wyzerowano kary 28 źródeł z awarii sieci (audyt `source.offline_penalty_reset`). Test `cities.test.ts` zależał od daty systemowej — poprawiony.
- Testy: 67 plików, 730 testów; typecheck i lint silnika czyste. Nic nie zacommitowane.
- Kontrola ok. 12:05: silnik działa (jedna kopia od 11:59), dziś 53 opublikowane + 46 awansów z moderacji. Automatyczna reguła włączyła autopublikację także dla filharmonia.szczecin.pl i kinojanosik.pl (wcześniej świadomie w moderacji). Właściciel zdecydował: **zostawić włączoną**.
- Panel „Teraz w toku” (prośba właściciela): `GET /api/live` w `engine/src/control.ts` (`livePayload`, `jobSubject` — etykieta z domeny/tytułu/miasta, bez payloadu), `app/api/admin/engine/live/route.ts` (admin, 401/403 bez przekierowania), `components/EngineLivePanel.tsx` (odświeżanie co 10 s, pauza, polskie nazwy zadań). Test `engine/test/live.test.ts` + render w `tests/admin-engine-page.test.ts`. `npm test` 68 plików / 732 testy, typecheck i lint czyste. Sprawdzone na kopii odczytu prawdziwej bazy (np. „integration.activate · checiny.pl”). **Działający silnik nie został zrestartowany** (restart zablokował klasyfikator uprawnień sesji) — do czasu restartu panel pokazuje komunikat, że silnik nie udostępnia widoku na żywo. Nie sprawdzono wizualnie z zalogowanym adminem.

## Godziny rozpoczęcia ze stron szczegółów (2026-11-28, ok. 11:45–12:15)

- Stodoła: JSON-LD podaje samą datę, a strona szczegółów — „Rozpoczęcie wydarzenia: 19:00”. Nowy quirk domeny `startTimeLabel` (`engine/data/domain-quirks.json`) czyta tę godzinę tylko na stronie z jednym wydarzeniem i tylko wtedy, gdy JSON-LD nie ma godziny. `externalId` liczony z daty z JSON-LD, więc istniejące rekordy się aktualizują, a nie duplikują. Test z fiksturą w `engine/test/extract.test.ts`; sprawdzone też na zapisanych stronach (4 z 5 z godziną; giełda płytowa naprawdę bez godziny).
- Efekt: Stodoła 19 wydarzeń opublikowanych z godziną (aktualizacja + awans z moderacji; sprawdzone publicznie, np. Myslovitz 11.12 19:00, Dżem 4 i 5.12 19:00). Zostało 6 stron bez etykiety „Rozpoczęcie” (godziny przy nazwach wykonawców albo tylko otwarcie drzwi) — w moderacji.
- Teatr Grudziądz: strona sama pokazuje „godz. 00:00” (zapowiedzi bez wykonawcy i godziny) — nie ma czego odczytać. Gdy teatr uzupełni dane, aktualizacja + `publish.promote` opublikują rekord.
- Naprawiony błąd retencji: `extract.raw` przycinał `raw_items` do 5 na źródło, także te jeszcze nieprzetworzone — przy serii stron szczegółów zadania kończyły się „Brak surowego rekordu” (dead). Teraz usuwane są tylko przetworzone albo starsze niż 2 doby; `ai.extract_source` oznacza swój rekord jako przetworzony. Test w `engine/test/quality-fixes.test.ts`.
- Moderacja: 232 → **84** (Grudziądz 29, wroclaw.pl 16 z „inne”, zwiedzanie Szczecin 13, Kino Janosik 10, Stodoła 6, reszta pojedyncze). Dziś opublikowano łącznie 138, w tym 132 awansem z moderacji. Silnik zrestartowany z nowym kodem (pauza wyłącznikiem przed każdym restartem). `npm test`: 65 plików, 722 testy; typecheck i lint silnika czyste.

## Automatyczne zatwierdzanie (2026-11-28, ok. 11:20–11:45)

- Właściciel nie ma czasu na ręczną moderację i zatwierdził w czacie plan: (1) awans z moderacji, (2) kategorie AI, (3) autopublikacja przejrzanych źródeł, (4) w moderacji zostają wydarzenia bez godziny, „inne” po AI i `ai_html`. Zgodził się też na nowe kategorie, „jeśli trzeba” — **nie były potrzebne**. Po AI w „inne” zostało ok. 10 różnorodnych tytułów, a konferencje to ok. 4 wydarzenia; kategorie i tak pochodzą z tabeli `categories` (ikona/kolor).
- Nowe zadanie `publish.promote` (co 15 min, tylko w trybie `publish`): publikuje rekordy `pending_review` silnika, gdy źródło ma autopublikację, wynik ≥ progu, termin jest przyszły i metoda ≠ `ai_html`. Strażnicy: status `pending_review`, znacznik silnika, brak organizatora, `updated_at` bez zmian (edycja lub decyzja admina wygrywa, bez ponawiania do następnego zapisu silnika). Limit: `ENGINE_PUBLISH_DAILY_CAP` awansów na dobę (metryka `events_promoted`). Test: `engine/test/promote.test.ts`.
- Włączone przez API (aktor `claude:owner-chat:auto-approval-plan`): zadanie AI `categorize` (40 wywołań / 600 tys. tokenów na dobę) i autopublikacja dla resursa.radom.pl, lubin.pl, teatr.polanica.pl, swietochlowice.pl, siestafestival.pl, pik.katowice.pl, zgorzelec.eu (2 źródła), eufonie.pl, lff.lublin.pl. Bez autopublikacji świadomie: kinojanosik.pl (każdy seans osobno), filharmonia.szczecin.pl (cotygodniowe zwiedzanie).
- Ponowna ocena wszystkich 232 rekordów z moderacji: 2 wywołania AI (80 tytułów, ok. 10 tys. tokenów każde; 60 kategorii z `high`). Wynik: **109 opublikowanych z moderacji**, w moderacji zostało **99** — głównie brak godziny (Stodoła 24 z samą datą, Teatr Grudziądz 29 z 00:00 i ogólnymi tytułami), zwiedzanie w Szczecinie 13, Kino Janosik 10, „inne” po AI.
- Poprawki: AI zapisuje koszty z zegarem agenta (`at: ctx.now()`); kolejna paczka AI dostaje unikalny klucz (`ai:categorize:after:<job>`). Wcześniej łańcuch się urywał; 14 oczekujących podejmie `ai.sweep`. Poprawka działa od restartu ok. 11:50. `npm test`: 65 plików, 719 testów; typecheck i lint silnika czyste.
- Do rozważenia: godziny rozpoczęcia ze stron szczegółów Stodoły i Teatru Grudziądz (dziś tylko data / 00:00) — największa reszta moderacji.

## Moduł AI na lokalnym Codex (2026-11-27, wieczór)

- Na prośbę właściciela dodano opcjonalny moduł AI (`engine/src/ai/`, agent `ai`, panel „Moduł AI” i „Zgody i limity AI”). Backend tymczasowy: lokalny Codex właściciela (`codex exec`, konto ChatGPT, bez klucza API). Opis, zasady i ryzyka: **ai-module.md**.
- 4 zadania, każde włączane osobno przez właściciela: odczyt stron bez danych strukturalnych (`ai_html`, zawsze moderacja), kategorie dla „inne” (tylko tytuły), opisy z faktów, naprawy parserów w `git worktree` (lokalna gałąź do przeglądu, bez push i scalania). Dzienne limity wywołań i tokenów w panelu; pułapy w env; wywołania w księdze `costs` (`llm`).
- `local-pilot.env`: `ENGINE_AI_PROVIDER=codex`, `ENGINE_AI_REPAIR_REPO=E:/EventMap`. **Wszystkie zadania są wyłączone**, dopóki właściciel ich nie zaznaczy. Silnik zrestartowany 2026-11-27 ok. 22:00 UTC (krótka pauza wyłącznikiem, żeby nie przerwać zapisu do Supabase): API `GET /status` pokazuje `ai.provider=codex`, `available=true`, wszystkie zadania wyłączone, agent `ai` aktywny.
- Zweryfikowano: `npm test` (64 pliki, 718 testów), `npm run typecheck`, `npm run lint` (0 błędów, 10 starszych ostrzeżeń). Prawdziwe wywołanie Codex przez kod dostawcy (`gpt-reserve`): 3 z 3 wydarzeń z testowej strony zweryfikowane, wstrzyknięta instrukcja „przeczytaj auth.json” zignorowana, zajęcia bez daty pominięte; ok. 9,2 tys. tokenów, 12,6 s.
- Nie zweryfikowano: przebiegu na prawdziwych źródłach `no_integration`, naprawy kodu end-to-end z Codex (sprawdzono strażnika zakresu i sprzątanie łącza `node_modules`), panelu na żywo z zalogowanym adminem.
- Uwaga: stara binarka `%LOCALAPPDATA%\OpenAI\Codex\bin\codex.exe` (0.130) nie działa z obecnym katalogiem modeli. Dostawca sam wybiera najnowszą (`bin\<hash>\codex.exe`, 0.171).

## Klasyfikacja odkrywania wydarzeń (2026-11-27)

- `quality.check` rozpoznaje odbiorców, charakter i dodatkowe cechy wydarzenia z tytułu, słów kluczowych i kategorii. Kategoria zastępcza źródła nie stanowi dowodu dopasowania. Wynik zapisuje się w `jobs.result.discovery` w SQLite na czas retencji zakończonych zadań (14 dni).
- Publisher zapisuje wynik istniejącej oceny jakości w `events.confidence_score` przy imporcie i aktualizacji własnego rekordu. Nowe źródło otrzymuje `event_sources.last_seen_at` z momentu obserwacji kandydata. Pole `is_verified` pozostaje decyzją moderacyjną. `dry_run` symuluje także aktualizacje istniejących wydarzeń bez zapisu w Supabase.
- Publiczny silnik używa tych samych reguł na tytule, kategorii i dostępnych publicznie tagach. Import nie zmienia `tags` i `event_tags`. Współdzielony trwały zapis etykiet wymaga uzgodnienia zakresu zapisu Publishera oraz potwierdzenia RLS odczytu i zapisu. Dotychczasowe rekordy nie były uzupełniane.
- Lokalnie przeszły testy silnika i klasyfikacji bez sieci oraz `npm run engine:typecheck`. Brak migracji, uruchomienia silnika na danych produkcyjnych i wdrożenia tego pakietu.

## Etap

Etapy 2–3 zrealizowane w kodzie i zweryfikowane lokalnie. Etap 1 (VPS) i etap 4 (test z moderacją) czekają na dostępy i decyzje z `access-and-decisions.md`. **Nic nie jest wdrożone na serwer, nic nie zostało zapisane do produkcyjnego Supabase, nic nie zakupiono.**

## Co jest gotowe

- Silnik `engine/` (Node 24, TypeScript bez builda, SQLite, 0 nowych zależności): Supervisor + 12 agentów wyspecjalizowanych, trwała kolejka z dzierżawami/backoffem/dead-letter, pamięć operacyjna, rejestr źródeł z podstawą prawną, pochodzenie danych, księga kosztów z twardymi limitami, audyt append-only, wyłącznik awaryjny (panel, plik, CLI), API sterujące.
- Integracje: iCalendar, schema.org JSON-LD (lista + strony szczegółów), RSS (jako źródło linków), WordPress „The Events Calendar” REST API; odkrywanie: Wikidata (CC0), seed 183 stron z historii kuratorskiej (142 z potwierdzonym obiektem, 12 z kategorią domyślną).
- Panel `/admin/engine` + akcje serwerowe z `requireAdmin`; publiczna strona `/bot`.
- Wdrożenie: Dockerfile, docker-compose (worker/publisher/control/caddy, izolacja klucza serwisowego), bootstrap VPS, aktualizacja z automatycznym rollbackiem, kopie lokalne i opcjonalne poza serwerem, szablony env dev/staging/prod.
- Migracja SQL: **niepotrzebna** (istniejące tabele i kolumny).

## Weryfikacja (2026-11-26)

- `npm test`: 60 plików, 675 testów — zielone (w tym 35 testów silnika i 2 testy renderu panelu). `npm run typecheck` (aplikacja + silnik) — zielone. `npm run lint` — 0 błędów (10 starszych ostrzeżeń poza silnikiem). `next build` nieuruchomiony lokalnie (zajęty katalog `.next` przez serwer dev innej sesji) — sprawdzi CI.
- Przebieg na żywo (lokalna baza w katalogu tymczasowym, `ENGINE_ROLE=worker`, tryb publikacji `off`, odczyt publicznych danych Supabase, reguły prawne zatwierdzone **tylko w lokalnej bazie testowej**):
  - Wikidata: zapytania zweryfikowane — 3523 jednostki z kodem TERC i stroną, ~1400 instytucji kultury ze stroną.
  - TAURON Arena Kraków: sonda → L5 → kanał JSON-LD na stronach szczegółów → 9 wydarzeń przez geo (domyślny obiekt) → jakość → opisy → `ready`.
  - Sondowanie seedu: patrz sekcja „Wyniki przebiegu” niżej.
- Panel: render sprawdzony testem na prawdziwych odpowiedziach API silnika oraz wizualnie (statyczny podgląd, telefon). Nie sprawdzono na żywo z zalogowanym adminem.

## Wyniki przebiegu (2026-11-26, ok. 25 min, ~120 z 175 źródeł seedu w obróbce)

- Źródła: **13 aktywnych** (5 przez WordPress Tribe API, 8 przez schema.org), 15 zaakceptowanych regułą L5 (tylko lokalnie), 1 zablokowane przez robots.txt, 31 do decyzji (brak kanału strukturalnego rozpoznanego przy sondowaniu), 25 bez kanału z przyszłymi wydarzeniami, 0 zadań w dead-letter (1876 wykonanych).
- Najwydajniejsze: resursa.radom.pl (99), teatr.grudziadz.pl (77), wroclaw.pl (65), filharmoniakoszalinska.pl (46), progresja.com i stodola.pl (po 29), kalendarzimprez.plock.eu (23).
- Kandydaci: **358 gotowych** (`ready`), z czego 230 z wynikiem ≥0,85; 27 bez pewnej pinezki (`needs_geo`), 1 brak miasta, 4 odrzucone przez jakość (3 już rozpoczęte, 1 niepubliczne), 1 duplikat.
- Kategorie gotowych: kultura 118, **inne 105**, koncerty 84, stand-up 13, rodzinne 11, targi 11, imprezy 7.
- Obserwacje z przebiegu (wszystkie poprawione tego samego dnia, patrz niżej): wysoki udział „inne”, wystawy jako osobny wpis na każdy dzień, nietrafna kategoria domyślna (gala w teatrze jako koncert), wydarzenie w Görlitz przypisane do Zgorzelca, godzina 00:00 w opisach tras koncertowych.

## Poprawki jakości (2026-11-26, po przebiegu)

- **Kategorie:** nowe reguły (m.in. tenor/przeboje/kolędy/orchestra → koncerty, impro/komedia/przedstawienie/prelekcja/spacer/gra miejska → kultura, parkrun → sport, targ → targi, „1–3 lata”/maluch → rodzinne, andrzejki). Kategoria domyślna źródła tylko z ≥5 wydarzeń historii (≥70% udziału), nigdy dla gal/konferencji/szkoleń; w razie braku — podpowiedź z nazwy źródła (filharmonia/orkiestra/opera → koncerty, teatr/muzeum/galeria/biblioteka → kultura); kategoria z fallbacku obniża wynik o 0,1.
- **Serie dzienne:** ≥3 dni tego samego tytułu i miejsca z medianą odstępu ≤2 dni → jedno wydarzenie z datą końca (≤120 dni); serie z kilku stron API łączone sumą zakresu. Cotygodniowe powtórzenia zostają osobno. Opis: „Potrwa do …”.
- **Strażnicy:** `foreign_venue` (np. „(DE)”, Niemcy, Czechy), `not_event` (ogłoszenia typu „Specjalne ceny…”, „Nabór”), szersze `not_public` („spektakl zamknięty”, „uroczystość zamknięta”). Tag „Wynajem” (Teatr Grudziądz) oznacza zewnętrznego organizatora publicznego wydarzenia — świadomie **nie** blokuje.
- **Opisy:** bez „godz. 00:00”; koniec tego samego dnia jako „Zakończenie: godz. …”; bez podwójnych cudzysłowów.
- **Naprawiony błąd wykrywania zmian:** porównanie opierało się na `facts`, które geolokalizacja wzbogaca o współrzędne, więc każde pobranie uznawano za zmianę. Teraz `candidates.source_hash` (migracja v2 lokalnej bazy silnika — nie Supabase).
- **Efekt na tych samych danych** (powtórka zapisanych odpowiedzi, mniejszy zbiór niż przebieg na żywo): udział „inne” spadł z 29% (105/358) do 7% (16/222), koncerty 115, kultura 39; 176 z 222 gotowych z wynikiem ≥0,85; zablokowane poprawnie: 5× zamknięte, 3× ogłoszenie, 1× Görlitz, 2× już rozpoczęte.
- Testy: 60 plików, 675 testów, typecheck i lint czyste.

## Pilotaż lokalny (od 2026-11-27)

- Właściciel zdecydował, że do testów serwerem jest jego komputer (Windows, Node 24) i zezwolił w czacie na zapis i publikację w produkcyjnym Supabase. Konfiguracja: `engine/deploy/env/local-pilot.env` (ignorowany; `ENGINE_ENV=production`, start w `dry_run`, limit 50/dzień, próg 0,85, budżet 0 zł), `ENGINE_CONTROL_URL`/`ENGINE_CONTROL_TOKEN` w `.env.local`, uruchamianie przez `.claude/launch.json` (`engine-local` na 8787, `panel-dev` na 3005). Baza silnika: `engine/.data/engine.sqlite`.
- Logowanie do lokalnego panelu: e-mail i hasło (Google OAuth odsyła na produkcję, bo `localhost:3005` nie jest na liście przekierowań Supabase).
- Reguły L4–L6 zatwierdził właściciel w panelu (decyzja #18, 2026-11-27 18:41 UTC). Agent nie zatwierdza decyzji właściciela — próba została zablokowana przez klasyfikator bezpieczeństwa i tak ma zostać.
- **Naprawiony błąd panelu:** przyciski „Zatwierdź/Odrzuć” polegały na przesłaniu wartości przycisku; nie docierała, a brak wartości oznaczał odrzucenie. Dwie decyzje właściciela (#1 reguły, #17 krakow.pl) zapisały się błędnie jako odrzucone. Teraz każdy przycisk ma osobną akcję serwerową, brak decyzji = błąd bez zapisu, a „Sprawdź ponownie” po werdykcie właściciela otwiera nową decyzję (krakow.pl można tak przywrócić).
- Ograniczenia: działa tylko przy włączonym komputerze; strony organizatorów widzą domowe IP właściciela.
- **Przebieg testowy (dry_run, 2026-11-27):** ok. 4,4 tys. źródeł zarejestrowanych (Wikidata + seed), 7 aktywnych w pierwszej godzinie, 238 przebiegów publikacji w symulacji, 51 duplikatów odrzuconych — wszystkie sprawdzone ręcznie 22 to faktycznie te same wydarzenia co już opublikowane z paczek kuratorskich (inne tytuły, ten sam dzień/godzina/miasto). 0 zadań w dead-letter.
- Dodatkowe zabezpieczenia autopublikacji po przeglądzie próbki: `time_unknown` (koncert/stand-up/kabaret/mecz/impreza z samą datą, −0,2), `category_default_weak` (kategoria domyślna źródła z <85% historii, np. TAURON Arena 72% → CAVALIADA/IEM nie przechodzą jako „koncerty”, −0,2), `class_like` (zajęcia/kurs/nabór, −0,2). Seed zapisuje `categoryShare`.
- **Publikacja włączona 2026-11-27 ~19:50 UTC** (`ENGINE_PUBLISH_MODE=publish`, limit 50/dobę, próg 0,85). Autopublikacja włączona dla 6 przejrzanych źródeł: stodola.pl, progresja.com, tauronarenakrakow.pl, teatr.grudziadz.pl, rdk.rzeszow.pl, wroclaw.pl. Pierwsze wydarzenie opublikowane kontrolnie (Polyphia, Progresja) i sprawdzone: filtr publiczny, `event_sources.source_type='engine'` przyjęte przez bazę, strona `/koncerty/warszawa/…` zwraca 200 z opisem i linkiem do źródła.
- Pierwsza doba: **32 opublikowane** (31 wroclaw.pl, 1 Progresja) + 18 do moderacji (`/admin/review`) = limit 50. Wszystkie 32 sprawdzone publicznym klientem: realne wydarzenia, poprawne miejsca/daty/kategorie; jarmark „Kraina Koni” poprawnie scalony do 20.12. Jedna wątpliwa pozycja (zajęcia wokalne) — dodano regułę `class_like`.
- Limit podniesiony do 150/dobę na prośbę właściciela (2026-11-27 ~20:15). W 2 minuty: 101 opublikowanych + 52 do moderacji (wroclaw.pl 52/33, teatr.grudziadz.pl 33/19, TAURON 11, RDK Rzeszów 3, Progresja 1, Stodoła 1); 49 spoza Wrocławia sprawdzone publicznie. Wyścig równoległych zadań dał 153 zamiast 150 — naprawione blokadą zapisu w Publisherze (`withWriteLock`: limit, deduplikacja z Supabase i zapis wykonywane kolejno).
- Limit 300/dobę (2026-11-27 ~20:30, prośba właściciela). Kolejka gotowych wyczerpała się przed limitem: łącznie 121 opublikowanych + 179 do moderacji, 95 duplikatów, 0 błędów. Tempo zależy teraz od podaży (17 aktywnych źródeł), nie od limitu.
- Znalezione i naprawione: (1) WordPress Tribe na kalendarzimprez.plock.eu podaje `cost_details.values` bez separatora dziesiętnego („14000” = 140,00 zł) — cena z tekstu `cost` ma pierwszeństwo, cena >3000 zł → `price_implausible` (−0,3); 2 błędne rekordy (pending_review) poprawione przez ścieżkę aktualizacji silnika; (2) „Zwiedzanie Filharmonii…” → kultura (reguła przed „filharmonia → koncerty”); (3) aktualizacja istniejącego rekordu zachowuje stan moderacji i przenosi poprawioną kategorię.
- Autopublikacja dodatkowo: filharmoniakoszalinska.pl, kalendarzimprez.plock.eu (po przeglądzie próbek). filharmonia.szczecin.pl zostaje w moderacji (głównie cotygodniowe zwiedzanie).
- Uwaga: wroclaw.pl to portal miasta (kalendarz wielu podmiotów) — zaakceptowany jako L5 z seedu; właściwszą podstawą byłaby L6 (sektor publiczny). Do decyzji właściciela, czy portale miejskie traktować tak samo.

## Otwarte / następne kroki

1. Właściciel: decyzje D1–D3, D8 i dostępy A1–A5 (`access-and-decisions.md`).
2. Po VPS: `update.sh`, połączenie panelu, zatwierdzenie reguł w panelu, `pending_review` z limitem 100/dzień.
3. Obserwacja 14 dni (etap 4): jakość próbki, duplikaty, `needs_city`/`needs_geo`, regresje.
4. Rozszerzenia: kolejne adaptery (np. inne popularne wtyczki kalendarzy), katalogi instytucji kultury JST, własny geokoder przy skali, naprawy kodu w piaskownicy (etap 7).

## Znane ograniczenia

- Strony bez danych strukturalnych (sam HTML) nie są obsługiwane — to świadoma decyzja (pewność dat/miejsc ponad wolumen); trafiają do `no_integration`.
- Deduplikacja z Supabase porównuje tytuł/dzień/miasto i podobieństwo tytułu; zupełnie inne nazwy tego samego wydarzenia mogą przejść (jak w importerze kuratorskim) — moderacja w etapie 4 to wyłapie.
- Kategoria „inne” obniża wynik jakości (nie przejdzie autopublikacji przy progu 0,85). Pozostałe „inne” to głównie nazwy samych wykonawców spoza klubów muzycznych i nietypowe formaty (burleska, urodziny obiektu).
- Lokalnie przechowywane jest tylko 5 ostatnich surowych odpowiedzi na źródło (fiksturki diagnostyczne), więc powtórka pipeline'u z zapisanych danych nie odtwarza pełnego przebiegu.
- Kanał pinezek dla wydarzeń bez lokalizacji w schema.org: tylko dla źródeł z potwierdzonym obiektem (seed); pozostałe → `needs_geo`.
