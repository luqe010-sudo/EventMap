# Deployment

## Wydanie 2026-12-03 (noc, z main) — main wyrównane z produkcją, poprawki filtrów i mapy na telefonie

- Gałąź `claude/mapa-klastry-dac58e` (z PR #15 i #16) scalona do `main`; produkcję buduje automatyczne wdrożenie Vercel z `main`, więc od teraz `main` = produkcja. Wydanie do ewentualnego wycofania: `dpl_G9GqduYBwk75pxXH5WvytpSi3ikr` (`vercel promote dpl_G9GqduYBwk75pxXH5WvytpSi3ikr`).
- Zakres ponad poprzednie wydanie: lista terminu w stylu listy miejscowości, arkusz „Filtry wydarzeń” z tonalnym wyglądem aplikacji, panel mapy zwijany do samego nagłówka, usuwalne pigułki filtrów nad mapą (miejscowość, cena, termin, kategoria), brak przełączania na Odkryj przesunięciem po mapie, zdjęcie nagłówka stron miast bez paska 7 px. Szczegóły: [current-features.md](current-features.md). Bez migracji SQL, zmian w Supabase i nowych zmiennych Vercel.
- Przed scaleniem: typecheck, eslint bez błędów, 904 testy; zmiany sprawdzone w przeglądarce na lokalnym serwerze (409 px i 1280 px).
- Event Engine nie był zmieniany ani restartowany.

## Wydanie 2026-12-03 (noc, mapa) — mapa według „Mapa — zasady”

- `mapaimprez.pl` wskazuje `dpl_G9GqduYBwk75pxXH5WvytpSi3ikr`, zbudowane na Vercel z czystego eksportu commita `e123e18` (gałąź `claude/mapa-klastry-dac58e`, oparta na `claude/desktop-wide-layout` / PR #16), przez `vercel deploy --prod --skip-domain` i `vercel promote`. Wydanie do ewentualnego wycofania: `dpl_BeD3ey8XGbPyezwUEC3VD29KL5eB` (`vercel promote dpl_BeD3ey8XGbPyezwUEC3VD29KL5eB`). `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd.
- Zakres: mapa według specyfikacji „Mapa — zasady”: klastry do zoomu 14 (promień 56/48 px, pomarańczowe, „tys.”), lista z klastra, okrągłe pineski w palecie kategorii, pomarańczowa wybrana pineska, kamera bez ruchu przy zmianie filtrów, stare pineski podczas ładowania, lista obszaru z opóźnieniem 300 ms, Esc i klik w mapę zamykają podgląd, etykiety Przybliż / Oddal / Moja lokalizacja, grafitowa kartografia. Szczegóły i lista rzeczy niezrobionych: [current-features.md](current-features.md). Bez migracji SQL, zmian w Supabase i nowych zmiennych Vercel.
- Przed przełączeniem: typecheck, eslint bez błędów, 904 testy (testy crawlee Event Engine przechodzą uruchomione osobno), build Vercel (lokalnego `next build` nie uruchamiano). Przez `vercel curl` sprawdzono `/`, `/koncerty`, `/koncerty/warszawa`, `/jarmarki-bozonarodzeniowe`, `/api/events/markers`, stronę wydarzenia, manifest, `sitemap.xml`, `/admin` → 307 i 404 dla `/bot`. Po przełączeniu na domenie: `/`, `/koncerty`, `/api/events/markers`, `/sitemap.xml` → 200, `/bot` → 404, `www` → 307. Wyglądu mapy na produkcji nie sprawdzano w przeglądarce.
- Event Engine nie był zmieniany ani restartowany.

## Wydanie 2026-12-03 (noc, poprawki) — strona wydarzenia według makiety i poprawki szerokiego układu

- `mapaimprez.pl` wskazuje `dpl_BeD3ey8XGbPyezwUEC3VD29KL5eB`, zbudowane na Vercel z czystego eksportu commita `9743250` (gałąź `claude/desktop-wide-layout`, PR #16), przez `vercel deploy --prod --skip-domain` i `vercel promote`. Wydanie do ewentualnego wycofania: `dpl_FX6yLDLq9oQ2rCxWD2yxX5W13Xoj` (nocna produkcja z 03.12.2026; `vercel promote dpl_FX6yLDLq9oQ2rCxWD2yxX5W13Xoj`). `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd.
- Zakres: strona wydarzenia według makiety (prawa kolumna Kiedy / Cena, „Do kalendarza”, „Źródło informacji”, „W pobliżu”), kategorie w menu bocznym z ikonami i kolorami panelu wyszukiwania oraz „Więcej”, menu boczne na podstronach (`components/WidePage.tsx`), przewijalne i klikalne menu na mapie, miniatury na liście mapy z nowego `GET /api/events/images`, szkielet ładowania z menu bocznym, mniejsze karty „Polecane”, komunikat zamiast błędu strony bez WebGL. Szczegóły: [current-features.md](current-features.md). Bez migracji SQL, zmian w Supabase i nowych zmiennych Vercel.
- Przed przełączeniem: typecheck, eslint bez błędów, 904 testy, build Vercel (lokalnego `next build` nie uruchamiano). Przez `vercel curl` sprawdzono stronę główną (menu boczne, „Więcej (9)”), `/koncerty`, `/koncerty/warszawa`, `/warszawa/weekend`, kreator, `/jarmarki-bozonarodzeniowe`, `/regulamin` i `/login` (menu boczne), `/dla-organizatorow`, stronę wydarzenia (karta Kiedy, „Do kalendarza”, „W pobliżu”, „Podobne wydarzenia”), API wyszukiwania, `/api/events/images` (adres zdjęcia, `no-store`), manifest, mapę witryny, `/admin` → 307 i 404 dla `/bot`. Po przełączeniu te adresy i przekierowanie `www` sprawdzono na domenie, a stronę wydarzenia w przeglądarce na 1440 px.
- Event Engine nie był zmieniany ani restartowany.

## Wydanie 2026-12-03 (noc) — szeroki układ desktop

- Wskazywało `dpl_FX6yLDLq9oQ2rCxWD2yxX5W13Xoj`, zbudowane na Vercel z czystego eksportu commita `e136c76` (gałąź `claude/desktop-wide-layout`, PR #16, na bazie PR #15), przez `vercel deploy --prod --skip-domain` i `vercel promote`. Wydanie do ewentualnego wycofania: `dpl_B8PrZSfj1m5CkFt4E2cbtJH9VtNu` (wieczorna produkcja z 03.12.2026; `vercel promote dpl_B8PrZSfj1m5CkFt4E2cbtJH9VtNu`). `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd.
- Zakres: od 1024 px szeroki układ (`app/wide-layout.css`, `components/WideRail.tsx`, `components/WideHomeControls.tsx`) — górny pasek z wyszukiwarką i „Dodaj”, lewe menu, trzy kolumny na stronie głównej, listingach, stronie wydarzenia, stronach sezonowych i w kreatorze; poniżej 1024 px i na telefonie bez zmian. Zawiera też przeciągany panel mapy z commita `56bc658`. Szczegóły: [current-features.md](current-features.md). Bez migracji SQL, zmian w Supabase i nowych zmiennych Vercel.
- Przed przełączeniem: typecheck, eslint bez błędów, 904 testy, lokalny `next build`, build Vercel. Przez `vercel curl` sprawdzono stronę główną (menu boczne i wyszukiwarka w HTML), `/koncerty`, `/koncerty/warszawa`, `/warszawa/weekend`, kreator, `/jarmarki-bozonarodzeniowe`, `/sylwester`, stronę wydarzenia, API wyszukiwania, manifest, mapy witryny, `/admin` → `/login?next=%2Fadmin` i 404 dla `/bot`. Po przełączeniu te same adresy i przekierowanie `www` sprawdzono na domenie, a stronę główną w przeglądarce na 1440 i 375 px.
- Event Engine nie był zmieniany ani restartowany.

## Wydanie 2026-12-03 (wieczór) — aplikacyjny wygląd i strona mapy z listą

- `mapaimprez.pl` wskazuje `dpl_B8PrZSfj1m5CkFt4E2cbtJH9VtNu`, zbudowane na Vercel z czystego eksportu commita `7a897b2` (gałąź `claude/clever-rhodes-ad1832`, PR #15), przez `vercel deploy --prod --skip-domain` i `vercel promote`. Wydanie do ewentualnego wycofania: `dpl_EdmzSRNyAjthJN9izMxTpFMKjBey` (produkcja z 03.12.2026, 14:07; `vercel promote dpl_EdmzSRNyAjthJN9izMxTpFMKjBey`). `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd.
- Zakres: warstwa stylów `app/app-ui.css` (tonalne powierzchnie zamiast obrysów, płaski desktop bez tła i ramki), pływający dolny pasek z „Zapisane”, kreator krok po kroku, strona mapy z listą „N wydarzeń w tym obszarze” (telefon: panel pod mapą, desktop: lista obok pełnej mapy, `#mapa`), uporządkowana strona wydarzenia. Szczegóły: [current-features.md](current-features.md). Bez migracji SQL, zmian w Supabase i nowych zmiennych Vercel.
- Przed przełączeniem: typecheck, eslint bez błędów, 904 testy, lokalny `next build`, build Vercel. Przez `vercel curl` sprawdzono stronę główną, `/koncerty`, `/koncerty/warszawa`, `/warszawa/weekend`, kreator, stronę wydarzenia, API wyszukiwania, manifest, mapy witryny, `/admin` → `/login?next=%2Fadmin`, 404 dla `/bot` i obecność nowych stylów w CSS. Po przełączeniu te same adresy i przekierowanie `www` sprawdzono na domenie, a stronę mapy (`/#mapa`) w przeglądarce na 375 px.
- Event Engine nie był zmieniany ani restartowany.

## Wydanie 2026-12-03 — prostsza wyszukiwarka i poziomy publikacji Event Engine

- `mapaimprez.pl` wskazuje `dpl_B2MKmc55cUnCMGoP8ZFJer6BYZ9d`, zbudowane na Vercel z czystego eksportu commita `e349bc4` (gałąź `release/2026-12-03`, PR #14), przez `vercel deploy --prod --skip-domain` i `vercel promote`. Wydanie do ewentualnego wycofania: `dpl_BCciy4jyz3HeoNxya8RFKuN2XSsE` (produkcja z 01.12.2026; `vercel promote dpl_BCciy4jyz3HeoNxya8RFKuN2XSsE`). `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd.
- Zakres portalu: rząd kategorii „Wszystkie” + wszystkie kategorie według liczby nadchodzących wydarzeń („Inne” na końcu, `lib/category-popularity.ts`), „Więcej” z kategoriami i ceną, zasięg jako suwak w polu miejsca, własny zakres dat pod wyszukiwarką. Bez migracji SQL i nowych zmiennych Vercel.
- Przed przełączeniem: typecheck, 904 testy, eslint bez błędów; build Vercel. Przez `vercel curl` (w Git Bash z `MSYS_NO_PATHCONV=1`, inaczej ścieżki typu `/koncerty` są zamieniane na ścieżki Windows) sprawdzono stronę główną (rząd „Wszystkie” … „Więcej”), `/koncerty`, `/koncerty/warszawa`, `/warszawa/weekend`, API wyszukiwania, obie mapy witryny, kreator, manifest, `/admin` → `/login?next=%2Fadmin` i 404 dla `/bot`. Po przełączeniu te same adresy i przekierowanie `www` sprawdzono na domenie.
- Event Engine (osobna ścieżka): lokalny pilot zrestartowany na tym samym kodzie ok. 13:55 (VPN potwierdzony, wyłącznik przez CLI, migracja SQLite v7). Opis: [event-engine/STATE.md](event-engine/STATE.md).

## Wydanie 2026-12-01 — Event Engine 2.0 i jedna karta dla powtarzających się terminów

- `mapaimprez.pl` wskazuje `dpl_7K3aA84Pjs11FKiE64vVd9Q5bUxd`, zbudowane na Vercel z czystego eksportu commita `75618b1` (gałąź `release/2026-12-01`, PR #13), przez `vercel deploy --prod --skip-domain` i `vercel promote`. `www.mapaimprez.pl` przekierowuje kodem 307 jak dotąd. Wydanie do ewentualnego wycofania: `dpl_EQoKoM9rPb7Ua8nKMcv5G3XqUKrN` (z 30.11.2026, `main` po scaleniu `fix/engine-pilot-quality`).
- Przed przełączeniem: typecheck, 877 testów, lint bez błędów, lokalny `next build`. Przez `vercel curl` sprawdzono stronę główną, stronę miasta z etykietami „jeszcze N terminów”, stronę wydarzenia z „Inne terminy w tym miejscu”, API wyszukiwania, manifest (`display: browser`), kreator, mapę witryny, przekierowanie `/admin` do logowania i 404 dla usuniętego `/bot`. Po przełączeniu te same adresy sprawdzono na domenie.
- Bez migracji, nowych zmiennych środowiskowych i zmian w Supabase. Propozycja migracji serii (`docs/event-series-proposal.sql`) czeka na ręczne wykonanie. Event Engine działa osobno (lokalny pilot) i nie był restartowany; poprawka czytnika HTML działa dopiero po restarcie silnika.
- Uwaga dla lokalnych buildów z `NEXT_DIST_DIR`: Next dopisuje wtedy katalog typów do `tsconfig.json`; tej zmiany nie commitujemy.

## Manifest mobilny

Produkcja korzysta z `dpl_AXG9S9WKrPRZ6jioGFaHU3qhAxyv` zbudowanego z commita `37ea2e8b8d6038aae9d8ae0c85da60826c6ef933` na gałęzi `codex/discovery-release-2026-11-28`. Poprzednie wydanie to `dpl_4mAroLXJChvPrRnzV4SpyHdTHEei`. Po publikacji potwierdzono manifest, przekierowanie `/wroclaw/w-weekend` i wspólny wariant kart na listach tematycznych i sezonowych.

Po wdrożeniu sprawdź, czy `/manifest.webmanifest` zawiera `"display":"browser"`. Jeśli urządzenie nadal uruchamia wcześniej dodaną ikonę w osobnym oknie, sprawdź otwarcie strony bezpośrednio w przeglądarce. Przy ponownym dodawaniu skrótu w Safari wybierz otwieranie w przeglądarce.

## Spójne obrysy po filtrowaniu — 2026-11-28

- Domena `mapaimprez.pl` wskazuje wydanie `dpl_4mAroLXJChvPrRnzV4SpyHdTHEei`, zbudowane z lokalnego commita `ebd40863ebacbdd6be6e9c1236999eea61a88a92` na gałęzi `codex/discovery-release-2026-11-28`. Wydanie do ewentualnego wycofania to `dpl_bbduQvYR72Hfv3kcyuHn23vcRKcZ`.
- Przeszło 694 testy i build Vercel. Na telefonie sprawdzono filtrowanie i przejście na stronę miasta, a na komputerze fokus sortowania. Po publikacji potwierdzono nowe style na domenie oraz działanie list, regulaminu i kreatora.

## Odkrywanie wydarzeń na produkcji — 2026-11-28

- MapaImprez.pl i `www.mapaimprez.pl` wskazują gotowe wydanie `dpl_bbduQvYR72Hfv3kcyuHn23vcRKcZ`. Domena `www` przekierowuje do głównej kodem 307 z zachowaniem ścieżki i parametrów. Poprzednie wdrożenie do ewentualnego wycofania to `dpl_FTouaw8DyXJN2SfRecuBirUjFnNs`. [Wydanie w Vercel](https://vercel.com/luqe010-1961s-projects/event-map/bbduQvYR72Hfv3kcyuHn23vcRKcZ).
- Źródła wydania zapisano lokalnie w `3a4f56ba2c6571000fab59405fb23146e17cfa1d` na gałęzi `codex/discovery-release-2026-11-28`. Bazą był produkcyjny commit `3a5008d` ze zmianą wyglądu kart. Vercel zbudował 311 plików z eksportu commita. Wydanie aplikacji korzysta z istniejącej bazy i konfiguracji. Runtime Event Engine oraz GitHub pozostają osobnymi ścieżkami wdrożenia. [Procedura Vercel](https://vercel.com/docs/cli/deploy).
- Przeszły 694 testy i TypeScript. Podgląd oraz domena produkcyjna przeszły po 17 prób HTTP i odbiór w Chromium na szerokości 390 px. W czasie odbioru mapa witryny tematów zwracała 28 adresów, a kreator zwracał osiem z dziesięciu dopasowanych bezpłatnych wydarzeń w promieniu 25 km od Wrocławia w bieżący weekend. [Kreator](https://mapaimprez.pl/co-dzis-robimy) · [Mapa witryny tematów](https://mapaimprez.pl/sitemap-odkrywaj.xml).

## Publikacja wydarzeń zatrzymana — 28.11.2026

Profil lokalnego pilota engine/deploy/env/local-pilot.env ma ENGINE_PUBLISH_MODE=off; Publisher jest również wstrzymany w trwałym stanie SQLite. Zachowaj oba ustawienia przy uruchamianiu lub aktualizacji pilota, dopóki właściciel wyraźnie nie zleci wznowienia. Harmonogram Codex eventmap-codzienne-uzupe-nianie-wydarze jest PAUSED. Ta zmiana operacyjna została wykonana lokalnie.

## Odkrywanie wydarzeń — 2026-11-27

- Frontend używa obecnej publicznej konfiguracji Supabase. Zmiana nie wymaga migracji, nowych sekretów ani klucza do modelu AI. Zbuduj aplikację w trybie izolowanym tak jak w `checks.yml`.
- Na podglądzie sprawdź HTML tematu miejskiego, temat bez wyników, mapę witryny i kreator na telefonie. Użyj anonimowej sesji w docelowej konfiguracji, aby potwierdzić aktualne uprawnienia odczytu publicznych wydarzeń, źródeł i tagów. Sprawdź opóźnienie oraz ruch odczytu w Vercel i Supabase przy rzeczywistej wielkości katalogu.
- Frontend i Event Engine wdraża się osobno. Moduł klasyfikacji współdzielony z frontendem jest pakowany wraz z kodem Engine. [Runbook Engine](event-engine/RUNBOOK.md).
- Po udostępnieniu stron można obserwować ruch i konwersje w dotychczasowej usłudze GA4 oraz filtrować raport Search Console według URL-i intencji. [Analityka odkrywania](discovery.md) · [Raport Search Console](search-console.md).

## Event Engine — 2026-11-26 (przygotowane, niewdrożone)

- Nowe opcjonalne zmienne Vercel (serwerowe, nie `NEXT_PUBLIC_*`): `ENGINE_CONTROL_URL`, `ENGINE_CONTROL_TOKEN`. Bez nich `/admin/engine` pokazuje instrukcję, reszta aplikacji działa bez zmian.
- Silnik wdraża się osobno na VPS: `engine/deploy/bootstrap-vps.sh`, potem `engine/deploy/update.sh` (build z tagiem commita, test dymny, healthcheck, automatyczny rollback). Klucz serwisowy Supabase tylko w `engine/deploy/secrets/publisher.env` na VPS. Instrukcja: [event-engine/RUNBOOK.md](event-engine/RUNBOOK.md).
- `npm run typecheck` sprawdza też `engine/tsconfig.json`; testy silnika są w `engine/test` (vitest).
- Moduł AI silnika (2026-11-27): zmienne `ENGINE_AI_*` tylko w env silnika (nie w Vercel). Od 2026-12-01 lokalny pilot używa `ENGINE_AI_PROVIDER=opencode` (darmowe modele OpenCode przez opencode CLI ≥ 1.18, `npm i -g opencode-ai`; zmienne `ENGINE_AI_MODEL`, `ENGINE_AI_TASK_MODELS`, `ENGINE_AI_OPENCODE_BIN`). Zapasowo `ollama` (serwer na `127.0.0.1:11434`, `ENGINE_AI_CONTEXT_TOKENS`). Obraz Dockera nie zawiera opencode. `codex` działa wyłącznie na maszynie z zalogowanym Codex CLI. Na VPS bez karty graficznej: `off` albo `openai` (`ENGINE_AI_BASE_URL`, `ENGINE_AI_API_KEY` tylko w env silnika) — wybór chmury to decyzja właściciela. Szczegóły: [event-engine/ai-module.md](event-engine/ai-module.md).
- Crawlee w silniku (2026-11-30): nowe zależności produkcyjne `@crawlee/basic`, `@crawlee/utils`, `@crawlee/memory-storage` (3.18.2, przypięte) — obraz silnika instaluje je przez `npm ci --omit=dev`; frontend ich nie importuje. Opcjonalne zmienne silnika `ENGINE_EXPLORE_BATCH_SIZE`, `ENGINE_EXPLORE_CONCURRENCY`, `ENGINE_EXPLORE_MAX_REQUESTS_PER_SITE`. Szczegóły: [event-engine/architecture.md](event-engine/architecture.md).
- Sloty silnika (2026-11-30): opcjonalna zmienna `ENGINE_AGENT_CAPS` (np. `integration=16`) podnosi limit wybranego agenta ponad 1/3 `ENGINE_WORKER_CONCURRENCY`; 4 sloty zawsze zostają dla pozostałych agentów. Lokalny pilot: 28 slotów, integracja 16.
- Lokalny pilotaż silnika (2026-11-28): autostart po zalogowaniu przez zadanie Windows „MapaImprez Event Engine” (`engine/deploy/windows/`), limit `ENGINE_PUBLISH_DAILY_CAP=1000`. Obsługa: [event-engine/RUNBOOK.md](event-engine/RUNBOOK.md) §11.
- Event Engine od 2026-12-05: `ENGINE_OPENVERSE` (`off` domyślnie, `dry_run`, `on`), `ENGINE_OPENVERSE_DAILY_CALLS`, `ENGINE_OPENVERSE_BACKFILL_BATCH` tylko w env silnika (bez konta i bez klucza). Migracja SQLite v9 (`image_picks`) wykonuje się sama przy starcie. W Supabase nic się nie zmienia. Szczegóły: [event-engine/RUNBOOK.md](event-engine/RUNBOOK.md) §9.
- Event Engine od 2026-12-03: `ENGINE_PUBLISH_MIN_LEAD_DAYS` (domyślnie 2) wstrzymuje nowe wydarzenia, które skończą się przed indeksacją; opcjonalny `ENGINE_GSC_CREDENTIALS_FILE` (tylko kontener publisher) i `ENGINE_GSC_SITE` włączają wyjątek dla zaindeksowanych stron miast. Szczegóły: [event-engine/RUNBOOK.md](event-engine/RUNBOOK.md) §9.

## Płatne polecanie z datą końca — 2026-11-23

- Migracja `supabase/migrations/20261123210000_events_featured_until.sql` dodaje `events.featured_until`, uzupełnia datę dla istniejących rekordów `is_featured` (koniec dnia wydarzenia, maks. 30 dni) i w jednej transakcji łata dwa fragmenty `guard_organizer_event_write` (lista kolumn + zakaz ustawiania przy insercie organizatora). Bez łatki każdy zapis organizatora kończyłby się błędem „Event schema changed”.
- Kolejność: najpierw migracja (`npx supabase db query --linked -f supabase/migrations/20261123210000_events_featured_until.sql`), potem regeneracja `database.types.ts` i dopiero wtedy wdrożenie kodu — kod czyta i filtruje `featured_until`, więc bez kolumny publiczne zapytania by padały.
- Wykonano 2026-11-23 na EventMap (`db query --linked -f`, bez `db push` i bez zmiany historii migracji). Przed wykonaniem odczyt potwierdził oba fragmenty wyzwalacza. Po wykonaniu: kolumna `timestamptz`, wyzwalacz zawiera nowe fragmenty, `search_path=pg_catalog` i SECURITY INVOKER bez zmian, 3 aktywne polecenia, 0 bez daty (2 wyróżnione wydarzenia z przeszłości wygasły). Test w transakcji wycofanej wyjątkiem: zwykły insert organizatora przechodzi, insert z `featured_until` i update `featured_until` są blokowane („Protected event insert/update fields”), brak pozostałych danych testowych. `gen types` dał plik identyczny z `database.types.ts`.
- Rollback: `docs/featured-until-rollback.sql` (najpierw wycofać kod).
- Manifest/testy pakietu ochrony zapisu organizatora z 16.11 porównują treść funkcji — po tej migracji zgłoszą zmianę treści; to oczekiwane.

## Panel Organizatora na produkcji — 2026-11-16

`mapaimprez.pl` i `www.mapaimprez.pl` wskazują gotowe wdrożenie `dpl_9oD5ZAh8y1B3BMUwYFbYBkr3UVP7`. Poprzednia wersja do ewentualnego wycofania to `dpl_Aspz8CKnz8qVZLMfajYVyHDD2AkL`. Produkcyjny build ze źródeł był sprawdzony przed przełączeniem domen. Paczka zawierała 15 zmienionych i 2 nowe pliki Panelu Organizatora oraz 222 pliki o skrótach zgodnych z poprzednią produkcją.

18 prób HTTP przed przełączeniem i 17 po przełączeniu potwierdziło m.in. osiem ścieżek wymagających logowania, zachowanie filtrów, odrzucenie błędnego identyfikatora, stronę logowania i publiczne wyszukiwanie, mapę oraz sitemapę. Adres `www` przekierowuje do domeny głównej kodem 307, zachowując ścieżkę i zapytanie. Próby aplikacji wykonano bez logowania. Uprawnienia i zapisy sprawdzono osobno w testach SQL. Publikacja z lokalnych źródeł nie tworzy commita ani nie aktualizuje repozytorium GitHub. [Produkcja](https://mapaimprez.pl) · [Odbiór SQL](organizer-account-upgrade-proposal.md).

## Sesja Panelu Organizatora

Middleware dla `/organizer` i podstron korzysta z bieżącego URL i klucza publicznego Supabase. Przy sprawdzaniu wdrożenia otwórz podstronę panelu po wygaśnięciu tokenu dostępu. Odnowiona sesja powinna działać na kolejnej podstronie, a odpowiedź ustawiająca cookies sesji powinna zawierać `Cache-Control: private, no-store` z pozostałymi dyrektywami SDK. [Buforowanie odpowiedzi Supabase SSR](https://supabase.com/docs/guides/auth/server-side/advanced-guide).

Wersja aplikacji z atomowym rozszerzeniem konta wymaga funkcji `public.upgrade_my_organizer_account(text)` w docelowym projekcie Supabase. Najpierw wdróż i sprawdź SQL oraz odśwież typy, następnie opublikuj kod aplikacji. [Kolejność wdrożenia i wycofania](organizer-account-upgrade-proposal.md).

## Region funkcji — 2026-11-01

`vercel.json` ustawia region `fra1`, bo projekt Supabase EventMap działa w `eu-central-1`. Publikacja nie wymaga nowych zmiennych środowiskowych ani migracji.

## Jedenasty pakiet — 2026-10-08

Poprawka wyboru lokalizacji nie wymaga nowych zmiennych środowiskowych ani migracji. Kod i testy można wysłać niezależnie od przygotowanego SQL. Pliki `docs/organizer-write-hardening-{proposal,rollback,tests}.sql` są osobnym pakietem do przeglądu, bez automatycznego wykonania podczas builda lub pushu. Wymagają jawnego zatwierdzenia, spełnienia guardów katalogu, kontrolowanego odbioru i zachowania manifestu instalacji dla testów/rollbacku.

Nie wykonywać lokalnego buildu z fikcyjną konfiguracją jako wersji do publikacji. [Wyniki oraz ograniczenia](repair-package-11-2026-10-08.md). Pełne A04, rozproszona analityka A08 i rzeczywiste sesje Auth pozostają oddzielnymi zadaniami.

## Dziesiąty pakiet i wysłanie zaległych zmian — 2026-10-08

Pakiet obejmuje historię wyszukiwania, potwierdzanie akcji organizatora, formularze profilu/ustawień, warszawskie filtry dat, kompletne odczyty zapisów i obsługę błędu wylogowania. Nie wymaga migracji, nowych zmiennych środowiskowych ani zmian Auth/SMTP. Przy publikacji budować z konfiguracją docelowego środowiska; fikcyjne wartości izolowanego CI służą wyłącznie weryfikacji.

Do Git trafiają aplikacja, testy, workflow oraz dokumentacja/propozycje SQL. `.env.local`, `.vercel`, scratch, test_strony i vercel-diagnostics są lokalne i wyłączone. Historyczne propozycje oraz rollbacki w docs nie są migracjami do automatycznego uruchomienia. Uprawnienia edycji organizatora i pełne A04 wymagają osobnego zatwierdzenia i odbioru.

Lokalny cache Next.js zgłosił EPERM podczas pierwszej próby builda; końcowy odbiór odbywa się w świeżej kopii źródeł. [Raport sprawdzeń, GitHub i aktualne ograniczenia](repair-package-10-2026-10-08.md). Push do GitHub i publikacja w Vercel mają oddzielne potwierdzenia.

## Wdrożenie RLS po zatwierdzeniu — 2026-10-06

SQL lokalizacji/analityki wdrożono na EventMap o 21:20 CEST, testy po zmianie przeszły 21:21 CEST i wycofały wszystkie fixture. Dokładnie trzy zmiany policies, pozostałe osiem kolekcji bez zmian; typy wygenerowane ponownie, identyczne z obecnym kontraktem. [Raport, hashe, odbiór i przygotowany rollback](supabase-rls-hardening-release-2026-10-06.md). Rollback pozostaje niewykonany; nie uruchamiać historycznego SQL ponownie ani lokalnego baseline na produkcji. Frontend/Vercel/SMTP bez zmian, publiczne odczyty HTTP 200/no-store. Dalszy pakiet zabezpieczeń edycji i pełny Auth wymagają osobnego odbioru. Poniższy opis niewykonanej propozycji jest historyczny.

## Testy obecnego Supabase i następna poprawka — 2026-10-06

Za zgodą użytkownika wykonano transakcyjne próby RLS na EventMap `jifeontwlybxkghbzcry`, bez Auth API/e-maili. CLI exit 0, wszystkie fixture wycofano; dziewięć katalogów schematu/grantów nie zmieniło się. [Raport](supabase-rls-tests-2026-10-06.md) opisuje cztery potwierdzone luki bezpieczeństwa i jeden błąd funkcjonalny. [Propozycja RLS](supabase-rls-hardening-proposal.sql), [rollback](supabase-rls-hardening-rollback.sql) i [testy po zmianie](supabase-rls-hardening-tests.sql) są przygotowane, ale niewykonane i wymagają osobnego zatwierdzenia SQL według AGENTS.md. Nie wykonywać lokalnego baseline na produkcji ani ponownie uruchamiać historycznych propozycji. Obecny frontend/deployment pozostaje ten sam; rzeczywiste JWT/Auth/SMTP i pełna checklista nie są zaliczone.

## Pakiety ósmy i dziewiąty — produkcja 2026-10-06

A04 feedback/A07 oraz A08/A09/D06 opublikowano jako `dpl_Dh4QrPip3RxwCg843Zk14NCKb5T1`; obie domeny wskazują gotowy deployment. Build i 23 kontrole HTTP przed/po promocji przeszły. [Raport, zakres i rollback](production-release-packages-8-9-2026-10-06.md). Bez SQL, zmian konfiguracji Production, commita i push; D08 nadal czeka na uruchomienie w GitHub. Klient zgody/trackera i endpoint wdrożono razem: stary kontrakt bez analyticsConsent i UUID sesji jest odrzucany; przeładowanie pobiera nowy klient. Nie wymaga nowych zmiennych ani zależności.

Zaufany nagłówek IP jest używany tylko przy wbudowanym VERCEL=1. Poza Vercel wszyscy dzielą koszyk unidentified. Limiter/dedup nie są trwałe ani rozproszone. Bezpośredni INSERT Supabase omija endpoint; check publication i INSERT są odrębne. Pełny A08 wymaga osobnej propozycji uprawnień/RPC i odbioru; [szczegóły](event-analytics.md). Statystyki i filtry admina zwiększają koszt odczytów: odebrać latencję, nullable błędy, niższe max_rows i równoległość na staging.

[CI](ci.md) przeszło lokalne npm ci, 417 testów, lint/typy/build w świeżej kopii bez .env, z dummy config i blokadą usług. GitHub/Linux i branch protection nie zostały odebrane. Dummy build nie jest artefaktem do publikacji.

Końcowy lokalny build również przeszedł z blokadą sieci. Podgląd: 127.0.0.1:3000, PID startowy **13564**, logi scratch/mvp-package-9-production.out.log i .err.log. Ósmy preview 4580, przejściowy 2440 i syntetyczne fixture 19040/7416 zatrzymano po sprawdzeniu polecenia. PID może być ponownie użyty: przed zatrzymaniem sprawdzić command line. Origin localhost ustawiono wyłącznie w procesie, bez zmiany .env.local. Poniższe PID-y/odbiór opisują starsze pakiety.


## Ósmy pakiet — historyczny lokalny odbiór przed publikacją

Pakiet częściowego zapisu i A07 jest zapisany lokalnie, bez nowego deploymentu i bez commita. Wymaga wspólnego wdrożenia actions admina/organizatora, feedback/form/notice i wszystkich publicznych konfiguracji dynamic/no-store. Nie wymaga nowych zmiennych, SQL ani zależności. Build i 328 testów przeszły; regresje i ograniczenia są w [postępie](mvp-progress-2026-10-05.md).

Publiczny SSR, cztery API, aliasy i sitemap nie zatrzymują starej publikacji w ISR/CDN. Zwiększa to odczyty Supabase — po przyszłym wdrożeniu zmierzyć koszt i latencję; cache można przywrócić dopiero wraz ze sprawdzoną invalidacją i ustalonym SLA. Otwarta strona klienta nadal wymaga odświeżenia. Odbiór prawdziwych sesji i kontrolowanego wycofania wydarzenia jest osobny od odczytowego smoke bez konta.

Lokalny produkcyjny Next działa na `127.0.0.1:3000`, PID przy uruchomieniu **4580**, logi `scratch/mvp-package-8-production.out.log` i `.err.log`. Przed zatrzymaniem sprawdzić aktualne command line, bo PID może być użyty ponownie. Poprzedni podgląd **2140** zweryfikowano po poleceniu i HTML EventMap, następnie zatrzymano przed buildem. `NEXT_PUBLIC_SITE_URL=http://localhost:3000` ustawiono wyłącznie w procesie build/start; `.env.local` zachowano. Fixture na 3001 jest tylko tymczasowym odbiorem syntetycznego formularza i zostaje zatrzymany po QA.

[Propozycja transakcji A04](event-write-transaction-proposal.md) jest osobnym projektem, nie migracją do uruchomienia. Nowa prywatna tabela i wersja wydarzenia wymagają zgody według AGENTS.md; bez zatwierdzonego SQL i testów staging nie zastępować bieżących writerów nieistniejącym RPC. W tej sesji wykonano tylko odczyt katalogu Supabase, bez zmiany RLS/konfiguracji Auth/SMTP.

## Produkcja — publikacja 2026-10-06

Na prośbę użytkownika opublikowano dotychczasowe lokalne zmiany w istniejącym projekcie Vercel. `https://mapaimprez.pl` oraz `https://www.mapaimprez.pl` wskazują gotowy deployment `dpl_5iqZnjkeVDe5crmATm1q1gzLJ7wi`. Zdalny build ze źródeł i kontrola po przełączeniu domen przeszły. Dodano produkcyjny `NEXT_PUBLIC_SITE_URL` i pojedynczy wymagany callback recovery w Supabase. Nie wykonano migracji bazy. Szczegóły, wyniki i poprzednia wersja do rollbacku: [raport wdrożenia](production-release-2026-10-06.md).

Starsze sekcje niżej opisują historyczne lokalne odbiory; ich stwierdzenia o braku publikacji nie opisują już obecnej produkcji. Pełny odbiór wiadomości e-mail, SMTP i sesji Auth/RLS pozostaje otwarty.

## Odzyskiwanie hasła i obsługa konta — lokalny pakiet 2026-10-06

Pakiet dodaje `/forgot-password`, callback `/auth/recovery` i `/auth/reset-password`, wspólny formularz oraz moduły `lib/auth-password-actions.ts`, `lib/password-recovery.ts` i `lib/auth-origin.ts`. W produkcyjnym runtime `NEXT_PUBLIC_SITE_URL` jest obowiązkowe dla odzyskiwania hasła i Google OAuth. Musi wskazywać origin tego deploymentu, np. `https://mapaimprez.pl`; brak lub niepoprawna wartość przerywa akcję Auth zamiast budować callback z nagłówka żądania. Lokalny podgląd po `next build`/`next start` również działa w trybie production, więc powinien mieć `NEXT_PUBLIC_SITE_URL=http://localhost:3000`. Preview i staging wymagają własnego originu oraz oddzielnej konfiguracji Auth.

Poprawka usuwania zapisów pokazuje pending/błąd i zachowuje kartę po błędzie RPC; wygasła sesja wraca do listy przez logowanie. Navbar zwraca anonimowe menu przy błędzie Auth lub profilu, logując go po stronie serwera. Publiczna etykieta weryfikacji opisuje wyłącznie profil organizatora (`organizers.is_verified`). Zmiany kodu nie wymagają migracji bazy.

Podczas publikacji dodano do allowlisty Supabase produkcyjny callback `/auth/recovery` z `next`, zachowując istniejące callbacki. Szablonu recovery i SMTP nie zmieniano ani nie potwierdzono przez odczyt CLI. Nie wykonano prawdziwej wiadomości i pełnego resetu przez e-mail ani odbioru staging. Nadal odebrać link poprawny, wygasły, ponownie użyty oraz otwarty w innej przeglądarce; testy kodu i ekranów nie potwierdzają dostarczania poczty. Szczegóły przepływu: [Auth](auth.md).

## Ujednolicenie kart listy i talii — 2026-10-06

`EventCardContent` jest wspólną prezentacją zdjęcia i treści dla `EventCard` oraz dekoracyjnych podglądów `EventVenueDeck`. Tylne karty mają pełny układ wydarzenia, a front ma tę samą szerokość listy co pojedyncza karta. Stage rezerwuje przestrzeń podglądów ujemnym marginesem równym bocznemu paddingowi; gutter/spread wynoszą 24/72 px na desktopie i 32/60 px na telefonie. Mobilne obszary wyboru mieszczą się w widocznych 16-pikselowych marginesach. Kategorie zachowują wysokości 36/38 px, a talia nie ma obrotu ani widocznych dolnych kontrolek. Gest, klawiatura, lokalizacja nad kartami i pojedynczy kontroler zapisu pozostają.

**165/165 testów w 16 plikach** oraz końcowy build z typami/lint (0 błędów, 15 ostrzeżeń) przeszły. Odbiór dev obu motywów przy 1440 px potwierdził po 922 × 178 px dla frontu talii i pojedynczej karty. Przy 360/390/768/1100/1440 px szerokości obu kart wynoszą odpowiednio 313/343/689/1021/922 px, z jednakowymi obrazami i bez poziomego overflow strony. Oba mobilne obszary wyboru działały bez poziomego przewijania; szczegóły „Koniec Świata” fokusowały tytuł, a Escape zachował kartę 2, link i URL. Desktop potwierdził wybór boczny i klawiaturę. Odświeżony produkcyjny podgląd potwierdził po 922 × 178 px przy 1440 px, szerokość 343 px przy 390 px, pełną treść tylnych kart, brak dolnych kontrolek i overflow oraz wybór Ethno 3 i ArrowLeft do „Koniec Świata” 2 bez poziomego przewijania. Przywrócono ciemny motyw. Fizycznego gestu palcem nie testowano. Zmiana nie wymaga migracji, zależności ani zmiennych środowiskowych; bez commita i publikacji.

Aktualny produkcyjny Next działa na `http://localhost:3000`, wyłącznie `127.0.0.1:3000`, PID przy uruchomieniu **4020**. Logi: `scratch/ui-unified-cards-production.out.log` i `scratch/ui-unified-cards-production.err.log`. Dev 22192 i jego bieżący child 12664 zatrzymano po sprawdzeniu command line przed buildem; poprzedni produkcyjny 22296 też jest zatrzymany. PID-y mogą być ponownie używane, dlatego przed zatrzymaniem zawsze sprawdzić rzeczywiste command line. Nie uruchamiać dev i buildu jednocześnie na wspólnym `.next`.

## Mniejsze kategorie i prosta talia boczna — poprzedni odbiór 2026-10-06

Obecny wariant zachowuje kolory kategorii, ale zmniejsza ich przyciski do 36 px na desktopie i 38 px na telefonie. Talia pokazuje równoległe, przygaszone karty po bokach bez obrotu, dolnych przycisków z tytułami, strzałek nawigacji i widocznego licznika. Wybór działa przez odsłonięte krawędzie, poziomy gest i klawiaturę; nazwa miejsca pozostaje nad kartami. Boczne podglądy są przycinane w stage, na telefonie przy granicy ekranu. Ukryty licznik i natywne przyciski krawędzi zachowują obsługę czytnika ekranu.

Zmiana obejmuje istniejące komponenty i style; nie wymaga nowych zależności, migracji ani zmiennych środowiskowych. **164/164 testy w 16 plikach**, końcowy build z typami/lint (0 błędów, 16 ostrzeżeń) i `git diff --check` przeszły. Odbiór dev potwierdził oba motywy, wysokości kategorii 36/38 px, brak poziomego overflow przy 360/390/768/1100/1440 px, wybór bocznych kart, klawiaturę i powrót tej samej karty/fokusu po Escape ze szczegółów. Nie ma widocznych dolnych kontrolek; podglądy pozostają równoległe. Fizycznego gestu palcem nie testowano. Dev 2444/16416 i poprzedni produkcyjny 21592 zostały zatrzymane po sprawdzeniu command line. Poniższy poprzedni odbiór opisuje wcześniejszy wariant UI. Nie uruchamiać dev i buildu jednocześnie na wspólnym `.next`.

Poprzedni produkcyjny Next działał na `http://localhost:3000`, wyłącznie `127.0.0.1:3000`, PID przy uruchomieniu **22296**, zatrzymany przed kolejną zmianą. Logi: `scratch/ui-simple-deck-production.out.log` i `scratch/ui-simple-deck-production.err.log`. Po odświeżeniu przeglądarki potwierdzono kategorię 36/38 px, brak dolnych kontrolek, boczny wybór Ethno przy 390 px bez overflow oraz powrót klawiaturą do poprzedniej karty; obserwowane transformacje były poziome bez obrotu. Zmiany pozostały lokalne, bez publikacji na hostingu i bez commita.

## Kolory kategorii i animowane talie — poprzedni odbiór 2026-10-06

Do wspólnego buildu należą `SearchPanel`, `EventVenueDeck`, `lib/event-venue-deck.ts`, integracja w `HomePage` oraz `app/search-panel.css` i `app/event-venue-deck.css`, importowane w layoucie po discovery. Pakiet nie wymaga migracji ani nowych zmiennych środowiskowych. Polecane i podobne wydarzenia nadal używają `EventCarousel`; talie zastępują wyłącznie grupy miejsc na głównej liście.

Kategorie używają ponownie indywidualnych kolorów. Talia zachowuje warstwy keyed event.id, animuje promocję do frontu, pokazuje podglądy z obu stron i pozwala je wybrać. Nazwa miejsca jest nad kartami; stopka zawiera samą nawigację. Pakiet nie dodaje zależności ani zmian bazy.

**164/164 testy w 16 plikach**, `npm run build` z kontrolą typów/lint (0 błędów, 16 ostrzeżeń) i `git diff --check` przeszły. Przeglądarka potwierdziła oba motywy, brak overflow przy 360/390/768/1100/1440 px, własny termin/cenę/kategorię w URL, ruch warstw, boczne przyciski, szybką klawiaturę, talię dwukartową i zachowanie karty/fokusu przy Escape ze szczegółów. Fizycznego gestu nie testowano; helpery obejmują próg, kierunek i interpolację. Pierwszy build zatrzymały uprawnienia lokalnego cache `.next`; ponowienie z dostępem do cache zakończyło się sukcesem.

Poprzedni produkcyjny podgląd działał na `http://localhost:3000`, tylko `127.0.0.1:3000`, PID przy uruchomieniu **21592**. Logi: `scratch/ui-deck-refinement-production.out.log` i `scratch/ui-deck-refinement-production.err.log`. Odświeżony podgląd potwierdził boczny wybór karty 1→2 / 4 przy 390 px i brak overflow. Historyczny podgląd 17880 i dev 6008/12664 są zatrzymane. Zmiany nie zostały opublikowane na hostingu ani zacommitowane.

## Szósty pakiet MVP — wyszukiwanie i dostępność, 2026-10-05

Pakiet nie wymaga migracji ani nowych zmiennych środowiskowych. W deployment muszą trafić wspólnie `lib/event-search.ts`, `lib/public-search-params.ts`, zmienione publiczne API/route'y SSR, `HomePage`, hook dostępności mobilnego workspace oraz `lib/event-directions.ts`. Wyszukiwanie miasta bez promienia i jego okolicy z promieniem korzysta ze wspólnego modelu listy, punktów mapy i liczników. Sortowanie pełnej puli poprzedza paginację i limit 300 kart.

Pula po filtrach SQL ma limit 50 000 kandydatów; mapa dopuszcza 10 000 poprawnych punktów. Przekroczenia zgłaszają błąd, zamiast udawać pełny wynik. Przy rosnącym katalogu sprawdzić czas, liczbę żądań do Supabase i koszt pobierania całej puli dla każdego endpointu. Błędy listy, mapy i kategorii mają niezależne ponowienie; licznik punktów nie obejmuje wydarzeń bez współrzędnych. Bez centrum miasta dostępny pozostaje tryb „W mieście”, a promień i odległość są wyłączone.

Końcowa weryfikacja: **149/149 testów w 14 plikach**, poprawny `npm run build` obejmujący typy i lint (0 błędów, 15 ostrzeżeń). Pierwsza próba buildu została zatrzymana przez uprawnienia lokalnego cache `.next` w sandboxie; ponowienie z uprawnieniem do tego cache zakończyło pełny build. Nie zmieniano konfiguracji środowiska ani bazy. Wyniki piątego pakietu poniżej są historyczne.

Lokalne API potwierdziło Wrocław: 15 wyników miejskich, 14 w promieniu 5 km i 18 w promieniu 100 km, również w Bielawie, Nysie i Opolu. Produkcyjny podgląd po kontrolowanej lokalnej awarii odtworzył przez przyciski ponowienia 16 kart i count 16 dla 73 km; search/markers/category-counts dały 16/16/16, wszystkie rekordy published/public/nieanulowane. Odświeżenie zachowało 73 km/nearest. Wcześniej potwierdzono też 50 km/nearest po odświeżeniu.

Przeglądarka potwierdziła oba motywy i brak poziomego overflow przy 360/390/768/1100/1440 px, fokus/tytuł szczegółów i historię wstecz/dalej. Escape z karty wraca do listy, z podglądu mapy do mapy i jej przycisku wywołującego, a z mapy do listy. Produkcyjny Next działa na `http://localhost:3000`, tylko `127.0.0.1:3000`, PID przy uruchomieniu **1828**; przed zatrzymaniem potwierdzić command line. Logi: `scratch/localhost-preview.out.log` i `scratch/localhost-preview.err.log`. Zrzuty zapisano w katalogu wynikowym wskazanym w [handoff](context-handoff-2026-10-05.md).

Ponowienie błędu kategorii i listy oraz mobilny powrót klawiaturą przeszły na lokalnym podglądzie. Testy TSX/SSR używają automatycznego runtime JSX w Vitest. Guard zapisu profilu organizatora wykrywa UPDATE bez zmienionego wiersza, ale nie naprawia RLS. Fizyczny telefon/GPS, pełna sesja Auth i pozostałe RLS nadal wymagają odbioru przed publikacją.

Użytkownik potwierdził, że osobne środowisko testowe nadal nie istnieje. Następny etap to uzgodnione przygotowanie [staging](staging-proposal.md) i wykonanie [checklisty Auth/RLS](mvp-release-checklist-2026-10-05.md), w tym realnych sesji i równoległych RPC. Nie utworzono kont testowych ani nie wykonano nowego SQL. Frontend nie został opublikowany na hostingu.

## Pakiet spójności UI — 2026-10-05

Pakiet nie wymaga migracji ani nowych zmiennych środowiskowych. `app/layout.tsx` importuje `app/discovery.css` po `app/globals.css`; oba pliki muszą znaleźć się w buildzie. Discovery jest wspólną definicją publicznych kart, filtrów, typografii i odstępów dla obu motywów. `lib/event-presentation.ts` współdzieli formaty daty, ceny, lokalizacji i odległości między `EventCard` oraz `EventCarousel`.

W piątym pakiecie lokalny build z kontrolą typów i 65 testów przeszły. W przeglądarce sprawdzono oba motywy, brak poziomego overflow strony w szerokościach 360, 390, 768, 1100 i 1440 px, przewijanie karuzel oraz rozwijanie filtrów. Potwierdzono działanie bezpośredniego linku do wydarzenia z importowanym slugiem zawierającym wielkie litery oraz poprawną szerokość szczegółów na telefonie. Odbiór ma cztery sekcje filtrów na desktopie, dwie kolumny do 1100 px i jedną do 760 px, mobilny przycisk „Filtry” z nazwą dostępną „Cena i promień”, pięć kafelków hero i marginesy mobilne po 16 px. Sidebar ma osobne karty mapy, nadchodzących wydarzeń i kategorii. Szósty pakiet uzupełnia fokus/Escape mobilnego workspace; przed publikacją pozostają realne sesje Auth/zapisów, dalszy odbiór klawiatury i próby na fizycznym telefonie. Szczegóły: [postęp MVP](mvp-progress-2026-10-05.md).

Pakiet mobilnych filtrów i stanów wyników nie wymaga migracji ani nowych zmiennych środowiskowych. Przed publikacją sprawdzić zwijanie filtrów na telefonie, puste wyniki, doładowanie i ponowienie po błędzie sieci, osobno dla listy i mapy. Kontrolowana awaria i ponowienie listy/mapy przeszły na lokalnym podglądzie; próby zrywania połączenia, gestów i GPS na fizycznym telefonie pozostają do odbioru.


## Staging i odbiór MVP

Pakiet karuzel nie wymaga migracji. Pełne przejście rejestracji z potwierdzeniem e-mail i onboarding Google trzeba odebrać na staging. [RPC zapisów](saved-events-rpc-proposal.md) wdrożono do EventMap po zgodzie właściciela 2026-10-05. Aktualny frontend wymaga tych funkcji; testy SQL przeszły w transakcji z wycofaniem fixture. Nie wykonywano `db push` ani nie zmieniano historii migracji. W nowym środowisku najpierw przygotować właściwy schemat i funkcje. Historyczny SQL używa CREATE FUNCTION, dlatego ponowne wykonanie zatrzyma się zamiast nadpisywać istniejące definicje.

Propozycja osobnego środowiska: [staging-proposal.md](staging-proposal.md). Brak projektu testowego został ponownie potwierdzony przez użytkownika. Scenariusze i oczekiwane wyniki zapisano w [checkliście premiery](mvp-release-checklist-2026-10-05.md), lecz nie wykonano ich w sesjach staging. Przed publikacją uruchom `npm test`, kontrolę TypeScript, lint i build; po konfiguracji staging wykonaj próby Auth/RLS oraz przepływy telefonu. Testy jednostkowe nie używają kont produkcyjnych.

## Uruchomienie lokalne

Wymagane zależności:

- Node.js zgodny z Next.js 15.
- npm.
- Dostęp do projektu Supabase.

Instalacja:

```bash
npm install
```

Start developerski:

```bash
npm run dev
```

Drugi serwer deweloperski w tym samym folderze (np. równoległy podgląd) powinien mieć własny katalog buildu, żeby nie dzielić `.next` z pierwszym: `NEXT_DIST_DIR=.next-alt npx next dev -p 3007` (konfiguracja `next-dev-alt` w `.claude/launch.json`). Bez zmiennej `next.config.ts` używa domyślnego `.next`; katalogi `.next-*` są w `.gitignore`.

Build produkcyjny:

```bash
npm run build
```

Start po buildzie:

```bash
npm run start
```

Lint:

```bash
npm run lint
```

Skrypt `lint` korzysta z ESLint CLI oraz konfiguracji `eslint.config.mjs`; nie uruchamia interaktywnego `next lint`.

## Lokalny staging w planie Free — 2026-10-06

Użytkownik potwierdził Free; dwa aktywne projekty wykorzystują limit. [Propozycja staging](staging-proposal.md) wskazuje teraz lokalny wariant z PG17/Auth/PostgREST/Mailpit bez nowego abonamentu. [Config](local-staging-config.toml) jest zapisany w odizolowanym `scratch/local-staging/supabase/config.toml`, bez linku do hosted projektu. API 54331, DB 54332, Mailpit 54334, osobny frontend 3001; potwierdzanie e-mail włączone, automatyczne migracje/seed wyłączone.

`supabase init --workdir E:\EventMap\scratch\local-staging` stworzył wyłącznie pliki. `status` poprawnie wczytał config, po czym zgłosił brak Docker/Podman. Nie uruchomiono usług, migracji ani testów kont. [Preflight](local-staging-preflight.md) opisuje brak runtime i ograniczenie 8 GiB RAM/~1,1 GiB wolnej pamięci. SQL baseline musi zostać przedstawiony i zatwierdzony osobno według AGENTS.md; nie kopiować przyrostowych migracji ani produkcyjnego `.env.local` do automatycznego startu. Vercel Preview nie ma dostępu do localhost tego komputera. SMTP/Google w chmurze nadal wymagają osobnego odbioru.

## Supabase CLI

CLI jest zainstalowane lokalnie jako zależność deweloperska projektu w wersji 2.119.0, zapisanej w `package.json` i `package-lock.json`. Po `npm install` można je uruchomić z katalogu projektu:

```bash
npx --no-install supabase --version
npx supabase login
```

Logowanie należy wykonać interaktywnie; tokenów nie zapisujemy w repozytorium. Samo zainstalowanie CLI nie oznacza uwierzytelnienia do projektu ani uprawnień do bazy. Docker jest potrzebny do uruchamiania lokalnego stosu Supabase, nie do samego sprawdzenia wersji CLI. CLI może zapisywać konfigurację w katalogu użytkownika `.supabase`, więc uruchomienie w ograniczonym sandboxie może wymagać dodatkowych uprawnień do tego katalogu.

Instalacja lokalna jest wspierana w [oficjalnej dokumentacji Supabase](https://supabase.com/docs/guides/local-development/cli/getting-started).

## Zmienne środowiskowe

Kod wymaga:

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
NEXT_PUBLIC_SITE_URL=https://mapaimprez.pl
CLOUDINARY_URL=
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Alternatywnie dla klucza publicznego kod obsługuje:

```bash
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

W `.env.local` obecne są publiczne zmienne Supabase. Nie należy dodawać service role key do kodu klienta ani do zmiennych `NEXT_PUBLIC_*`.

`NEXT_PUBLIC_SUPABASE_URL` powinien mieć format samego originu projektu Supabase:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://PROJECT_ID.supabase.co
```

Nie ustawiaj tu endpointu REST, np. `https://PROJECT_ID.supabase.co/rest/v1`. Kod normalizuje URL do originu, ale poprawna wartość zmiennej środowiskowej ułatwia diagnozę logów Vercel i Supabase.

`NEXT_PUBLIC_SITE_URL` jest wymagane w produkcji dla stabilnych callbacków Google OAuth i odzyskiwania hasła. Ustaw poprawny origin HTTP/HTTPS bez danych uwierzytelniających; na publicznej produkcji użyj HTTPS. Fallback z nagłówków działa wyłącznie w development. Dla lokalnego `next start` ustaw origin podglądu jawnie. Nie mieszaj `localhost` i `127.0.0.1` w jednym przepływie PKCE, ponieważ mają oddzielne cookies.

Dla lokalnego produkcyjnego podglądu w PowerShell ustaw wartość w środowisku procesu przed buildem i startem:

```powershell
$env:NEXT_PUBLIC_SITE_URL = "http://localhost:3000"
npm run build
npm run start -- --hostname 127.0.0.1
```

Podgląd otwieraj jako `http://localhost:3000`, zgodnie ze skonfigurowanym originem. W tym pakiecie nie zmieniano `.env.local`; ustawienie procesu nie nadpisuje wartości produkcyjnej w tym pliku.

### Google OAuth

W Google Cloud Console autoryzowany redirect URI klienta webowego powinien wskazywac callback Supabase:

```text
https://PROJECT_ID.supabase.co/auth/v1/callback
```

W Supabase Dashboard, w `Authentication -> URL Configuration`, dodaj do Redirect URLs:

```text
https://mapaimprez.pl/auth/callback
http://localhost:3000/auth/callback
```

Jesli lokalna aplikacja dziala na innym porcie, ten callback tez musi byc dodany. Plik pobrany z Google Cloud w formacie `client_secret_*.json` nie jest potrzebny aplikacji i nie moze trafic do repozytorium ani deploymentu; wzorzec jest ignorowany przez `.gitignore`.

### Odzyskiwanie hasła: callback i wiadomość

W Supabase `Authentication -> URL Configuration` dodaj do Redirect URLs callback recovery dla używanych originów, wraz z parametrem `next` wysyłanym przez aplikację:

```text
https://mapaimprez.pl/auth/recovery\?next=**
http://localhost:3000/auth/recovery\?next=**
```

Staging i inne lokalne porty wymagają własnych wpisów; nie kieruj testowego deploymentu do produkcyjnego originu. Aplikacja zawsze przekazuje `redirectTo` w postaci `/auth/recovery?next=...`. Wymaganie allowlisty i użycie `resetPasswordForEmail`/`updateUser` opisuje [Password-based Auth](https://supabase.com/docs/guides/auth/passwords).

Wpisy zachowują dokładny origin i ścieżkę callbacku, a dopasowanie zmiennej wartości `next` dotyczy tylko query string. `\?` oznacza literalny znak zapytania w składni glob Supabase, zaś `**` obsługuje również znaki separatorów w zakodowanym celu powrotu. Nie zastępuj tego szerokim wildcardem całej domeny lub ścieżki. Składnię opisują [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls); przed odbiorem sprawdź rzeczywiste dopasowanie do URL wysłanego przez aplikację.

W szablonie **Reset password** zalecany jest link kierujący bezpośrednio do callbacku aplikacji:

```html
<a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery">Ustaw nowe hasło</a>
```

`RedirectTo` ma już `?next=...`, dlatego nowe parametry zaczynają się od `&`. Callback sprawdza `type=recovery` i weryfikuje token po stronie serwera; ta ścieżka umożliwia otwarcie wiadomości w innej przeglądarce bez pierwotnego cookie PKCE. Definicje zmiennych i model weryfikacji opisują [Email Templates](https://supabase.com/docs/guides/auth/auth-email-templates). Domyślny `ConfirmationURL` także jest obsługiwany w wariancie PKCE, ale wymaga originu i przeglądarki z verifierem; ograniczenie opisuje [PKCE flow](https://supabase.com/docs/guides/auth/sessions/pkce-flow).

Stan SMTP, limity i rzeczywiste dostarczenie do kontrolowanej skrzynki trzeba potwierdzić w uzgodnionym środowisku. W ramach zleconej publikacji 6 października dodano wyłącznie produkcyjny wpis `https://mapaimprez.pl/auth/recovery\?next=**`. Lokalny wpis recovery i powyższy szablon nadal są instrukcją, nie zapisem wykonanej konfiguracji. Dalszych zmian SMTP, szablonów lub innych ustawień Auth nie wykonywać bez uzgodnionego zakresu.

Upload obrazów wydarzeń używa Cloudinary po stronie serwera. Wymagane są:

```bash
CLOUDINARY_URL=
```

Alternatywnie można ustawić konfigurację Cloudinary jako osobne zmienne:

```bash
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Opcjonalnie można ustawić folder dla obrazów wydarzeń:

```bash
CLOUDINARY_EVENT_FOLDER=eventmap/events
```

`CLOUDINARY_URL` i `CLOUDINARY_API_SECRET` nie mogą być ustawione jako zmienne `NEXT_PUBLIC_*`, bo zawierają sekret używany do podpisywania uploadu.

Google Analytics jest skonfigurowany bez dodatkowej zmiennej środowiskowej. Identyfikator `G-60019N4V87` jest używany w `components/CookieConsent.tsx`, a skrypt GA ładuje się dopiero po zgodzie użytkownika w bannerze cookies.

## Supabase

16 listopada 2026 r. w EventMap zastosowano pakiety [ochrony zapisu organizatora](organizer-write-hardening-proposal.md) i [atomowego rozszerzania konta](organizer-account-upgrade-proposal.md). Wykonano `db query` z jawnym ref projektu. Testy obu pakietów zakończyły się pełnym rollbackiem danych testowych. Odczyt katalogowy potwierdził uprawnienia nowej funkcji, a wygenerowane typy dodały jej sygnaturę. Kod panelu i onboardingu opublikowano po odbiorze SQL.

5 października 2026, po zgodzie użytkownika, wykonano na połączonej bazie EventMap wąski hotfix rejestracji z `docs/security-hotfix-registration-proposal.sql`. Weryfikacja potwierdziła ograniczenie nowych ról do user/organizer, aktywny trigger, ustalony search_path i brak bezpośredniego EXECUTE dla anon/authenticated. Nie zmieniano istniejących kont, tabel ani kolumn. Poprawkę zastosowano przez `db query`, bez `db push` i bez oznaczania historii migracji. Pełny test rejestracji na staging pozostaje do wykonania. Raport: `docs/database-security-audit-2026-10-05.md`.

Projekt jest połączony z Supabase CLI lokalnie przez katalog `supabase/.temp`. Repozytorium zawiera przyrostowe migracje w `supabase/migrations`, ale nie pełny baseline pustej bazy; staging wymaga uzgodnionego odtworzenia rzeczywistego schematu, grantów, funkcji i triggerów.

Typy bazy są wygenerowane w:

```bash
database.types.ts
```

Komenda używana dla aktualizacji typów:

```bash
npx supabase gen types typescript --project-id jifeontwlybxkghbzcry > database.types.ts
```

Ta komenda wymaga dostępu sieciowego i zalogowanego Supabase CLI albo tokena Supabase.

## Kroki deploymentu aplikacji

1. Skonfiguruj zmienne środowiskowe w platformie hostingowej.
2. Upewnij się, że RLS policies w Supabase pozwalają na scenariusze opisane w `docs/auth.md` i `docs/database.md`.
3. Upewnij się, że tabela `categories` ma rekordy używane przez formularze.
4. Upewnij się, że konto admina ma rekord `profiles` z `role = 'admin'`.
5. Uruchom `npm run build`.
6. Wdróż aplikację jako standardową aplikację Next.js.

## Cache i limity Vercel

Publiczne szczegóły, listingi i sitemapy XML są dynamiczne. Wyszukiwanie `/`, `/{category}` lub `/{city}`, `/{category}/{city}` i geolokalizacja odczytują query params do pierwszych wyników SSR. Panele zalogowanych użytkowników pozostają dynamiczne.

Publiczne endpointy `/api/events/search`, `/api/events/markers`, `/api/events/category-counts` i `/api/events/[id]`, sitemapy i aliasy mają `Cache-Control: no-store, max-age=0`. Endpointy prywatne `/api/account/*`, akcje auth i panele także nie powinny być cache'owane.

Actions admina/organizatora używają `revalidatePublicEventCache()` po mutacjach, także przed source/moderation followupami i gdy wynik mógł się zatwierdzić przed utratą odpowiedzi. Nie obiecywać aktualizacji już otwartego widoku bez odświeżenia.

### Cache punktów mapy

Automatyczne rozsuwanie pinezek podczas przybliżania wdrożono jako `dpl_Aspz8CKnz8qVZLMfajYVyHDD2AkL`. W przeglądarce potwierdzono, że pinezki przy Targach Kielce pojawiają się osobno po otwarciu przybliżonej mapy. Poprzednie wdrożenie to `dpl_Ehyz7kuG9E2LmSxEBFfggyzsDoMS`.

Rozsuwanie pinezek wdrożono jako `dpl_Ehyz7kuG9E2LmSxEBFfggyzsDoMS` na bazie aktualnego wtedy `main` (`0ba9544`). W przeglądarce otwarto sześć pinezek przy Targach Kielce. Poprzednie wdrożenie produkcyjne to `dpl_BFJpAAVk5uJJxQkrsegjvPkTpApj`.

10 listopada 2026 wdrożono nowe skupiska na mapaimprez.pl jako `dpl_Fo9FGuDTa55DE2KqdLGjzWqmK4pt`, a wersję z ikonami i dopasowanym obrysem jako `dpl_FDdFdFoqj558zC9FBLM9vXzJBzQp`. Produkcyjna mapa wyświetliła 298 wydarzeń. Cache oczekuje na konfigurację sekretu i webhooków. Wdrożenie sprzed zmian mapy to `dpl_BHg3mgnHNd3ku2RYAigjwTYKhvVT`.

Cache punktów jest opcjonalny. Po włączeniu serwer współdzieli pakiet między żądaniami do `/api/events/markers`. Odpowiedź HTTP nadal ma `Cache-Control: no-store, max-age=0`. Odświeżenie po zapisie w panelu działa przez tag Next.js. Webhooki obsługują zapisy poza aplikacją, w tym import redakcyjny i edycję w panelu Supabase. Zapasowy limit świeżości wynosi 5 minut i dotyczy kolejnych żądań, także przy niedostępności webhooka. [Next.js Data Cache](https://nextjs.org/docs/15/app/api-reference/functions/unstable_cache), [Vercel Data Cache](https://vercel.com/docs/runtime-cache/data-cache).

1. Wygeneruj długi losowy token dla danego środowiska. Zapisz go w Vercel jako serwerową zmienną `EVENTMAP_MAP_CACHE_SECRET` i wykonaj deployment tego środowiska. Przechowuj token poza repozytorium i poza zmiennymi `NEXT_PUBLIC_*`.
2. W Supabase Dashboard → Database Webhooks utwórz po jednym webhooku dla `public.events`, `public.categories`, `public.locations` i `public.cities`. W każdym wybierz `INSERT`, `UPDATE` i `DELETE`. Ustaw metodę `POST`, URL `https://<host-środowiska>/api/events/markers/revalidate` oraz nagłówek `Authorization` z wartością `Bearer <token>`. Użyj tokenu z kroku 1 i hosta wdrożenia korzystającego z tego samego projektu Supabase. Konfiguracja odbywa się w Dashboardzie, bez uruchamiania SQL z repozytorium. [Supabase Database Webhooks](https://supabase.com/docs/guides/database/webhooks).
3. Na staging pobierz ten sam zestaw punktów dwa razy i sprawdź w metrykach odczyt współdzielonego pakietu bez ponownego pełnego zapytania do Supabase. Sprawdź też odpowiedź bez poprawnego tokenu. Taka próba ma zostać odrzucona.
4. Na staging opublikuj wydarzenie w panelu aplikacji i sprawdź nową odpowiedź `/api/events/markers`. Wycofaj je bezpośrednio w Supabase, sprawdź dostarczenie webhooka i upewnij się, że punkt zniknął w kolejnym odczycie. Sprawdź zmianę koloru kategorii lub współrzędnych lokalizacji oraz działanie daty, ceny i promienia. Przy wstrzymanym webhooku sprawdź odświeżenie po upływie 5 minut.

Wyłączenie cache wymaga usunięcia `EVENTMAP_MAP_CACHE_SECRET` ze środowiska, ponownego deploymentu i wyłączenia webhooków kierowanych do tego wdrożenia. Endpoint punktów wraca wtedy do bezpośrednich odczytów Supabase.

## SEO po wdrozeniu

Po wdrozeniu sprawdz:

- `https://mapaimprez.pl/robots.txt` powinien zwracac `text/plain` i wskazywac `https://mapaimprez.pl/sitemap.xml`;
- `https://mapaimprez.pl/sitemap.xml` powinien zwracac indeks sitemap;
- w Google Search Console sprawdz stan `sitemap.xml` i zglos mape, jesli jej brakuje;
- sprawdz raport indeksowania pod katem `Soft 404`, `Odkryto, obecnie nie zaindeksowano` i `Przeslano i zindeksowano`;
- stare adresy `/wydarzenie/[slug]` i `/wydarzenia/[slug]` powinny zwracac 308 do kanonicznego URL-a wydarzenia albo 404 dla nieistniejacego sluga.

Raport `npm run seo:gsc` uruchamia się poza wdrożoną aplikacją. Do Vercel nie dodawaj klucza konta ani tokenu raportowego. Zobacz [konfigurację Search Console](search-console.md).

## Hosting

Potwierdzony 6 października 2026 hosting to istniejący projekt Vercel `event-map`, ID `prj_81CpZTzncBaxsfLON8BL1EmQ54cW`, scope `team_vyoQ4GWSlHKpesAjASF9LuTW` (`luqe010-1961s-projects`), Node.js 24.x. Domeny produkcyjne to `https://mapaimprez.pl` i `https://www.mapaimprez.pl`. Powiązanie lokalnego repozytorium zapisano w ignorowanym `.vercel/repo.json`.

`NEXT_PUBLIC_SITE_URL=https://mapaimprez.pl` dodano do Vercel Production przed zdalnym buildem. Pozostałe zmienne Supabase i Cloudinary są zarządzane w Vercel; ich wartości nie trafiają do repozytorium. `.vercelignore` wyklucza lokalny build, `.env*`, pliki klienta Google, konfigurację CLI, importery, dane scrapingu, SQL, dokumentację, testy i diagnostykę. Paczka aplikacji zawiera źródła oraz publiczne assety. Weryfikacja `vercel deploy --dry --format=json` wykazała 188 wpisów (ok. 3,97 MB), bez tych wykluczonych plików.

Wdrożenie wykonuje zdalny build ze źródeł przez `vercel deploy --prod --skip-domain`; po weryfikacji gotowej wersji `vercel promote` przełącza domeny. Nie należy używać lokalnego `--prebuilt` z buildem dla localhost. Publikacja przez CLI nie tworzy commita ani nie wypycha zmian do GitHub, dlatego późniejszy automatyczny build z Git musi zawierać te same źródła.

## Seed danych

Repozytorium zawiera przyrostowe migracje SQL oraz pomocniczy seed demonstracyjny:

```bash
supabase/seed-demo-events.sql
```

Seed dodaje przykładowe lokalizacje, wydarzenia publiczne oraz wpisy `event_sources`. Używa slugów `demo-*`, więc może być uruchamiany ponownie bez dublowania tych samych wydarzeń.

Przykładowe uruchomienie przez Supabase CLI:

```bash
npx supabase db query --linked --file supabase/seed-demo-events.sql
```

Komenda wymaga zalogowanego Supabase CLI albo zmiennej `SUPABASE_ACCESS_TOKEN`. Tokenów Supabase nie należy zapisywać w repozytorium.

Dla działania paneli i formularzy potrzebne są przynajmniej:

- rekordy w `categories`;
- rekord admina w `profiles`;
- opcjonalnie rekordy `organizers` i `organizer_users` dla kont organizatorów;
- aktywne `city_pages` dla stron miast.

## Elementy wymagające potwierdzenia

- Strategia migracji bazy.
- Strategia seedowania kategorii.
- Konfiguracja Supabase Auth w panelu Supabase.
- CI/CD.
- Monitoring błędów i logów.

## Lokalne zasilanie wydarzeń — 2026-10-29

Oprawa `EventVisual` wymaga deploymentu źródeł wraz z `app/event-visual.css`, `lib/event-cover-media.ts`, manifestem `data/media/editorial-photos.json` i ośmioma plikami `public/images/editorial/`. Nie wymaga nowych zmiennych ani zmian bazy. `.vercelignore` wyklucza lokalne skrypty, paczki `data/content-supply/` i niewykorzystane `assets/event-illustrations/`, zachowując używaną bibliotekę zdjęć i manifest praw.

Redakcyjny import uruchamia się przez `node --env-file=.env.local scripts/import-curated-events.mjs --file <paczka.json>`, najpierw bez zapisu. Zapis wymaga `EVENTMAP_IMPORT_WRITE=1` oraz `--apply`. Serwerowy klucz `EVENTMAP_SUPABASE_SERVICE_ROLE_KEY` pozostaje wyłącznie w ignorowanym lokalnym środowisku. Paczki mają źródła i czas weryfikacji; importer nie wykonuje SQL ani migracji. Szczegóły i odbiór: [content-supply.md](content-supply.md).

Codzienne zadanie w czacie Codex korzysta z lokalnego checkoutu, sieci i dostępu do bazy. Komputer i aplikacja muszą działać. Nie jest to cron hostowany w Vercel. Nowe dane są widoczne przy kolejnym pobraniu publicznych endpointów `no-store`; nie wymagają deploymentu. Nie obiecuj samoczynnego odświeżenia otwartych już widoków.

### Publikacja mediów — 1.11.2026

Po wyraźnej zgodzie właściciela wdrożono `dpl_5FdEtNHdYRV7e2WtEbc7kHg2wHUm` przez zdalny build źródeł oraz `vercel promote`. Domeny mapaimprez.pl i www potwierdzono publicznym odbiorem. Paczka: 216 plików / 5 077 824 B, osiem zdjęć, bez danych importu i sekretów. `.vercelignore` dodatkowo wyklucza .github oraz rootowe AGENTS.md, AUDIT.md, PROJECT_BRIEF.md i README.md. Zmian środowiska, Auth i bazy nie było. Odbiór: [raport](event-media-release-2026-11-01.md).

## Pakiet audytu 2026-11-01

Pakiet opublikowano 1 listopada 2026 na wyraźne polecenie właściciela. Końcowy deployment: dpl_97HoVYrcU87oe5hHGupWmJvDhfVs. Potwierdzono 19/19 kontroli produkcyjnych: 404 nieznanych tras, 307 paneli bez sesji, 308 wielkich liter, odpowiedzi 400 API, pojedynczy description i nagłówki bezpieczeństwa. Podstawowa CSP zachowuje obecną integrację map i analityki. Raport i punkt wycofania: [site-audit-release-2026-11-01.md](site-audit-release-2026-11-01.md). .vercelignore wyklucza także zagnieżdżone worktree .claude.

Region hostingu pozostawiono bez zmian: najpierw właściciel potwierdza region Supabase i położenie funkcji Vercel. Nie ujawniać kluczy ani nie zmieniać regionu na podstawie samego audytu. SQL w docs/site-audit-data-proposal-2026-11-01.sql jest propozycją, nie został uruchomiony; kończy się ROLLBACK. Duplikaty i brakujące centra wymagają zatwierdzonych UUID oraz danych źródłowych. Odbiór kont: rejestracja użytkownika/organizatora, logowanie/reset, zapis/odpis wydarzenia, tworzenie i edycja zgłoszenia, cofnięcie opublikowanego do moderacji, próba dostępu do cudzych wydarzeń oraz panelu admina. Wymaga przygotowanych kont testowych; nie wykonano na produkcji.
