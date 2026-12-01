# Wydarzenia cykliczne, wieloterminowe i trasy — plan (2026-12-01)

Status: **Faza 0 wdrożona lokalnie 2026-12-01** (grupowanie przy odczycie, bez migracji; opis w `docs/current-features.md`). Faza 1: model zatwierdzony przez właściciela 2026-12-01, migracja przygotowana w [event-series-proposal.md](event-series-proposal.md) (niewykonana). Fazy 2–5 to nadal plan. Nowa tabela i kolumna wymagają zgody właściciela (AGENTS.md, pkt 2–4). Migracja SQL powstanie jako osobna propozycja dopiero po akceptacji modelu.

## 0. W skrócie

- **Termin = wiersz `events` (bez zmian).** Wszystko, co filtrujemy (data, miasto, promień, kategoria, cena, status, odwołanie), zostaje na terminie. Dzięki temu wyszukiwarka, mapa, `saved_events`, `event_analytics`, moderacja i sitemap działają dalej bez przepisywania.
- **Nowa tabela `event_series`** przechowuje raz to, co wspólne: opis, krótki opis, zdjęcie, organizatora, typ serii, stały URL. `events.series_id` (nullable) łączy termin z serią. `series_id = null` oznacza dzisiejsze zachowanie.
- **Nie generujemy terminów z reguł.** Zapisujemy tylko terminy podane przez źródło albo organizatora. Opis w stylu „co środę o 19:00” wyliczamy z istniejących terminów, nigdy odwrotnie (niezmiennik silnika nr 10).
- **Na stronie:** jedna karta na serię w danym mieście („śr 3.12, 19:00 · jeszcze 4 terminy”), jedna pinezka na serię w danym miejscu, strona serii pod stałym URL-em z listą terminów. Stare URL-e terminów dalej działają.
- **Faza 0 bez migracji:** grupowanie „wirtualne” w `lib/events.ts` po tytule i miejscu. Daje zysk UX od razu, potem wystarczy podmienić klucz na `series_id`.

## 1. Stan dziś (zmierzony na kopii bazy silnika z 01.12.2026, 19:14)

| Wskaźnik | Wartość |
|---|---:|
| Wydarzenia silnika zapisane w Supabase (`published` + `pending_review`) | 1579 |
| Grupy z identycznym tytułem (≥2 terminy) | 107 grup / **333 wydarzenia (21%)** |
| — to samo miejsce, różne dni | 301 |
| — kilka godzin tego samego dnia | 8 |
| — kilka miejsc w jednym mieście | 8 |
| — kilka miast (trasa) | 16 |
| Ta sama strona organizatora (`facts.url`) dla wielu terminów | 53 adresy / 336 wydarzeń |
| Serie dzienne już scalone przez `mergeDailySeries` w jedno wydarzenie z zakresem | 31 |
| Średnia długość opisu / krótkiego opisu | ~390 / ~140 znaków |

Przykłady: „Zwiedzanie filharmonii w języku niemieckim” (13 terminów), „Runda Króla Eryka – edycja 6” (10), „Straszny dwór” (8), „parkrun”, „Zielonogórska giełda niedzielna”. Identyczny tytuł nie łapie wszystkiego. „PONIEDZIAŁEK | PubQuiz w Ceskiej Hospodzie”, „WTOREK | PubQuiz w Palmiarni” i „ŚRODA | PubQuiz w Papa Pizza” to jeden cykl organizatora w trzech lokalach, a w tytule jest dzień tygodnia.

**Co naprawdę jest problemem.** Same bajty nie (226 zbędnych wierszy i ~120 KB tekstu to dla Postgresa nic). Problemy są cztery:

1. **UX:** listy i mapa są zapchane kopiami, a 13 identycznych pinezek w jednym punkcie daje klaster „13”, który wprowadza w błąd.
2. **SEO:** powstaje N stron z prawie tą samą treścią (thin/duplicate content). Każda żyje kilka dni i znika, więc nic nie kumuluje linków ani pozycji. Cykl co tydzień nigdy nie ma stabilnego URL-a.
3. **Koszt silnika:** strona szczegółów jest pobierana i opis pisany (także przez AI) osobno dla każdego terminu.
4. **Brak informacji:** użytkownik na stronie terminu nie widzi, że są inne daty.

