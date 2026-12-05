# Event Engine — RUNBOOK

## 1. Uruchomienie lokalne (development, bez Dockera)

```powershell
Copy-Item engine/deploy/env/development.env.example engine/deploy/env/development.env
# uzupełnij NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY (publiczne) i ENGINE_CONTROL_TOKEN (32+ znaki)
node --env-file=engine/deploy/env/development.env engine/src/main.ts run
```

- Stan: `node engine/src/main.ts status`; jedno zadanie: `node engine/src/main.ts once discovery.probe '{"sourceId":3}'`.
- Panel lokalnie: w `.env.local` dodaj `ENGINE_CONTROL_URL=http://127.0.0.1:8787` i ten sam `ENGINE_CONTROL_TOKEN`, potem `npm run dev` i `/admin/engine`.
- W development `ENGINE_PUBLISH_MODE=publish` jest zablokowane w kodzie. Nie podawaj klucza serwisowego lokalnie, jeśli nie testujesz zapisu.

## 2. Pierwsze wdrożenie na VPS

Wymagania: VPS z Ubuntu 24.04, 2 vCPU, 4 GB RAM, 40 GB dysku (propozycje w `budget.md`), domena `engine.mapaimprez.pl` (rekord A).

1. Jako root: `bash engine/deploy/bootstrap-vps.sh <URL repozytorium>` — Docker, firewall (22/80/443), automatyczne aktualizacje, użytkownik `engine`, klon, szablony env, losowy `ENGINE_CONTROL_TOKEN`, jednostka systemd.
2. Uzupełnij `/opt/mapaimprez/engine/deploy/env/common.env` (publiczne dane Supabase, kanał powiadomień), `secrets/publisher.env` (klucz serwisowy — tylko tu), `compose.env` (`ENGINE_PUBLIC_HOST`).
3. `sudo -u engine bash /opt/mapaimprez/engine/deploy/update.sh` — build, test dymny, start, healthcheck.
4. Vercel (Production, zmienne serwerowe, **nie** `NEXT_PUBLIC_*`): `ENGINE_CONTROL_URL=https://engine.mapaimprez.pl`, `ENGINE_CONTROL_TOKEN=<z secrets/control.env>`; redeploy.
5. W panelu `/admin/engine`: zatwierdź reguły prawne, ustaw budżet (domyślnie 0 zł = brak płatnych operacji).

Staging: ten sam obraz z `env/staging.env.example` (tryb `dry_run`, bez klucza serwisowego) — np. drugi katalog i `docker compose -p engine-staging`.

## 3. Codzienna obsługa (docelowo: żadna)

- Raport dzienny po 7:00 (panel + powiadomienie, jeśli skonfigurowano kanał).
- Panel ma zakładki (Przegląd, Konsola, Decyzje, Źródła, Agenci, Pokrycie, Koszty i AI, Dziennik); bezpośredni link do zakładki: `/admin/engine?tab=decisions` (`console`, `sources`, `agents`, `coverage`, `costs`, `log`). Zacznij od „Wymaga uwagi” na Przeglądzie.
- **Konsola na żywo** (`/admin/engine?tab=console`): strumień wszystkiego, co robi silnik — start/koniec/błąd każdego zadania, wpisy agentów, każde żądanie Fetchera — odświeżany co 2 s. Dane: tabela SQLite `console` (migracja v4; zapisują ją wszystkie procesy, przycinana do ok. 20 tys. ostatnich wierszy) i sygnał życia `meta.beat:<rola>` (co 5 s: stan `working`/`idle`/`kill`/`vpn`/`waking`/`stopped`, zajęte sloty). Silnik: `GET /api/console?after=<id>`; aplikacja: `GET /api/admin/engine/console` (tylko admin). „Brak sygnału życia” = proces nie zapisał sygnału od > 30 s: sprawdź, czy proces żyje (launcher / `docker compose ps`) i jego log. Konsola nie zastępuje dziennika: długą historię trzyma `activity` (30 dni).
- Podgląd na żywo: sekcja „Teraz w toku” w zakładce Agenci `/admin/engine` pokazuje zadania w toku (zadanie, domena lub tytuł wydarzenia, od kiedy) i ostatnio zakończone, odświeża się co 10 s, gdy karta przeglądarki i zakładka Agenci są widoczne. Dane: `GET /api/live` silnika (bez treści payloadu) przez `GET /api/admin/engine/live` aplikacji (tylko admin). Zadanie z „próba 2” po restarcie to zwykle przejęte zadanie poprzedniej kopii silnika.
- Kolejka decyzji: źródła z niejasnym regulaminem, brakujące miasta, zgłoszenia naprawy kodu. Gdy w „Zgody i limity AI” jest włączone zadanie „Decyzje o źródłach zamiast właściciela”, zgody na źródła rozstrzyga Codex (sekcja „Ostatnie decyzje AI”, przycisk „Zmień decyzję” oddaje sprawę właścicielowi). Brakujące miasta: zawsze jedna otwarta pozycja (starsze miesiące wygasają same).
- `pending_review`: wydarzenia silnika trafiają do istniejącego `/admin/review` (marker `EventMap engine v1` w notatce).

