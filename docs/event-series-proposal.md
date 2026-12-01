# Serie wydarzeń — propozycja migracji (faza 1)

Status 2026-12-01: **przygotowane, NIE wykonane.** Właściciel zatwierdził model 2026-12-01: nowa tabela `public.event_series` i nowa kolumna `public.events.series_id`. Kontekst i dalsze fazy opisuje [plan](event-series-plan.md).

Pliki:
- [migracja](event-series-proposal.sql) — jedna transakcja, preflight i post-check;
- [rollback](event-series-rollback.sql);
- [testy transakcyjne](event-series-tests.sql) — kończą się `ROLLBACK`, nie zostawiają danych.

## Co zmienia

| Element | Zmiana |
|---|---|
| `public.event_series` | nowa tabela (szczegóły niżej) |
| `public.events.series_id` | nowa kolumna `uuid null`, FK do `event_series(id)` z `on delete set null`, indeks częściowy `(series_id, start_at)` |
| Spójność właściciela | triggery `events_check_series_owner` i `event_series_check_owner_change` |
| `updated_at` serii | trigger `event_series_touch_updated_at` |
| RLS `event_series` | odczyt opublikowanych i publicznych dla wszystkich; admin (`public.is_admin()`) czyta wszystko i zapisuje; silnik pisze przez `service_role` |
| Uprawnienia | `REVOKE ALL` od `anon` i `authenticated`, potem tylko potrzebne granty (Supabase domyślnie daje `ALL` na nowe tabele) |
| `guard_organizer_event_write` | łatka dwóch fragmentów, jak w migracji `featured_until` |

**Tabela `event_series`** ma kolumny: `slug` (unikalny, małe litery i myślniki, bez daty), `title`, `kind` (`run`, `recurring`, `tour`, `festival`), `short_description`, `description`, `main_image_url`, `category_id`, `organizer_id`, `submitted_by_organizer_id`, `status` (te same wartości co w `events`), `visibility` (`public` lub `private`), `review_note`, `published_at`, `created_at`, `updated_at`.

**Spójność właściciela:**
- termin może należeć tylko do serii z tym samym `submitted_by_organizer_id`. Serie silnika i admina mają `NULL`, więc przyjmują tylko terminy bez organizatora;
- właściciela serii nie da się zmienić, dopóki ma terminy innego właściciela.

### Dlaczego łatka guarda jest konieczna

Guard organizatora (wdrożony 16.11.2026) porównuje pełną listę kolumn `events` i przy każdej zmianie odrzuca zapis organizatora komunikatem „Event schema changed”. Sama nowa kolumna zablokowałaby więc organizatorom tworzenie i edycję wydarzeń. Migracja w tej samej transakcji robi dwie rzeczy:
- dopisuje `'series_id'` do sprawdzanej listy kolumn;
- dodaje warunek, że organizator przy wstawianiu musi zostawić `series_id = NULL`.

Edycja `series_id` przez organizatora była zablokowana już wcześniej, bo kolumny nie ma na liście pól, które organizator może zmieniać. Organizator nadal edytuje treść swojego terminu, który admin dołączył do serii. Nie może go natomiast odłączyć ani przenieść.

Jeśli któryś fragment nie występuje w funkcji dokładnie raz, migracja przerywa się w całości i nic się nie zmienia.

### Czego nie zmienia

- RLS `events`. Termin jest publiczny według własnego statusu i widoczności, jak dziś. Status serii decyduje tylko o treści serii i jej stronie; warunek „seria opublikowana” sprawdza aplikacja (`lib/events.ts`, faza 3).
- Istniejących danych. Łączenie obecnych powtórzeń w serie to osobny skrypt w fazie 2 (najpierw raport bez zapisu).
- Uprawnień organizatora do serii. Własne serie organizatora (odczyt, tworzenie, `pending_review`) dojdą w fazie 4 razem z formularzem.

## Wykonanie (ręcznie, po przeglądzie)

1. Kopia zapasowa albo punkt przywracania w Supabase.
2. `docs/event-series-proposal.sql` jako rola `postgres`, w jednej transakcji, z zatrzymaniem na pierwszym błędzie (SQL Editor albo `supabase db query` z jawnym ref projektu).
3. `docs/event-series-tests.sql`. Oczekiwany komunikat to `event series tests: PASS`, a wszystkie dane testowe są wycofywane.
4. Ponowne wygenerowanie `database.types.ts`, aktualizacja `docs/database.md`.
5. Opcjonalnie przeniesienie pliku do `supabase/migrations/` z datą wykonania, żeby historia migracji była kompletna.

Kod aplikacji z fazy 0 nie zależy od tej migracji i działa przed nią i po niej.

## Rollback

Plik `docs/event-series-rollback.sql`:
- najpierw kopiuje opis, krótki opis i zdjęcie z serii do terminów, które ich nie mają, żeby po rollbacku nic publicznego nie zostało puste;
- potem cofa łatkę guarda, usuwa kolumnę, tabelę i funkcje.

Linki termin–seria i same serie przepadają. Przed rollbackiem trzeba wdrożyć kod, który nie czyta `event_series` ani `series_id`.

## Weryfikacja lokalna (2026-12-01)

Bez Dockera i lokalnego Supabase pliki sprawdziłem w PGlite (PostgreSQL 16.4 w Node) na atrapie schematu:
- role `anon`, `authenticated` i `service_role`; `auth.uid()` czytające claims; `is_admin()`;
- tabele `profiles`, `organizers`, `organizer_users`, `categories` oraz `events` z dokładnie tymi kolumnami, których oczekuje guard;
- polityki organizatora dla `events`;
- **guard skopiowany dosłownie z `organizer-write-hardening-proposal.sql`** i załatany tak jak w migracji `featured_until`.

Wyniki (12/12 kroków):
- migracja przechodzi, a ponowne uruchomienie zatrzymuje preflight;
- testy przechodzą, a fixture są wycofane;
- rollback przywraca opisy z serii, przywraca poprzednią treść guarda i organizator znów może wstawiać wydarzenia;
- migracja po rollbacku nakłada się ponownie i testy znów przechodzą;
- guard o zmienionej treści przerywa migrację, nie zostawiając tabeli.

Mutacje migracji pokazują, że testy wykrywają błędy: 7 z 7 celowo zepsutych wariantów jest odrzucanych. Warianty to:
- publiczny odczyt bez warunku statusu;
- brak blokady `series_id` przy wstawianiu przez organizatora;
- brak kontroli właściciela po stronie terminu;
- brak kontroli właściciela po stronie serii;
- brak odświeżania `updated_at`;
- wstawianie serii otwarte dla każdego;
- `on delete cascade` zamiast `set null`.

**Ograniczenia tej weryfikacji:** produkcja to Supabase z PostgreSQL 17 i prawdziwymi `auth.users`, triggerami i politykami, których pełnej treści nie ma w repozytorium (AGENTS.md, pkt 11). Atrapa nie zastępuje uruchomienia testów na właściwej bazie. Fixture testów wstawiają do `auth.users` tylko `id` i `email`, a profil zapisują z `on conflict`, więc ewentualny trigger tworzący profil nie przeszkadza.