Przy okazji wyszły też dwie luki:
- ICS z `RRULE`/`RDATE` jest dziś **w całości pomijany** (`skippedRecurring` w `extract/ics.ts`).
- `mergeDailySeries` scala też spektakl grany codziennie o 19:00 przez 5 dni w jedno „5-dniowe wydarzenie”, które wygląda na ciągłe.

## 2. Rodzaje przypadków i jak je modelujemy

| Rodzaj | Przykład | Model |
|---|---|---|
| Ciągłe | wystawa, jarmark otwarty codziennie | **jedno wydarzenie z zakresem `start_at`–`end_at`** (jak dziś, `mergeDailySeries`) |
| Repertuar / seria terminów w jednym miejscu | spektakl, oprowadzanie, warsztaty | seria `run` + terminy |
| Cykliczne | pubquiz co środę, parkrun, giełda niedzielna | seria `recurring` + terminy; „co środę 19:00” wyliczane |
| Kilka seansów dziennie | teatr dla dzieci 11:00 / 13:00 | terminy tego samego dnia; UI grupuje godziny per dzień |
| Wiele miejsc / trasa | koncert w kilku miastach, mikołajki w 4 domach kultury | seria `tour` + terminy z różnymi `location_id` |
| Festiwal z programem | różne wydarzenia „w ramach Festiwalu X” | seria `festival`; terminy mają własne tytuły i opisy (**faza późniejsza**) |

## 3. Model danych (propozycja do zatwierdzenia)

### 3.1 `event_series` (nowa tabela)

| Kolumna | Typ | Uwagi |
|---|---|---|
| `id` | uuid PK | |
| `slug` | text unique | **bez daty**, stały między sezonami |
| `title` | text not null | tytuł „rdzeniowy” (bez „ŚRODA \|”, „edycja 6”) |
| `kind` | text | `run` \| `recurring` \| `tour` \| `festival` |
| `short_description`, `description` | text | wspólne dla terminów |
| `main_image_url` | text | ta sama polityka licencji co `events` |
| `category_id` | uuid → categories | domyślna kategoria terminów |
| `organizer_id`, `submitted_by_organizer_id` | uuid → organizers | jak w `events`; guard spójności z terminami |
| `status`, `visibility` | text | te same wartości co `events` |
| `review_note` | text | marker silnika `EventMap engine v1; series=…` |
| `created_at`, `updated_at` | timestamptz | |

Bez pól zdenormalizowanych (`next_start_at`, liczniki). Na listach terminy i tak są w pamięci, a strona serii czyta swoje terminy. Liczniki dodamy dopiero przy problemie z wydajnością.

### 3.2 `events` — jedna nowa kolumna

- `series_id uuid null references event_series(id) on delete set null` + indeks `(series_id, start_at)`.

### 3.3 Zasady dziedziczenia

- **Zawsze na terminie** (filtry i kolumny NOT NULL): `title`, `slug`, `start_at`/`end_at`, `location_id`, `category_id`, ceny, `status`, `visibility`, `is_cancelled`. Przy zapisie kopiujemy je z serii, ale termin może je nadpisać (np. inna cena w sobotę albo inny tytuł w festiwalu).
- **Dziedziczone, gdy na terminie `NULL`:** `description`, `short_description`, `main_image_url`. W tym miejscu jest właściwa oszczędność: opis piszemy i przechowujemy raz.
- **Widoczność publiczna terminu:** `status='published'`, `visibility='public'`, nieodwołany **oraz** (`series_id is null` lub seria `published`/`public`). Ten warunek trzeba dodać w `lib/events.ts` i w RLS.

### 3.4 Szkic SQL (do dopracowania w formalnej propozycji z preflightem, jak `docs/*-proposal.sql`)

> Zastąpiony przez formalną propozycję [event-series-proposal.sql](event-series-proposal.sql). Różnice wobec szkicu: łatka `guard_organizer_event_write` (bez niej organizatorzy nie mogliby zapisywać wydarzeń), triggery spójności właściciela, a uprawnienia organizatora do serii przesunięte do fazy 4.