## 4. Awaryjne zatrzymanie

| Sposób | Jak | Działa bez |
|---|---|---|
| Panel | `/admin/engine` → „Wyłącznik awaryjny” | SSH |
| SSH (plik) | `docker compose ... exec worker sh -c 'touch /data/KILL'` (usunięcie pliku wznawia) | panelu, DB |
| SSH (CLI) | `docker compose ... exec worker node engine/src/main.ts kill on "powód"` / `kill off` | panelu |
| Twarde | `docker compose -f engine/deploy/docker-compose.yml --env-file engine/deploy/compose.env stop` | — |

Wyłącznik zatrzymuje pobieranie nowych zadań; zadania w toku kończą się (krótkie). Pojedynczego agenta wstrzymasz w tabeli „Agenci”.

## 5. Wycofanie danych źródła

Panel → Rejestr źródeł → „Wycofaj rekordy”. Wszystkie wydarzenia źródła przechodzą w `archived` (nie są kasowane), źródło dostaje status `retracted`. Przywrócenie pojedynczych wydarzeń: zwykła edycja w `/admin/events`.

## 6. Kopie zapasowe i odtworzenie

- Automatycznie co 6 h (`/backups/engine-*.sqlite`, 28 ostatnich) i przed każdą aktualizacją. Ręcznie: `... exec worker node engine/src/main.ts backup`.
- Poza serwer (opcjonalnie): skonfiguruj `rclone` i cron z `engine/deploy/offsite-backup.sh`.
- Odtworzenie: `stop` → skopiuj wybraną kopię na `/data/engine.sqlite` (usuń `engine.sqlite-wal`/`-shm`) → `up -d`. Supabase ma własne kopie (plan Supabase).

## 7. Aktualizacja i rollback

`bash /opt/mapaimprez/engine/deploy/update.sh [ref]` — kopia, build z tagiem commita, test dymny, restart, oczekiwanie na healthy; porażka ⇒ automatyczny powrót do poprzedniego tagu i commita. Ręczny rollback: ustaw `ENGINE_IMAGE_TAG` w `compose.env` na poprzedni tag i `up -d`.

## 8. Typowe incydenty

| Objaw | Diagnoza | Działanie |
|---|---|---|
| Agent „brak sygnału” | kontener nie działa | `docker compose ps`, `logs worker --tail 200`; restart jest automatyczny |
| Wiele zadań „martwe” | błąd kodu lub zmiana źródła | Historia działań → treść błędu; Maintenance otwiera incydent |
| `source_failing` | sieć / 404 / 403 / robots | Maintenance sam sonduje ponownie albo wstrzymuje; 403/CAPTCHA nie obchodzimy |
| `parser_regression` | zmiana struktury strony | automatyczne ponowne wykrycie kanału; po 4 razach decyzja „Naprawa kodu” |
| Publisher odkłada zadania | brak klucza / dzienny limit | sprawdź `secrets/publisher.env`, `ENGINE_PUBLISH_DAILY_CAP` |
| `needs_city` rośnie | brak miast w `cities` | decyzja „Brakujące miasta” → dodaj w `/admin/cities` |

## 9. Zmiana trybu publikacji (etapy 4→5→6)

W `env/common.env`: `ENGINE_PUBLISH_MODE` (`off` → `dry_run` → `pending_review` → `publish`), `ENGINE_PUBLISH_DAILY_CAP`, `ENGINE_AUTOPUBLISH_MIN_SCORE`; potem `update.sh` lub `up -d`. Autopublikację włączasz per źródło w panelu. Każda zmiana trybu na `publish` wymaga decyzji właściciela (ROADMAP, etap 5).

