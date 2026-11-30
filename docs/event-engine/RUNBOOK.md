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
- Panel ma zakładki (Przegląd, Decyzje, Źródła, Agenci, Pokrycie, Koszty i AI, Dziennik); bezpośredni link do zakładki: `/admin/engine?tab=decisions` (`sources`, `agents`, `coverage`, `costs`, `log`). Zacznij od „Wymaga uwagi” na Przeglądzie.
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

## 10. Moduł AI (lokalny Codex)

- Włączenie dostawcy: `ENGINE_AI_PROVIDER=codex` w env silnika (w `local-pilot.env` już ustawione) i restart. Zadania włącza się osobno w `/admin/engine` → „Zgody i limity AI”.
- Szybkie wyłączenie: odznacz zadania w panelu, wstrzymaj agenta `ai` albo ustaw `ENGINE_AI_PROVIDER=off` i zrestartuj. Wyłącznik awaryjny zatrzymuje także AI.
- Gdy Codex jest niedostępny (wylogowanie, limit konta, aktualizacja aplikacji), wywołania kończą się błędem zapisanym w `costs` (`!failed`). Wstrzymane kandydaty wracają do ścieżki bez AI. Sprawdzenie ręczne: `codex login status` najnowszą binarką z `%LOCALAPPDATA%\OpenAI\Codex\bin\*\`.
- Poprawki parserów: gałęzie `engine-repair/*` w `ENGINE_AI_REPAIR_REPO`. Przegląd: `git diff HEAD...refs/heads/<gałąź>`, scalenie ręcznie.

## 11. Autostart na komputerze właściciela (lokalny pilotaż)

- Zadanie Harmonogramu zadań Windows „MapaImprez Event Engine” uruchamia `engine/deploy/windows/start-engine.ps1` minutę po zalogowaniu (bez uprawnień administratora i bez zapisanego hasła, bez limitu czasu) przez `conhost.exe --headless`, więc nie pojawia się żadne okno, które dałoby się przypadkiem zamknąć. Launcher ignoruje Ctrl+C. Skrypt restartuje silnik po awarii (przerwa 10 s → 5 min) i nie startuje drugiej kopii, gdy port 8787 jest zajęty (np. podgląd z sesji programistycznej).
- Instalacja lub ponowna instalacja: `powershell -ExecutionPolicy Bypass -File engine\deploy\windows\install-autostart.ps1`. Usunięcie: `Unregister-ScheduledTask -TaskName "MapaImprez Event Engine" -Confirm:$false`.
- Zatrzymanie: wyłącznik w `/admin/engine` (silnik działa dalej, ale nic nie robi) albo `Stop-ScheduledTask -TaskName "MapaImprez Event Engine"` i zakończenie procesu `node … engine/src/main.ts run`.
- Logi: `engine\.data\logs\launcher-*.log` (starty i restarty), `engine-*.log` / `engine-*.err.log` (wyjście silnika); przechowywane 14 dni.
- Od 2026-11-30 (decyzja właściciela) launcher blokuje usypianie komputera przy bezczynności (`SetThreadExecutionState`, ES_CONTINUOUS | ES_SYSTEM_REQUIRED; w logu „keep-awake on”). Ekran nadal się wygasza; zamknięcie pokrywy, przycisk zasilania i Start → Uśpij nadal usypiają komputer. Blokada znika razem z procesem launchera. Aby ją wyłączyć, usuń wywołania `Request-KeepAwake` z `start-engine.ps1` i uruchom launcher ponownie.
- `Stop-ScheduledTask` kończy tylko `conhost`, proces `powershell … start-engine.ps1` żyje dalej — żeby wymienić launcher, zakończ ten proces (`Stop-Process`), a potem `Start-ScheduledTask`. Silnik (node) może przy tym działać: nowy launcher widzi zajęty port 8787 i przejmuje nadzór, gdy silnik się zakończy.
- Silnik działa tylko przy zalogowanym użytkowniku i niewygaszonym komputerze (uśpienie wstrzymuje pracę; po wybudzeniu działa dalej). Po wybudzeniu (przerwa > 2 min między taktami) silnik czeka 60 s na sieć. Błędy sieci przy braku internetu (sonda: zapytanie HEAD do własnego originu Supabase) odkładają zadanie o 5 min bez zużycia próby i bez kary dla źródła (`engine/src/net/connectivity.ts`).
- Restart po zmianie kodu lub `local-pilot.env`: włącz wyłącznik (`node --env-file=.env.local --env-file=engine/deploy/env/local-pilot.env engine/src/main.ts kill on`), poczekaj, aż publisher skończy, zakończ proces node silnika (launcher uruchomi go ponownie po 10 s), wyłącz wyłącznik (`… kill off`).