```sql
create table public.event_series (
  id uuid primary key default uuid_generate_v4(),
  slug text not null unique,
  title text not null,
  kind text not null default 'run' check (kind in ('run','recurring','tour','festival')),
  short_description text, description text, main_image_url text,
  category_id uuid references public.categories(id),
  organizer_id uuid references public.organizers(id),
  submitted_by_organizer_id uuid references public.organizers(id),
  status text not null default 'pending_review', visibility text not null default 'public',
  review_note text, created_at timestamptz default now(), updated_at timestamptz default now()
);
alter table public.events add column series_id uuid references public.event_series(id) on delete set null;
create index events_series_start_idx on public.events (series_id, start_at);
alter table public.event_series enable row level security;
-- RLS: anon/authenticated SELECT tylko published+public; admin (public.is_admin()) wszystko;
-- organizator: własne serie przez organizer_users, INSERT/UPDATE zawsze jako pending_review,
-- bez zmiany submitted_by_organizer_id; guard: events.series_id tylko do serii tego samego organizatora.
```

Po wdrożeniu: ponownie wygenerować `database.types.ts` i potwierdzić rzeczywisty stan RLS w Supabase (AGENTS.md, pkt 9 i 11). Widok `city_page_event_counts` liczy terminy. Trzeba zdecydować, czy ma liczyć karty (serie), czy terminy (proponuję zostawić terminy).

## 4. Zbieranie danych (Event Engine)

### 4.1 Sygnały serii, od najpewniejszych

1. **Jawny identyfikator w źródle:** ICS — wspólny `UID` terminów z `RECURRENCE-ID` (dziś zapisywany jako `uid#recurrence`, czyli klucz serii już jest); JSON-LD — `superEvent` / `@type: EventSeries` / `eventSchedule` (dziś `subEvent` jest tylko spłaszczany w `jsonld.ts`); The Events Calendar — sprawdzić, czy API zwraca identyfikator serii (wersja Pro).
2. **Ta sama strona organizatora** (`facts.url`) dla wielu dat. To typowy repertuar teatru: 53 adresy / 336 wydarzeń w danych.
3. **Nazwa cyklu z treści:** „w ramach Cyklu/Festiwalu X”, które już czyta `extract/details.ts`.
4. **Heurystyka:** to samo źródło + tytuł rdzeniowy (bez prefiksu dnia tygodnia, „edycja N”, dat, „| nazwa lokalu”) + ten sam obiekt albo organizator.
5. **Między źródłami:** to samo co w pkt 4 + to samo miasto oznacza dołączenie do istniejącej serii w Supabase.

Tytuły ogólne („Stand-up”, „Koncert”, „Warsztaty”, „Blog”) łączymy **tylko** przy sygnale 1 lub 2. Inaczej zlepią się różne wydarzenia (np. stand-upy różnych komików w tym samym klubie). Różni wykonawcy w `details` oznaczają rozdzielenie.

### 4.2 Przechowywanie w silniku (SQLite, migracja v4 — baza silnika, bez zmian w Supabase)

- Tabela `series`: `key`, `kind`, `title`, `leader_candidate_id`, `supabase_series_id`, `supabase_updated_at`.
- `candidates.series_key` (nullable). Klucz: `src:<sourceId>:<id ze źródła>` przy jawnym identyfikatorze, w przeciwnym razie `t:<hash(tytuł rdzeniowy | organizator lub obiekt)>`.

### 4.3 Zmiany w pipeline

1. **`mergeDailySeries` tylko dla wydarzeń ciągłych:** całodniowych, bez godzin albo z kategorii wystawa/jarmark/festyn. Codzienny spektakl o 19:00 stanie się serią 5 terminów zamiast jednego „5-dniowego” wydarzenia.
2. **Jakość i duplikaty — bez zmian, per termin** (`assessQuality`, `isSameEvent`).
3. **Nowy krok `series.assign`** po `quality_ok`: przypisuje `series_key` według pkt 4.1.
4. **`content.enrich` i AI rewrite per seria:** robi je tylko lider serii, reszta terminów dziedziczy. Mniej pobrań stron organizatora i mniej wywołań AI.
5. **Publikacja:** serię tworzymy dopiero przy **drugim** znanym terminie, żeby nie zakładać serii dla pojedynczych wydarzeń. Wtedy `ensureSeries` (upsert po markerze w `review_note`), pierwszy termin dostaje `series_id` przez `updateOwnedEvent` (guard `updated_at` jak dziś), a kolejne są wstawiane z `series_id` i bez opisu.
6. **Aktualizacje i wycofania:** gdy termin znika ze źródła, archiwizujemy tylko ten termin. **Serii nie archiwizujemy.** Bez nadchodzących terminów sama znika z list, a w kolejnym sezonie wraca pod tym samym URL-em, co jest dużym plusem dla SEO.
7. **Metryki w panelu:** `series_created`, `occurrences_attached`, `enrich_skipped_inherited`.

