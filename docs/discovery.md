# Odkrywanie wydarzeń

## Audyt i zakres pierwszej wersji

Dwusegmentowy routing obsługiwał już miasto z terminem oraz kategorię z miastem. Lista publiczna ma filtrowanie dat i lokalizacji po stronie serwera, dokładną odległość w JavaScripcie, dzielone karty, mapę z klastrami i odmianę nazw miejscowości. Nowe tematy zajmują ten sam routing. Istniejące `/miasto/dzis`, `/miasto/weekend`, `/miasto/ten-tydzien`, trasy kategorii i karty zachowują adresy. Strony sezonowe korzystają z dotychczasowych adresów i okien edycji.

`lib/discovery-themes.ts` definiuje temat przez typ okresu, regułę kwalifikacji i polski tekst. `lib/discovery-theme-rules.ts` liczy dopasowania i jakość. `lib/discovery-theme-events.ts` łączy reguły z publicznym odczytem. Jedno wydarzenie może jednocześnie pasować do wielu tematów. Przy dodawaniu tematu sprawdź kolizję adresów, granice dat w Warszawie i wymagane dowody w danych. Synonimy, takie jak `/dzisiaj`, kierują do kanonicznego adresu.

Województwo korzysta z danych `locations.city_id → cities.voivodeship`. Temat „W okolicy” używa centrum miasta i domyślnego zasięgu 30 km. Brak współrzędnych ogranicza wyszukiwanie do granic miejscowości tam, gdzie jest dostępna taka opcja.

## Dane i klasyfikacja

Katalog wykorzystuje `events`, `categories`, `locations`, `cities`, `event_sources` oraz czytelne dla klienta publicznego `event_tags → tags`. Kwalifikacja opiera się na jawnych cechach w tytule, kategorii i tagach. Brak dowodu pozostawia cechę nieustaloną. Potwierdzony darmowy wstęp wymaga odpowiedniego typu ceny. Próg budżetowy używa najniższej udokumentowanej ceny w PLN, więc droższe warianty biletów mogą nadal być dostępne na stronie organizatora.

Event Engine wyznacza etykiety tymi samymi regułami przy sprawdzaniu importu i zapisuje je w wyniku zadania w SQLite. Zapis jakości i obserwacji źródła wykorzystuje istniejące pola Supabase. Pula publiczna wyznacza dopasowanie na podstawie bieżących danych katalogu, co obejmuje także starsze wpisy i ręczne edycje. Trwały odczyt etykiet importera z Supabase wymaga osobnego uzgodnienia ścieżki zapisu istniejących tagów lub zmiany modelu. [Stan Engine](event-engine/STATE.md).

## Rekomendacje

Kreator używa `POST /api/events/recommendations` z ograniczonym rozmiarem żądania. Termin, promień, budżet i wybrana aktywność ograniczają pulę. Wybór wyjścia z dziećmi lub rodziną wymaga danych potwierdzających przydatność, a pozostałe wybory towarzystwa wpływają na kolejność. Ranking korzysta także z odległości, pory rozpoczęcia, ceny, poprzedniej weryfikacji i kompletności danych. Serwer pobiera pełne karty do ośmiu najlepszych propozycji. „Zaskocz mnie” wybiera z tych wyników.

Publiczne zapytania sprawdzają `published`, `public` i nieanulowanie, a zakres dat pomija zakończone wydarzenia. Wstępny prostokąt geograficzny ogranicza odczyt, dokładne koło wyznacza odległość. Publiczny katalog korzysta z limitu puli i sygnalizuje błąd przy niepełnym odczycie. Klasyfikacja i rekomendacje są deterministyczne. Pomiar popularności wymaga danych, które nadają się do porównania wydarzeń i można je użyć w rankingu.

## Indeksacja i pomiar

