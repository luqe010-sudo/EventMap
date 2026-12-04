# Business Rules

## Publiczna widoczność wydarzeń

Publiczne listy i szczegóły wydarzeń używają `lib/events.ts`.

Wydarzenie jest widoczne publicznie tylko, gdy:

- `events.status = "published"`;
- `events.visibility = "public"`;
- `events.is_cancelled` jest `null` albo `false`.

Lista publiczna jest sortowana po `events.start_at ASC`.

Upływ daty wydarzenia nie usuwa jego publicznej podstrony ani wpisu z sitemap, jeśli rekord nadal spełnia powyższe warunki. Widok szczegółów oznacza takie wydarzenie jako zakończone i promuje przyszłe podobne wydarzenia. Status `archived` nadal wyłącza rekord z publicznego frontendu.

## Daty

`lib/filters.ts` definiuje filtry:

- `today` - od początku bieżącego dnia do następnego dnia;
- `tomorrow` - następny dzień;
- `weekend` - najbliższa sobota/niedziela, a w sobotę sobota+niedziela, w niedzielę tylko niedziela;
- `week` - kolejne 7 dni;
- `custom` - konkretna data.

`getHomeData()` pobiera z Supabase wydarzenia od początku bieżącego dnia, a dokładniejsze filtry działają już w przeglądarce.

## Lokalizacja i promień

Odległość jest liczona funkcją Haversine w `distanceInKm()`.

Jeśli wydarzenie nie ma `latitude` lub `longitude`, funkcja zwraca `Infinity`. Aktualnie `filterEvents()` traktuje brak dystansu jako dopasowanie do promienia, ale sortuje takie wydarzenia na końcu.

Na stronie głównej domyślny zasięg to `Cała Polska`. W tym trybie `filterEvents()` dostaje `radiusKm: null`, więc nie ogranicza wyników promieniem; wybór miasta, GPS albo zmiana suwaka włącza lokalny filtr promienia.

Strony miast:

- korzystają z `city_pages`;
- biorą wydarzenia od początku dnia;
- pokazują wydarzenia z tym samym slugiem miasta albo w promieniu 50 km od współrzędnych miasta.

## Kategorie

Kategorie są pobierane z tabeli `categories` przez `listCategories()`.

Jeśli tabela kategorii jest pusta na stronie głównej, `getHomeData()` zwraca fallback z listy w `lib/events.ts`:

- Koncert
- Festyn
- Dozynki
- Sport
- Rodzina
- Targi
- Motoryzacja
- Kultura
- Inne

Fallback pomaga wyświetlić UI, ale formularze admina/organizatora potrzebują realnych rekordów `categories`, aby zapisywać `category_id`.

## Ceny

`isFreeEvent()` traktuje wydarzenie jako darmowe, gdy:

- `price_type` po obniżeniu liter to `free`;
- `price_type` to `bezplatne`;
- sformatowana cena zawiera tekst `bezplat`.

`formatPrice()` w `lib/events.ts` obsługuje:

- `free` albo `bezplatne`;
- `unknown`;
- zakres `price_min-price_max currency`;
- minimum;
- maksimum;
- fallback do `price_type` albo `Cena nieznana`.

## Admin

Admin:

- ma dostęp do `/admin`;
- widzi dashboard z licznikami `pending_review`, `published`, `rejected`;
- widzi ostatnio dodane wydarzenia;
- widzi listę do 250 wydarzeń w `/admin/events`;
- może tworzyć wydarzenie;
- może edytować dowolne wydarzenie;
- może ustawić status `draft`, `pending_review`, `published`, `rejected`, `archived`;
- może publikować, odrzucać, archiwizować i usuwać z listy;
- może przypisać wydarzenie do organizatora;
- może tworzyć i edytować organizatorów;
- może przypisać ownera organizatora przez `owner_user_id`.

Przy tworzeniu/edycji admina:

- status pochodzi z formularza, domyślnie `published`;
- `visibility` jest ustawiane na `public`;
- `submitted_by_organizer_id` jest ustawiane na wybranego organizatora;
- `published_at` jest ustawiane przy statusie `published`, w innym przypadku `null`;
- jeśli nie wybrano istniejącej lokalizacji, formularz może utworzyć nowy rekord `locations`;
- źródło wydarzenia jest tworzone lub aktualizowany jest pierwszy rekord `event_sources`;
- tagi (hasztagi) admin wybiera z listy bez limitu; zapis w `event_tags` ustawia dokładnie zaznaczone tagi (usuwa odznaczone, dodaje nowe).

## Tagi (hasztagi)