### 4.4 ICS `RRULE` / `RDATE` — decyzja właściciela

Dziś cały VEVENT z regułą jest pomijany. Propozycja wymaga zmiany niezmiennika nr 10:
- przyjmować `RDATE`, bo to jawnie wypisane daty;
- `RRULE` tylko z `UNTIL` lub `COUNT`, rozwijane najwyżej na 60 dni, z uwzględnieniem `EXDATE`, zawsze do moderacji.

Bez zgody właściciela zostaje pomijanie.

## 5. Korzystanie w bazie (`lib/`)

- **`lib/events.ts`:**
  - `EVENT_SELECT` i `PUBLIC_SEARCH_SELECT` dostają `series_id` i `series:event_series(id, slug, title, kind, short_description, description, main_image_url, status, visibility)`;
  - `EventItem` dostaje `series` i rozwiązany opis (termin → seria);
  - warunek widoczności serii jak w pkt 3.3.
- **Grupowanie list:** `collectPublicSearchRecords` już wczytuje całą pulę kandydatów, sortuje ją i tnie w JS. Grupowanie dokładamy po filtrach, a przed sortowaniem i paginacją:
  - klucz grupy: `(series_id, location.city_id)`;
  - reprezentant: pierwszy pasujący termin, a przy sortowaniu „najbliżej” — najbliższy;
  - `totalCount` liczy karty;
  - karta niesie `occurrencesInWindow`, `upcomingCount` i `nextDates[]` (do 5).
- **Markery:** grupowane po `(series_id, location_id)`, czyli jedna pinezka na miejsce z listą dat w dymku. Clustering i ikony kategorii bez zmian.
- **Nowe funkcje:** `getSeriesBySlug`, `listSeriesOccurrences(seriesId, { from })`, `listOtherOccurrences(eventId)`.
- **Panele:** `lib/admin-events.ts` i `lib/organizer-events.ts` dostają operacje na serii (tworzenie z listą terminów, „edytuj ten termin / całą serię”, „odłącz z serii”), z kontrolą roli po stronie serwera.

**Faza 0 (bez migracji):** ten sam kod grupowania z kluczem wirtualnym `normalizeText(tytuł rdzeniowy) + location_id`. Po migracji klucz zmienia się na `series_id ?? klucz wirtualny`.

## 6. Generowanie na stronie

- **Karta:** „śr 3.12, 19:00 · jeszcze 4 terminy” albo znaczek „co środę”, gdy terminy są regularne (≥3, stały dzień tygodnia i godzina). Data na karcie to pierwszy termin w wybranym oknie dat.
- **Strona serii** `/[kategoria]/[miasto]/[slug-serii]` (stały URL bez daty):
  - lista nadchodzących terminów pogrupowana per dzień (godziny jako przyciski), a dla trasy per miasto;
  - „Zapisz” przy każdym terminie (`saved_events` zostaje na terminie);
  - odwołane terminy przekreślone;
  - mapa ze wszystkimi miejscami;
  - opis z serii.
- **Stare URL-e terminów** (zapisane, udostępnione, zaindeksowane) działają dalej i renderują stronę serii z podświetlonym terminem.
  - Canonical dla serii w jednym mieście (`run`, `recurring`) wskazuje stronę serii.
  - Terminy trasy (`tour`) zachowują własny canonical: inne miasto i data to osobna intencja wyszukiwania („koncert X Kraków”), a strona serii linkuje do nich.