**Wyprzedzenie pod indeksację Google:** `ENGINE_PUBLISH_MIN_LEAD_DAYS` (domyślnie 2 — pomiar GSC z 2026-12-03, zob. STATE; 0 = wyłączone) — nowe wydarzenie kończące się wcześniej czeka jako `short_lead`. Wyjątek dla stron miasta (także `/miasto/dzis|jutro|weekend|nastepny-weekend|w-okolicy`) / kategorii w mieście z wyświetleniami w Search Console wymaga klucza konta serwisowego (tylko odczyt): zapisz go jako `engine/deploy/secrets/gsc-key.json` (chmod 600), odkomentuj wolumin w usłudze `publisher` w `docker-compose.yml`, dopisz `ENGINE_GSC_CREDENTIALS_FILE=/run/secrets/gsc-key.json` do `secrets/publisher.env` (lokalnie: pełna ścieżka do klucza poza repozytorium w `local-pilot.env`), restart. Sprawdzenie: wynik zadania `publish.sync_indexed_pages` (`pages: N`).

**Zdjęcia z Openverse (od 2026-12-05):** `ENGINE_OPENVERSE` (`off` domyślnie → `dry_run` → `on`), `ENGINE_OPENVERSE_DAILY_CALLS` (domyślnie 100), `ENGINE_OPENVERSE_BACKFILL_BATCH` (domyślnie 25 na godzinę), opcjonalnie `ENGINE_OPENVERSE_URL`. W `dry_run` wybory trafiają tylko do tabeli SQLite `image_picks` (`applied = 0`). Do przeglądu: `SELECT p.origin, p.query, json_extract(c.facts,'$.title'), json_extract(p.image,'$.url'), json_extract(p.image,'$.credit.page') FROM image_picks p JOIN candidates c ON c.id = p.candidate_id WHERE p.origin != 'none' ORDER BY p.at DESC LIMIT 50`. Metryki: `openverse_calls`, `openverse_cooldowns`, `openverse_preview_*`, `openverse_applied_*`, `images_backfilled`, `image_update_skipped`. Po przejściu na `on` zadanie `content.image_backfill` uzupełnia nadchodzące rekordy bez zdjęcia, a `publish.image_update` zapisuje tylko pusty `main_image_url`. Zdjęcie odrzucone w przeglądzie dopisz do `BLOCKED_FILES` w `engine/src/openverse.ts` (nazwa pliku Commons ze spacjami, bez `File:`), zrestartuj silnik i usuń jego podglądy z `image_picks` (`applied = 0`), żeby się przeliczyły. Wyłączenie: `ENGINE_OPENVERSE=off` i restart. Zdjęć już zapisanych to nie cofa: rekordy z `image_picks.applied = 1` mają w Supabase adres z fragmentem `src=` strony pliku Commons.

## 10. Moduł AI (darmowe modele OpenCode; Ollama i Codex opcjonalnie)