Strony tematyczne dostarczają treść i linki w HTML, indywidualne metadane, canonical i nawigację okruszkową. Lista używa danych strukturalnych kolekcji, a szczegóły konkretnego wydarzenia schematu `Event`. Indeksowanie wymaga co najmniej trzech wydarzeń, w tym dwóch z miejscem i źródłem lub weryfikacją. Próg podobieństwa wynosi 85%. [Wytyczne Google dla wydarzeń](https://developers.google.com/search/docs/appearance/structured-data/event).

Sitemap `/sitemap-odkrywaj.xml` uwzględnia do ośmiu miast i dwóch województw z bieżącą podażą. To ogranicza koszt obliczeń i pozwala rozszerzać pokrycie według danych. Podstrony odczytują aktualny katalog i ustalają daty w `Europe/Warsaw`. Współdzielony odczyt w obrębie żądania pozwala generować metadane i treść na tej samej puli. W dziennikach runtime można śledzić błędy rekomendacji i odczytu tematów, a w panelu Engine stan importu i jego koszty.

GA4 rejestruje `discovery_theme_view`, `discovery_wizard_view`, `discovery_wizard_search`, `discovery_no_results`, `discovery_surprise`, `discovery_event_open`, `discovery_event_save` i `discovery_map_open`. `event_detail_action` otrzymuje m.in. pomyślne zapisy z karty szczegółów i kliknięcia z `destination` równym `organizer` lub `source`. Wymiary do analiz to m.in. `city`, `intent`, `surface`, `date`, `budget`, `audience`, `mood` i `destination`. Wspólny wybór cookies kontroluje wysyłkę. Ładunki zawierają opcje formularza i identyfikatory katalogowe. Pomiar nie przesyła współrzędnych, wpisanej frazy ani identyfikatora zalogowanego konta.

`npm run seo:gsc -- --page-regex ...` porównuje kliknięcia, wyświetlenia i zapytania dla rodziny adresów tematycznych. Test z usługą Google wymaga poświadczeń i odczytu po wdrożeniu. [Raport Search Console](search-console.md).

## Weryfikacja

Przeszły testy aplikacji i Engine (704), kontrola typów, lint z dotychczasowymi ostrzeżeniami oraz build z blokadą sieci. Odbiór HTTP na sztucznym katalogu objął alias `/dzisiaj`, dotychczasowe filtry, canonical, puste wyniki z `noindex`, województwo i obie mapy witryny. Chromium potwierdziło obsługę kreatora na 320 i 390 px, GPS, losowanie, zmianę preferencji po pustym wyniku i otwieranie mapy tematu. Test analityki przechwycił lokalne wywołania GA4 po zgodzie. Test raportu Search Console sprawdził przekazanie filtra do wszystkich pięciu zapytań przy użyciu odpowiedzi testowych.

Próba tylko do odczytu z anonimowym kluczem skonfigurowanego Supabase zwróciła HTTP 200 i publiczny rekord z relacją miasta oraz projekcjami źródeł, tagów i pól oceny. To sprawdza dostępność zapytania dla anonimowego klienta. Pełna weryfikacja zasad RLS i pokrycia tagami wymaga sprawdzenia katalogu polityk i reprezentatywnej próbki danych.

## Kolejne etapy

- Kolejne terminy i okazje warto dodawać na podstawie podaży aktualnych wydarzeń oraz zapytań w Search Console. Sezonowy temat powinien mieć potwierdzone powiązanie z okazją i datę edycji. Ferie wymagają osobnych terminów województw.
- Istniejące `organizers` i `locations` pozwalają zbudować profile organizatorów i kalendarze obiektów po potwierdzeniu danych. Artyści oraz trasy wymagają modelu wykonawców i relacji z wydarzeniami. Popularność można rozważyć po sprawdzeniu pokrycia pomiaru i prywatności danych.
- Stałe atrakcje wymagają osobnego modelu z godzinami, sezonowością i dostępnością. Obserwowanie i powiadomienia można oprzeć na istniejących preferencjach konta po ustaleniu zasad zgód i źródeł dostaw. Plan dnia wymaga danych o czasie trwania, przejazdach i kosztach całego wyjścia.
- Przed zwiększeniem pokrycia zmierz zapytania publicznego klienta i wygeneruj plany zapytań miasta, regionu oraz promienia w środowisku testowym. Repozytorium ma migracje indeksów `cities_active_slug_idx` oraz `locations_city_id_idx`. Ewentualne indeksy dla filtra publikacji/dat i wykorzystanie PostGIS wymagają potwierdzenia faktycznego stanu bazy i osobnej propozycji SQL.