- **Rozwiązywanie sluga:** `getEventBySlug`, a gdy nic nie znajdzie — `getSeriesBySlug`. Slugi terminów silnika mają datę i hash (`engineSlug`), więc kolizja jest mało prawdopodobna. Przy tworzeniu serii i tak sprawdzamy obie tabele.
- **JSON-LD:** na stronie serii osobny `Event` dla każdego nadchodzącego terminu (do ~20) z `superEvent` wskazującym `EventSeries`. Przed wdrożeniem trzeba to sprawdzić w Rich Results Test.
- **Sitemap:** URL serii raz (`lastmod` = najnowsza zmiana serii lub terminu); terminy serii `run`/`recurring` wypadają z `sitemap-events.xml`.
- **Seria bez nadchodzących terminów:** strona zostaje (200, „Brak nadchodzących terminów, ostatni: …”) przez 60 dni, potem `noindex`. Nowy termin przywraca indeksowanie.
- **Formularze organizatora i admina:**
  - sekcja „Terminy”: lista (data, godzina, miejsce, opcjonalnie cena), „Dodaj termin” i „Powiel co tydzień do …”. Ta ostatnia generuje jawne daty, które organizator widzi i zatwierdza; to on je podaje, więc zasada „nie wymyślamy terminów” jest zachowana;
  - każdy nowy termin od organizatora trafia jako `pending_review`;
  - edycja opublikowanej serii przez organizatora cofa serię do `pending_review` (spójnie z dzisiejszą regułą dla wydarzeń).
- **Dokumentacja:** `docs/current-features.md`, `docs/database.md`, `docs/event-engine/STATE.md` po każdej fazie.

## 7. Etapy

| Faza | Zakres | Migracja | Ryzyko |
|---|---|---|---|
| **0** | Grupowanie wirtualne w listach i na mapie; „Inne terminy” na stronie wydarzenia | nie | niskie (tylko odczyt, łatwy rollback) |
| **1** | `event_series` + `events.series_id` + RLS + typy | **tak, po zgodzie** | średnie (RLS, guard organizatora) |
| **2** | Silnik: `series_key`, SQLite v4, `mergeDailySeries` tylko dla ciągłych, enrich per seria, `ensureSeries`; skrypt backfillu istniejących wydarzeń (najpierw raport dry-run, potem zapis) | nie (Supabase), tak (SQLite silnika) | średnie (fałszywe łączenie, mitygacja w pkt 4.1) |
| **3** | Strona serii, canonical, sitemap, JSON-LD | nie | średnie (SEO: zmiana canonical, stare URL-e dalej działają) |
| **4** | Panele admina i organizatora: terminy, edycja „ten / wszystkie”, odłączanie | nie | niskie |
| **5** (opcja) | „Obserwuj cykl” (powiadomienia o nowych terminach, `notification_preferences`), polityka `RRULE`, festiwale z programem | być może | — |

## 8. Ryzyka

- **Fałszywe łączenie** różnych wydarzeń o ogólnym tytule. Mitygacja: lista tytułów ogólnych, wymagany sygnał 1–2, rozdzielanie przy różnych wykonawcach, „odłącz z serii” w panelu, raport backfillu przed zapisem.
- **Moderacja serii ukrywa wszystkie terminy.** Taka sama reguła obowiązuje dziś dla pojedynczego wydarzenia; silnik i tak tworzy serie tylko dla swoich rekordów z markerem.
- **SEO przy zmianie canonical:** stare URL-e nie znikają, a canonical zmieniamy stopniowo (najpierw serie silnika, potem reszta). Efekt trzeba mierzyć w Search Console.
- **Uboczne odkrycie, osobny błąd:** 7 kandydatów o tytule „blog” z `filharmonia.rzeszow.pl` (status `pending_review`) to wpisy blogowe z 2025 r., które odczyt HTML zamienił na wydarzenia w latach 2026–2027 (zły tytuł i rok). To nie dotyczy serii, ale trzeba to naprawić w ekstraktorze HTML.

## 9. Decyzje dla właściciela

1. Zgoda na tabelę `event_series` i kolumnę `events.series_id` (warunek faz 1–4).
2. Czy przyjmować ICS `RDATE` i ograniczone `RRULE` (pkt 4.4), czy zostawić pomijanie.
3. Canonical: strona serii dla powtórzeń w jednym mieście, własne strony dla trasy (rekomendacja), czy wszystko na stronę serii.
4. Czy zaczynamy od fazy 0 (bez migracji) jeszcze przed decyzją o modelu.