- Dostawca: `ENGINE_AI_PROVIDER` w env silnika i restart. Od 2026-12-01 na lokalnym pilocie `opencode` (darmowe modele OpenCode, tylko przez VPN); `ollama` = lokalny model na karcie graficznej (nic nie wychodzi z komputera). `codex` zostaje możliwy (jedyny, który robi naprawy parserów), `openai` = dowolne API zgodne z OpenAI (darmowe plany w chmurze — tylko za zgodą właściciela, bo mogą trenować na danych). Zadania włącza się osobno w `/admin/engine` → „Zgody i limity AI”.
- OpenCode: `npm i -g opencode-ai` (≥ 1.18; starsze dostają „OpenCode 1.18.0 or newer is required to use the free tier”). Lista darmowych modeli: `opencode models opencode`. Silnik używa własnego, odizolowanego katalogu `engine/.data/opencode` i neutralnego katalogu roboczego `<dysk>:\ai-work`; logowanie do opencode nie jest potrzebne. „Free usage limit reached” = limit darmowego planu albo niestandardowa sesja (nie podmieniaj agenta ani nie wyłączaj narzędzi w konfiguracji — darmowy plan wtedy odmawia). Szybki test ręczny: `opencode run -m opencode/deepseek-v4.1-flash-free "ok?"` w pustym katalogu.
- Ollama: instalacja `winget install Ollama.Ollama`, model `ollama pull <model>` (lista: `ollama list`, załadowane: `ollama ps`). Serwer startuje sam po zalogowaniu (ikona w zasobniku) na `127.0.0.1:11434`; ruch do niego nie przechodzi przez strażnika VPN, bo nie opuszcza komputera. Sprawdzenie: `curl http://127.0.0.1:11434/api/version`. Gdy serwer nie odpowiada, silnik przez minutę nie próbuje (bez zużywania limitu), a wstrzymane kandydaty wracają do ścieżki bez AI.
- Rezerwa (od 2026-12-01): `ENGINE_AI_FALLBACK_PROVIDER=ollama` + `ENGINE_AI_FALLBACK_MODEL=qwen3:4b` — gdy OpenCode wyczerpie darmowy limit (silnik rozpoznaje to w ~3 s i wstrzymuje OpenCode na 30 min) albo padnie VPN, AI działa na lokalnej Ollamie. Wymaga pobranego modelu (`ollama list`); bez niego rezerwa jest pomijana. W `costs` wywołania rezerwy mają dostawcę `ollama:…`.
- Model per zadanie: `ENGINE_AI_TASK_MODELS` (np. `extract=qwen3:8b`), reszta `ENGINE_AI_MODEL`. `ENGINE_AI_CONTEXT_TOKENS` (domyślnie 12288) ustawia kontekst Ollamy i zmniejsza paczki decyzji oraz tekst strony, żeby się zmieściły.
- Szybkie wyłączenie: odznacz zadania w panelu, wstrzymaj agenta `ai` albo ustaw `ENGINE_AI_PROVIDER=off` i zrestartuj. Wyłącznik awaryjny zatrzymuje także AI.
- Przy `codex`: gdy Codex jest niedostępny (wylogowanie, limit konta, aktualizacja aplikacji), wywołania kończą się błędem zapisanym w `costs` (`!failed`). Wstrzymane kandydaty wracają do ścieżki bez AI. Sprawdzenie ręczne: `codex login status` najnowszą binarką z `%LOCALAPPDATA%\OpenAI\Codex\bin\*\`.
- Poprawki parserów: gałęzie `engine-repair/*` w `ENGINE_AI_REPAIR_REPO`. Przegląd: `git diff HEAD...refs/heads/<gałąź>`, scalenie ręcznie.

## 10b. Prywatność: neutralny User-Agent i VPN

- `ENGINE_USER_AGENT` nie ustawiaj na nic, co wskazuje serwis lub właściciela (domyślnie `Mozilla/5.0 (compatible)`).
- Na komputerze właściciela w `local-pilot.env`: `ENGINE_REQUIRE_VPN_INTERFACE=ProTUN` (fragment nazwy karty sieciowej VPN; ProtonVPN na Windows: „ProTUN”, sprawdzenie: `Get-NetAdapter | Where-Object Status -eq Up`). Bez działającej karty silnik nic nie robi (wpis „Wstrzymano pracę: wymagany VPN …” w dzienniku co 10 min) i wraca do pracy sam po połączeniu VPN. W ProtonVPN włącz też Kill Switch i ochronę przed wyciekiem DNS/IPv6.
- Na VPS zmiennej nie ustawiaj (ruch wychodzi z adresu serwera).

## 10a. Eksploracja stron (Crawlee)

- Działa sama (`site.explore_due` co 10 min). Ręcznie dla wybranych źródeł: `node engine/src/main.ts once site.explore '{"sourceIds":[123,456]}'`.
- Strojenie (env): `ENGINE_EXPLORE_BATCH_SIZE` (źródeł na przebieg, domyślnie 8), `ENGINE_EXPLORE_CONCURRENCY` (równoległe żądania między hostami, domyślnie 4), `ENGINE_EXPLORE_MAX_REQUESTS_PER_SITE` (domyślnie 18). Odstęp na host = `ENGINE_HOST_MIN_INTERVAL_MS` — nie zmniejszaj go dla przyspieszenia; tempo rośnie z liczbą źródeł w paczce.
- Ponowna eksploracja wszystkich źródeł bez kanału: podbij `EXPLORER_VERSION` w `engine/src/agents/ingest.ts`.
- Metryki dzienne: `explore_sites`, `explore_pages`, `explore_found_channel`.

## 10c. Rejestr MKiDN „Odkryj kulturę” (adapter `mkidn_csv`)

- Źródło `https://www.gov.pl/` (domena `gov.pl`, rodzaj `institution`) rejestruje `discovery.seed`, który uruchamia się co 7 dni. Żeby nie czekać, wywołaj go od razu: `node engine/src/main.ts once discovery.seed '{}'`. Pierwsze uruchomienie łączy się z gov.pl, więc wymaga zgody właściciela i działającego VPN (niezmiennik 16). Dalej źródło przechodzi zwykłą ścieżką: sonda, potem `legal.review` (L6, bo domena gov.pl), potem `integration.activate` z adapterem.
- Gdy aktywacja nie znajdzie wydarzeń, źródło dostaje `no_integration`, a w `last_error` pojawia się wpis `Adapter mkidn_csv: …`. Najczęstsze przyczyny:
  - gov.pl zmienił sposób osadzania danych: sprawdź w `raw_items` albo w DevTools, gdzie leży obiekt `"sourceType":"FILE"`;
  - strona przekracza `ENGINE_FETCH_MAX_BYTES` (domyślnie 3 MB).
- Sprawdzenie: `SELECT status, integration_type, last_error, events_found_total FROM sources WHERE domain = 'gov.pl';`

## 11. Autostart na komputerze właściciela (lokalny pilotaż)

- Zadanie Harmonogramu zadań Windows „MapaImprez Event Engine” uruchamia `engine/deploy/windows/start-engine.ps1` minutę po zalogowaniu (bez uprawnień administratora i bez zapisanego hasła, bez limitu czasu) przez `conhost.exe --headless`, więc nie pojawia się żadne okno, które dałoby się przypadkiem zamknąć. Launcher ignoruje Ctrl+C. Skrypt restartuje silnik po awarii (przerwa 10 s → 5 min) i nie startuje drugiej kopii, gdy port 8787 jest zajęty (np. podgląd z sesji programistycznej).
- Instalacja lub ponowna instalacja: `powershell -ExecutionPolicy Bypass -File engine\deploy\windows\install-autostart.ps1`. Usunięcie: `Unregister-ScheduledTask -TaskName "MapaImprez Event Engine" -Confirm:$false`.
- Zatrzymanie: wyłącznik w `/admin/engine` (silnik działa dalej, ale nic nie robi) albo `Stop-ScheduledTask -TaskName "MapaImprez Event Engine"` i zakończenie procesu `node … engine/src/main.ts run`.
- Logi: `engine\.data\logs\launcher-*.log` (starty i restarty), `engine-*.log` / `engine-*.err.log` (wyjście silnika); przechowywane 14 dni.
- Od 2026-11-30 (decyzja właściciela) launcher blokuje usypianie komputera przy bezczynności (`SetThreadExecutionState`, ES_CONTINUOUS | ES_SYSTEM_REQUIRED; w logu „keep-awake on”). Ekran nadal się wygasza; zamknięcie pokrywy, przycisk zasilania i Start → Uśpij nadal usypiają komputer. Blokada znika razem z procesem launchera. Aby ją wyłączyć, usuń wywołania `Request-KeepAwake` z `start-engine.ps1` i uruchom launcher ponownie.
- `Stop-ScheduledTask` kończy tylko `conhost`, proces `powershell … start-engine.ps1` żyje dalej — żeby wymienić launcher, zakończ ten proces (`Stop-Process`), a potem `Start-ScheduledTask`. Silnik (node) może przy tym działać: nowy launcher widzi zajęty port 8787 i przejmuje nadzór, gdy silnik się zakończy.
- Silnik działa tylko przy zalogowanym użytkowniku i niewygaszonym komputerze (uśpienie wstrzymuje pracę; po wybudzeniu działa dalej). Po wybudzeniu (przerwa > 2 min między taktami) silnik czeka 60 s na sieć. Błędy sieci przy braku internetu (sonda: zapytanie HEAD do własnego originu Supabase) odkładają zadanie o 5 min bez zużycia próby i bez kary dla źródła (`engine/src/net/connectivity.ts`).
- Restart po zmianie kodu lub `local-pilot.env`: włącz wyłącznik (`node --env-file=.env.local --env-file=engine/deploy/env/local-pilot.env engine/src/main.ts kill on`), poczekaj, aż publisher skończy, zakończ proces node silnika (launcher uruchomi go ponownie po 10 s), wyłącz wyłącznik (`… kill off`).