- Tagi tworzy i zmienia tylko admin w `/admin/tags` (`lib/admin-tags.ts`, rola sprawdzana na serwerze). Slug jest unikalny (sprawdzany przed zapisem i przez `tags_slug_key`) i po dodaniu się nie zmienia, bo jest w adresie `/tag/<slug>`; zmiana dotyczy tylko nazwy. Tagów nie usuwa się z panelu.
- Organizator i admin wybierają tagi z listy w formularzu wydarzenia (`components/EventTagPicker.tsx`). Organizator najwyżej 5 (`MAX_ORGANIZER_EVENT_TAGS` w `lib/tag-editor.ts`), admin bez limitu. Swobodnego wpisywania hasztagów nie ma.
- Limit 5 tagów organizatora sprawdza serwer przed zapisem wydarzenia i ponownie przy zapisie tagów; baza go nie wymusza.
- Zapis tagów organizatora (`saveOrganizerEventTags` w `lib/organizer-events.ts`) sprawdza na serwerze, że wydarzenie zostało zgłoszone przez organizatora powiązanego z kontem (`organizer_users` → `submitted_by_organizer_id`) i nie jest opublikowane. Edycja opublikowanego wydarzenia najpierw cofa je do `pending_review`, dopiero potem zapisuje tagi.
- Formularz bez listy tagów (błąd odczytu) nie zmienia zapisanych tagów; pusty wybór przy dostępnej liście usuwa tagi wydarzenia.
- Zapis do `tags` i `event_tags` z paneli wymaga polityk RLS z `docs/category-taxonomy-tag-write-policies.sql` (wykonane przez właściciela 2026-12-04 w Supabase SQL Editor). Bez nich wydarzenie się zapisuje, a formularz zgłasza niepotwierdzony zapis tagów.
- Event Engine (od 2026-12-04) dodaje tagi z listy do `event_tags` swoich wydarzeń: te same reguły słów kluczowych co `docs/hashtags-expansion-proposal.sql` (tytuł, słowa kluczowe źródła, wiek, kategoria, miesiąc startu; `engine/src/event-tags.ts`), maks. 5, tylko tagi istniejące w `tags`. Nigdy nie usuwa tagu i nie tworzy nowego; tagi zapisane przez admina lub organizatora zostają. Nowy tag z `/admin/tags` silnik nadaje dopiero po dopisaniu reguły w kodzie.
- Strona pokazuje nazwy 80 tagów z listy w `lib/event-tags.ts` (nie z bazy), więc zmiana nazwy jednego z nich w panelu nie zmienia hasztagu na stronie. 56 z nich zakłada `docs/hashtags-expansion-proposal.sql` (wykonany na produkcji 2026-12-04 — w `tags` jest 80 tagów).
- Hasztagi wyliczane (bez zapisu w bazie i bez strony tagu): `#Bezpłatne` z ceny (ukryty, bo cenę widać obok), sezonowe z `lib/seasons.ts` oraz z dat: `#Majówka`, `#DługiWeekend` (święta ustawowe z `lib/long-weekends.ts`), `#Wielodniowe` (od 24 h do 14 dni), `#Nocne` (start od 22:00, start o północy liczy się jako godzina nieznana).

## Organizator

Organizator:

- ma dostęp do `/organizer` tylko po zalogowaniu i przy roli `organizer`;
- musi mieć powiązanie w `organizer_users`;
- widzi wydarzenia, których `submitted_by_organizer_id` należy do jego organizatorów;
- może dodać wydarzenie;
- może edytować własne wydarzenie;
- nie może samodzielnie opublikować wydarzenia;
- nie może zmienić wydarzenia na cudzego organizatora.

Przy tworzeniu wydarzenia organizatora:

- `status = "pending_review"`;
- `visibility = "public"`;
- `created_by = auth user id`;
- `organizer_id` i `submitted_by_organizer_id` są wymuszone na dozwolonym organizatorze;
- `source_type` domyślnie to `organizer`;
- organizator może wybrać do 5 tagów z listy (zob. „Tagi (hasztagi)”).

Przy edycji:

- jeśli wydarzenie było `published`, status wraca na `pending_review` (także gdy zmieniły się tylko tagi);
- jeśli wydarzenie miało inny status, pozostaje przy dotychczasowym statusie albo `pending_review`.
- duplikat wydarzenia dostaje te same tagi (najwyżej 5).

## Płatne polecanie

- Cena: 39 zł brutto za jedno wydarzenie; sprzedawca (DevilEnergy Łukasz Szypuła) jest zwolniony z VAT, więc 39 zł to cena końcowa.
- Wyróżnienie = `events.is_featured = true` i `events.featured_until > now()`, ustawiane wyłącznie przez admina po zaksięgowaniu wpłaty. Organizator nie może ustawić tych pól.
- Domyślnie trwa do końca dnia zakończenia wydarzenia (Europe/Warsaw), maks. 30 dni od włączenia; po `featured_until` wygasa automatycznie.
- Zamówić można dla wydarzenia `published` lub `pending_review`, publicznego, nieodwołanego i niezakończonego (`getPromotionState` w `lib/promotion.ts`).
- Każde wyróżnione wydarzenie w karuzeli musi mieć widoczną etykietę „Promowane” (oznaczenie płatnego pozycjonowania).

## Usuwanie wydarzeń

Admin deletion w `adminDeleteEventAction()` usuwa kolejno:

1. `event_sources` dla wydarzenia.
2. `event_tags` dla wydarzenia.
3. `saved_events` dla wydarzenia.
4. Rekord `events`.

Kod nie używa cascade delete w aplikacji, tylko usuwa powiązania jawnie.

## Elementy wymagające potwierdzenia

- Dokładne słowniki wartości `price_type`, `visibility`, `organizers.type`, `organizer_users.role` w bazie.
- Czy brak współrzędnych powinien nadal omijać filtr promienia.
- Czy `events.slug` jest globalnie unikalny na poziomie bazy.
- Czy organizatorzy z rolą `editor` mają mieć inne uprawnienia niż `owner`.
