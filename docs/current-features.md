# Current Features

## Kreator wydarzeń i dwa formaty obrazów — 2026-12-05

- Formularz wydarzenia (admin i organizator) jest kreatorem krokowym: Podstawy → Termin → Miejsce → Szczegóły → Grafika, a u admina także Publikacja. Kroki można otwierać w dowolnej kolejności. „Dalej” najpierw sprawdza wymagane pola kroku. Zapis z niewypełnionym polem albo błąd serwera otwiera krok z tym polem. Wszystkie pola zostają w jednym formularzu, więc zapis, walidacja serwera i obsługa częściowego zapisu działają jak wcześniej.
- Na desktopie obok formularza jest podgląd karty wydarzenia (na żywo: tytuł, termin, miejsce, cena, grafika) i lista gotowości. Klik w pozycję otwiera odpowiedni krok. Przycisk zapisu jest stale pod podglądem.
- Wstęp wybiera się przyciskami (Bezpłatne, Płatne, Dobrowolna opłata, Nie wiem). Pola ceny pojawiają się tylko przy płatnym i dobrowolnym wstępie. Slug jest zwinięty w „Adres strony”. Całodniowość i promowanie mają przełączniki.
- Hasztagi zajmują 3–4 wiersze zamiast całej sekcji: wybrane tagi jako pigułki do usunięcia, wyszukiwarka (Enter dodaje pierwszy wynik, Backspace usuwa ostatni) i jedna grupa podpowiedzi naraz w zakładkach z licznikami. Limit 5 tagów organizatora i zapis `tag_ids` bez zmian.
- Krok „Grafika” ma dwa pola: poziome 16:9 i pionowe 4:5. Obraz o innej proporcji trafia do bliższego formatu. Kadr ustawia się przeciągnięciem, a „Cały obraz” wyłącza kadrowanie. Podgląd pokazuje, jak obraz wygląda w różnych miejscach portalu.
- Wyświetlanie obrazów jest wspólne dla kart, karuzel, strony wydarzenia, zapisanych i mapy. Każde miejsce bierze swój format. Obraz innego formatu pokazujemy w całości na rozmytej kopii zamiast czarnych pasów lub ucinania tekstu plakatu. Stare obrazy bez rozmiaru są kadrowane tylko wtedy, gdy kadr zachowuje co najmniej 90% obrazu. Szczegóły i zapis w `main_image_url` bez nowej kolumny: [event-images.md](event-images.md).
- Każda ramka obrazu na stronie głównej i podstronach ma proporcje 16:9 albo 4:5 (`app/image-frames.css`):
  - 16:9: karuzele („W ten weekend” itd.), podobne wydarzenia, zdjęcie na stronie wydarzenia i w arkuszu wydarzenia na telefonie, dymek mapy;
  - 4:5: karty „Polecane wydarzenia” (plakaty z tekstem na dolnej części; na desktopie 3 w rzędzie zamiast dużego kafla i dwóch małych), miniatury w wierszach list (strona główna, listingi, sezonowe, tematyczne, „Co dziś robimy?”), zapisane wydarzenia, lista przy mapie.
  - Miniatura w liście ma 104 px szerokości. Na telefonie kategoria na miniaturze jest ikoną, a jej nazwa zostaje dla czytników ekranu.
- Testy: `tests/event-image.test.ts`, `tests/event-editor-form.test.ts`, `tests/event-visual.test.ts`, `tests/event-editor-server.test.ts`.

## Więcej hasztagów — 2026-12-04

- Słownik hasztagów ma 80 tagów zamiast 24, w grupach: Dla kogo, Okazje i cel, Forma, Muzyka, Zainteresowania, Aktywność, Charakter, Dostępność. Nowe to m.in. `#DlaMaluchów`, `#DlaStudentów`, `#DlaDorosłych`, `#DlaSingli`, `#FerieZimowe`, `#Walentynki`, `#Wielkanoc`, `#NocMuzeów`, `#DzieńDziecka`, `#Wakacje`, `#Halloween`, `#Andrzejki`, `#BożeNarodzenie`, `#ŚwiętoNiepodległości`, `#Blues`, `#Szanty`, `#MuzykaFilmowa`, `#Rękodzieło`, `#Historia`, `#Książki`, `#Taniec`, `#Nauka`, `#Gaming`, `#Fantastyka`, `#Anime`, `#Aktywnie`, `#NaWodzie`, `#Zwiedzanie`, `#GryTerenowe`, `#Kameralne`, `#Cykliczne`, `#WymaganeZapisy`, `#BezBarier`. `#Plener` nazywa się teraz `#Plenerowe` (adres `/tag/plener` bez zmian).
- Nowe hasztagi wyliczane z dat, na kartach i stronie wydarzenia (bez linku): `#Majówka` i `#DługiWeekend` (start w długim weekendzie z polskim świętem ustawowym, także z dniem „mostu”, np. piątek po Bożym Ciele), `#Wielodniowe` (od 24 h do 14 dni) i `#Nocne` (start od 22:00 albo wieczór do rana).
- Formularze admina i organizatora oraz `/admin/tags` pokazują nowe grupy. Nowe tagi pojawią się w formularzach i na wydarzeniach dopiero po wykonaniu **`docs/hashtags-expansion-proposal.sql`** (ręcznie, w Supabase SQL Editor). Skrypt zakłada 56 tagów i przypisuje tagi istniejącym wydarzeniom ze słów kluczowych (próba na danych z 2026-12-04: ok. 1 550 tagów na ok. 1 200 opublikowanych wydarzeniach, także dla pustych dotąd gatunków `#Jazz`, `#Rock`, `#Metal`…). Rollback: `docs/hashtags-expansion-rollback.sql`.
- Strony `/tag/<slug>` działają dla nowych tagów same; indeksują się od 3 nadchodzących wydarzeń, jak dotąd.
- Szczegóły, pominięte propozycje i ograniczenia: `docs/category-taxonomy-plan.md`, „Rozszerzenie słownika hasztagów”. Testy: `tests/event-hashtags.test.ts`.

## Hasztagi w panelach admina i organizatora — 2026-12-04

- Formularz wydarzenia (admin i organizator) ma sekcję „Hasztagi”: tagi z listy jako przyciski-pigułki w grupach z `lib/event-tags.ts` (Dla kogo, Miejsce, Cel i sezon, Forma, Gatunek i temat; tagi dodane później przez admina w grupie „Inne”). Organizator wybiera najwyżej 5 — licznik „Wybrano X z 5”, a po wybraniu piątego pozostałe są wyłączone; serwer odrzuca więcej z błędem przy polu, zanim cokolwiek zapisze. Admin nie ma limitu.
- Przy edycji zaznaczone są zapisane tagi. Gdy listy tagów albo tagów wydarzenia nie da się odczytać, sekcja pokazuje komunikat, a zapis nie zmienia tagów.
- Nowa strona `/admin/tags` (menu „Słowniki” → „Tagi”): lista tagów z hasztagiem, slugiem (odnośnik do `/tag/<slug>`) i grupą, dodawanie tagu (nazwa, opcjonalny slug generowany z nazwy, bez polskich znaków) i zmiana nazwy w wierszu. Zajęty slug daje komunikat zamiast błędu.
- **SQL:** zapis tagów wymaga polityk z `docs/category-taxonomy-tag-write-policies.sql` (według właściciela wykonane 2026-12-04 w Supabase SQL Editor). Bez nich wydarzenie zapisuje się normalnie, a formularz zgłasza, że zapisu tagów nie potwierdzono; dodanie tagu w `/admin/tags` kończy się komunikatem o braku uprawnień.
- Zasady: `docs/business-rules.md` („Tagi (hasztagi)”). Testy: `tests/event-tag-panels.test.ts`.

## Dwa układy: telefon do 1023 px, desktop od 1024 px — 2026-12-04

- Serwis ma już tylko dwa układy. Do 1023 px (telefony i tablety w pionie) działa widok telefonu: nagłówek z hamburgerem, logo i dzwonkiem, hero z kafelkami kategorii, karuzele, dolne menu Odkryj / Mapa / Zapisane / Profil, mapa na pełnym ekranie i szczegóły wydarzenia w aplikacji. Od 1024 px działa szeroki układ z górnym paskiem, menu bocznym i kolumnami. Wcześniej między 761 a 1023 px pokazywał się trzeci, stary desktopowy wygląd (logo po lewej, hamburger po prawej, przyciski kategorii w rzędzie, mapa w bocznej kolumnie). Ten zakres został usunięty.
- Próg jest w jednym miejscu dla kodu JS: `PHONE_LAYOUT_QUERY` / `WIDE_LAYOUT_QUERY` w `lib/breakpoints.ts`. CSS używa tych samych liczb (`max-width: 1023px` / `min-width: 1024px`). Wcześniejsze progi pośrednie (780, 900, 901, 980, 1000 px) zostały wyrównane do 1023/1024 px, żeby widok telefonu wyglądał tak samo na całej swojej szerokości.
- Usunięty nieużywany kod starego interfejsu: komponenty `EventExplorer`, `InspirationTiles`, `PopularNearby`, `StickyFilterBar` i ok. 100 reguł CSS, które stylowały tylko je.

## Mapa i lista: nagłówek z wyszukiwaniem, wybór w panelu, powrót z filtrami — 2026-12-04

- Strona mapy na telefonie: mapa sięga samej góry ekranu, a górna belka jest niewidoczna. Zostaje z niej tylko ikona logo (link do strony głównej, jak logo w nagłówku), a w miejscu napisu „MapaImprez.pl” stoi pole „Szukaj na mapie” z przyciskiem wszystkich filtrów. Menu (hamburger) i dzwonek nie są widoczne na mapie; reszta serwisu jest pod dolnym menu. Pod polem zostają szybkie filtry. Na Odkryj i innych stronach nagłówek bez zmian. Kod: `.mapWsTopRow` / `.mapWsLogo` w `components/MobileMapView.tsx`, style w `app/app-ui.css`.
- Wybór wydarzenia na mapie (pineska albo karta) nie otwiera już osobnej dużej karty podglądu. Wydarzenie pokazuje się w tym samym panelu co lista „N wydarzeń w tym obszarze”: panel wraca do rzędu kart (także ze zwiniętego nagłówka i z pełnej listy), wybrana karta ma pomarańczową obwódkę i strzałkę na końcu i jest przewijana do widoku. Dotknięcie wybranej karty otwiera szczegóły (telefon w aplikacji, desktop na stronie wydarzenia); dotknięcie innej karty wybiera jej pineskę. Wybrane wydarzenie spoza obszaru albo dalszej strony listy dostaje kartę na początku. Na desktopie lista obok mapy działa tak samo (przewija się do wybranej karty). Esc i klik w puste miejsce mapy nadal zdejmują wybór.
- Lista wydarzeń na Odkryj nie składa już wydarzeń z jednego miejsca w „talię” z nagłówkiem miejsca i przełącznikiem „1 / 2”. Każde wydarzenie ma zwykłą kartę listy, w kolejności wyników. Usunięte: `EventVenueDeck`, `lib/event-venue-deck.ts`, `app/event-venue-deck.css` i grupowanie `groupEventsByVenue`. Opisy talii w starszych sekcjach niżej są nieaktualne.
- Powrót z filtrami (desktop i telefon): strona główna zapamiętuje w `sessionStorage` (`eventmap-workspace-return`) swój adres z filtrami przy każdej ich zmianie. „Odkryj” i „Mapa” w menu bocznym, „Odkryj” w okruszkach strony wydarzenia oraz dolne menu na telefonie prowadzą do tego adresu (Mapa z `#mapa`), więc po wejściu w szczegóły wydarzenia wraca się do tych samych filtrów. Przycisk Wstecz przeglądarki zachowywał je już wcześniej. Bez zapamiętanego adresu linki prowadzą do `/`. Kod: `storeWorkspaceReturn` / `readWorkspaceReturnUrl` w `lib/public-workspace-history.ts`, hook `components/useWorkspaceReturnHref.ts`.

## Poprawki filtrów i mapy na telefonie — 2026-12-03

- Pola „Od / Do” pod panelem pojawiają się tylko po wybraniu „Własny zakres” z listy terminu; na desktopie zajmują osobny wiersz w tej samej powierzchni, więc nie rozpychają rzędu miejsce / termin / Szukaj. Zakres ustawiony paskiem dni albo adresem widać w etykiecie pola terminu (np. „12.12–13.12”, pojedynczy dzień „12.12” — wcześniej mylące „Od 12.12”).
- Pole terminu to rozwijana lista w tym samym stylu co lista miejscowości (ta sama powierzchnia, wiersze i separator): „Wszystkie terminy” z ikoną kalendarza, separator, potem Dziś / Jutro / Ten weekend / Ten tydzień / Własny zakres; wybrana opcja ma pomarańczowy znacznik. Zastępuje systemowy `<select>`, którego lista wyglądała inaczej w każdej przeglądarce. Obsługa klawiaturą: strzałki, Home/End, Enter/Spacja, Escape. Kod: `DateDropdown` w `components/SearchPanel.tsx`.
- Arkusz „Filtry wydarzeń” na telefonie ma ten sam tonalny wygląd co reszta aplikacji (wypełnione pigułki bez obrysów, aktywna pomarańczowa). Wcześniej arkusz był wstawiany poza `.siteWrapper`, więc nie dostawał stylów aplikacji; teraz trafia do `.siteWrapper`.
- Strona mapy na telefonie: panel z listą ma trzy położenia — sam nagłówek z licznikiem, nagłówek z rzędem kart oraz pełna lista. Szybkie machnięcie przesuwa panel zawsze o jedno położenie od tego, z którego zaczęto (z pełnej listy w dół na rząd kart, z rzędu kart na sam nagłówek, i tak samo w górę); powolne przeciągnięcie zatrzymuje się na najbliższym. Dotknięcie uchwytu przełącza rząd kart i listę, a z samego nagłówka wraca do rzędu kart.
- Szybkie filtry nad mapą: aktywny filtr ma „×” i ponowne dotknięcie go wyłącza. Filtry ustawione gdzie indziej pojawiają się na początku rzędu jako usuwalne pigułki: miejscowość (z zasięgiem, np. „Wrocław + 30 km”), termin spoza skrótów (Jutro, Ten tydzień, Wybrany termin), limit ceny („Do 50 zł”) i kategoria spoza pięciu skrótów.
- Przesunięcie palcem po mapie (także po rzędzie kart i pigułkach) nie przełącza już widoku na Odkryj; z mapy wychodzi się dolnym menu.
- Na stronach miast i list zdjęcie w nagłówku zaczyna się od samej góry ekranu (wcześniej nad zdjęciem był pasek tła o wysokości 7 px).

## Mapa według „Mapa — zasady” — 2026-12-03

Dotyczy wszystkich publicznych map (strona mapy `/#mapa`, mini-mapa w panelu bocznym, mapy sezonowe, mapa na stronie wydarzenia). Kod: `components/MapLibreMap.tsx`, paleta pinesek `lib/map-category-palette.ts`, lista z klastra w `components/MobileMapView.tsx`. Zastępuje opisy wyglądu map w starszych sekcjach niżej (turkusowa kartografia, łzy z białą ikoną, promień zależny od szerokości).

- Klastry do zoomu 14 (`clusterMaxZoom`), od 15 same pineski. Stały promień grupowania: 56 px, a 48 px na telefonie i w wąskich mapach. Koła 40 / 48 / 56 / 64 px od 2 / 10 / 50 / 200 wydarzeń, pomarańczowe (`#FA5907`) z delikatną poświatą, ciemna liczba; od 1000 skrót „1,2 tys.”. Najechanie powiększa poświatę.
- Klik w klaster przybliża mapę (500 ms). Gdy klastra nie da się już rozbić (poziom rozbicia powyżej 14 albo wszystkie wydarzenia w jednym miejscu), lista obok mapy (na telefonie w rozwiniętym panelu) pokazuje tylko jego wydarzenia od najwcześniejszego, z nagłówkiem „N wydarzeń w tym miejscu” i strzałką powrotu do wydarzeń z obszaru. Liczba zgadza się z liczbą na klastrze.
- Pineski: okrągłe 34 px w kolorze kategorii z palety mapy (koncerty / festiwale fiolet, kultura turkus, rodzinne róż, targi żółty, sport niebieski, stand-up / kabaret limonka, imprezy / festyny róż, charytatywne zieleń, motoryzacja, dożynki, inne), ciemna ikona kategorii, ciemna obwódka i cień. Nieznana kategoria dostaje rozjaśniony kolor z bazy. Wcześniejsze wydarzenia są rysowane nad późniejszymi.
- Wybrane wydarzenie: pomarańczowa pineska 48 px z krótką nóżką, rysowana nad klastrami. Mapa przesuwa się tylko wtedy, gdy pineska jest poza widokiem.
- Kamera: mapa kadruje się raz na wybrane miejsce (cała Polska albo miejscowość). Zmiana daty, ceny czy kategorii przelicza klastry, ale nie rusza widoku.
- Podczas ładowania stare pineski zostają, a przy liczniku kręci się mały wskaźnik. Lista „N wydarzeń w tym obszarze” odświeża się 300 ms po zatrzymaniu mapy.
- Esc zamyka najpierw podgląd wydarzenia, potem listę z klastra, a dopiero następny wraca z mapy do listy. Klik w puste miejsce mapy zamyka podgląd. Przyciski mapy: „Przybliż”, „Oddal”, „Moja lokalizacja”.
- Kartografia: neutralny grafit z makiet — tło `#0E141C`, województwa `#16202B` z ciemnymi granicami, drogi w odcieniach `#18212B`–`#2B394A`, woda `#0C1A27`, parki `#111E19`, szare etykiety. Bez neonowej obwódki Polski.
- Nie zrobione z makiet (osobny etap): panel telefonu w trzech położeniach, legenda kategorii, niebieska kropka GPS, „Szukaj w tym obszarze”, wspólne podświetlanie pineski i wiersza listy z dymkiem, znaczki „trwa teraz” / „zapisane” / „promowane”, grupowanie po miejscu z licznikiem na pinesce, wiersz „bez lokalizacji”, podgląd nad pineską na desktopie. Rozsuwanie nakładających się pinesek działa teraz od zoomu 15.

## Szeroki układ desktop (≥1024 px) — 2026-12-03

Według makiet 1920 px (Home-wide, Mapa-wide, Wydarzenie-wide, Lista-wide, Kreator-wide, Sezon-wide). Style w `app/wide-layout.css` (ładowany jako ostatni), menu boczne w `components/WideRail.tsx`. Poniżej 1024 px działa widok telefonu (od 2026-12-04, zob. wyżej).

- Szkielet: przyklejony górny pasek na całą szerokość (logo, szerokie pole wyszukiwania, „Dodaj wydarzenie”, plan/powiadomienia, konto), pod nim siatka `300 | 1fr | 400` z odstępem 32 px i marginesem 24 px. Poniżej 1600 px `260 | 1fr | 360` z odstępem 24 px, poniżej 1280 px lewa kolumna ma 76 px (same ikony). Boczne kolumny przyklejają się 96 px od góry i przewijają się osobno, gdy są dłuższe niż ekran.
- Lewa kolumna: Odkryj / Mapa / Co dziś robimy? / Zapisane / Na sezon (bieżący sezon), kategorie (wg popularności z tabeli `categories`), sekcje danej strony, strony sezonowe i mała stopka prawna (Regulamin i prywatność, Ustawienia cookies, Dla organizatorów, Promuj wydarzenie). Na stronach z tym menu duża stopka znika.
- Pole w górnym pasku: na stronie głównej i listach wyszukuje w bieżących wynikach (z filtrami w adresie), na innych stronach otwiera wyniki na stronie głównej (`/?q=`). Pole frazy w panelu wyszukiwania jest wtedy ukryte; miejscowość, termin i kategorie zostają w treści.
- Strona główna i listy: nagłówek (tytuł, „dzień tygodnia, data · N wydarzeń”, przełącznik Kafelki / Lista / Mapa), pasek 14 dni (Dziś, Jutro, potem dni tygodnia; weekend wyróżniony, „Więcej” otwiera pełne filtry; kliknięcie kolejnego dnia rozciąga wybór do niego, np. Sob 12 + Niedz 13 = `dataOd=…12&dataDo=…13`, kliknięcie skrajnego dnia zakresu go odznacza, kliknięcie dnia w środku zostawia tylko ten dzień; dni wewnątrz zakresu są jaśniejsze), „Tylko bezpłatne”, panel wyszukiwania z kategoriami (okrągłe ikony z podpisem pod spodem, jak na telefonie), „Polecane” jako duża karta i dwie mniejsze (od 1280 px). Dni, „Tylko bezpłatne” i kategorie w menu bocznym zmieniają te same filtry co dotąd (adres `kiedy`, `dataOd`, `cena`). Prawa kolumna: mapa, nadchodzące wydarzenia, karta „Co dziś robimy?” i karta dla organizatorów. Na listach (aktywny filtr) menu boczne ma też sekcje Kiedy (radio), Cena (radio) i Odległość (suwak, gdy znane jest centrum miejscowości).
- Mapa: menu boczne zostaje, obok lista „N wydarzeń w tym obszarze” (do 440 px) i mapa na resztę ekranu. Kategorie w menu włączają i wyłączają filtr kategorii.
- Strona wydarzenia (według makiety „Wydarzenie”): okruszki „Odkryj › Kategoria › Miasto › Tytuł”, szerokie zdjęcie z przyciskami Udostępnij i serduszkiem, etykiety kategorii (kolor kategorii) i „Bezpłatne”, duży tytuł i lead, wiersz faktów (data z godziną, miejsce z adresem, cena), „O wydarzeniu”, „Lokalizacja” — mapa z adresem i przyciskami „Wyznacz trasę” / „Pokaż na naszej mapie” na mapie, „Podobne wydarzenia” jako 4 karty (od 1280 px; niżej 2). Po prawej przyklejona kolumna: karta Kiedy / Cena z „Strona wydarzenia”, „Zapisz”, „Do kalendarza” (plik .ics tworzony w przeglądarce, strefa Europe/Warsaw) i „Udostępnij”; „Źródło informacji” (z dopiskiem, gdy organizator nie jest zweryfikowany); „W pobliżu” — 3 wydarzenia i „Więcej” do strony miasta. Gdy przeglądarka nie ma WebGL, w miejscu mapy jest komunikat zamiast błędu całej strony.
- Kategorie w menu bocznym mają te same ikony, kolory i nazwy co kategorie w panelu wyszukiwania (`components/CategoryLook.tsx`). Widać 6 najpopularniejszych, reszta rozwija się pod „Więcej (N)” / „Mniej”; aktywna kategoria jest widoczna także po zwinięciu.
- Przyciski kategorii (okrągłe ikony w panelu wyszukiwania, menu boczne, szybkie filtry nad mapą na telefonie) pokazują tylko kategorie i przyciski tagów („Dla dzieci”, „Charytatywne”), które mają wydarzenia przy bieżących filtrach: miejscowości lub punkcie z promieniem, terminie, cenie i frazie. Np. Kraków + Dziś może zostawić same „Koncerty”; po wyczyszczeniu terminu reszta wraca. Wybrana kategoria zostaje widoczna, nawet gdy jest pusta. Kolejność bez zmian (popularność, „Inne” na końcu). Strona renderowana na serwerze ma od razu właściwe przyciski. Po zmianie filtrów przeglądarka pobiera liczniki z `GET /api/events/category-counts`; do odpowiedzi zostają poprzednie przyciski, a przy błędzie widać wszystkie. Zmiana samej kategorii nie wysyła zapytania. Kod: `lib/category-buttons.ts`, `searchPublicCategoryButtonCounts` w `lib/events.ts`.
- Menu boczne mają też podstrony: regulamin, „Dla organizatorów”, „Promowanie wydarzeń”, logowanie, rejestracja, odzyskiwanie i zmiana hasła, onboarding, konto, strona 404 i strony tematyczne (`components/WidePage.tsx`). Formularze, przyciski i baner cookies mają wygląd tonalny (bez obramowań). Strona „Nie udało się wylogować” zostaje bez menu.
- Mapa na desktopie: menu boczne da się przewijać i klikać. Lista obok mapy pokazuje miniatury wydarzeń — pobierane partiami po 40 z `GET /api/events/images?ids=…` (tylko opublikowane, publiczne, nieanulowane; maks. 60 identyfikatorów), do czasu pobrania widać ikonę kategorii.
- Ładowanie strony głównej od 1024 px pokazuje już menu boczne i układ kolumn, więc strona nie przeskakuje ze starego wyglądu na nowy.
- Strona główna: pola miejscowości i terminu nie są ucinane (pole frazy jest w górnym pasku), karty „Polecane” są niższe (wiersze 196 px), w karcie „Co dziś robimy?” przycisk „Zacznij” jest na całą szerokość pod tekstem. Panel „Więcej” filtrów ma wygląd tonalny.
- „Co dziś robimy?”: pytanie w środku, wyniki w prawej kolumnie (przed wyszukaniem jest tam podpowiedź).
- Strony sezonowe: miasta z licznikami w menu bocznym (odnośniki do sekcji miast), w środku nagłówek i wydarzenia w siatce, po prawej podsumowanie z najliczniejszymi miastami, „Także w sezonie” i karta dla organizatorów.
- Nie zrobione, bo wymagałyby nowych danych lub tabel: powiadomienia (dzwonek nadal otwiera „Twój plan wydarzeń”), „Twoje miasta” / „Dodaj miasto”, licznik zapisanych przy „Zapisane”, wybór miasta z promieniem w górnym pasku (miasto wybiera się w panelu wyszukiwania), mapa Polski z licznikami na stronach sezonowych, postęp kreatora w lewej kolumnie (zostaje w formularzu).

## Aplikacyjny wygląd portalu — 2026-12-03

- Nowa warstwa stylów `app/app-ui.css` (ładowana po pozostałych; po niej jest już tylko `app/wide-layout.css`) wzorowana na makietach z 3 grudnia. Elementy oddzielają tonalne powierzchnie zamiast obrysów: tło `#0B1017`, powierzchnie `#121922` / `#19222D` / `#232E3C`, tekst `#F3F6FA` / `#B3BECB` / `#8A97A8`. Marka bez zmian (`#FA5907`, tekst akcentowy `#FF8A4C`, Inter). Obrysy zostały tylko tam, gdzie niosą znaczenie: fokus klawiatury, pola w formularzach, zaznaczony wybór. Poświaty przy aktywnych elementach, przyciskach CTA i rozbłyski tła zostają.
- Pomarańczowe przyciski (Szukaj, „Zobacz bilety / strona wydarzenia”, przyciski kreatora, aktywna kategoria) mają ciemny tekst `#1A0A02`; biały na `#FA5907` miał kontrast ok. 3:1.
- Telefon: pływający, matowy dolny pasek z zaokrąglonymi rogami i pozycjami Odkryj / Mapa / Zapisane / Profil (plus „Wydarzenie”, gdy jest otwarte). „Zapisane” prowadzi do zapisanych wydarzeń (`/account#saved-events`, organizator: `/organizer/saved`). Okrągłe przyciski menu i planu w nagłówku.
- Strona główna na telefonie: tytuł, pole wyszukiwania, pod nim pola miejscowości i terminu, a niżej okrągłe ikony kategorii (aktywna pomarańczowa z poświatą). „Co dziś robimy?” jest kartą z ikoną i opisem.
- Desktop: wyszukiwarka to jedna powierzchnia z polami miejscowości, frazy i terminu oddzielonymi cienką linią i przyciskiem Szukaj. Rozmiar kart „Polecane wydarzenia” bez zmian.
- Karty: zdjęcie z zaokrągleniem, na nim matowe etykiety kategorii i serca bez obrysu. Na półkach (weekend, za darmo) tekst leży pod zdjęciem bez obudowy. Wiersze listy to zaokrąglona miniatura i tekst, tło pojawia się dopiero po najechaniu. W taliach miejsc karty mają pełne tło, żeby nie prześwitywały karty pod spodem.
- Strona wydarzenia: sekcje to powierzchnie bez ramek. Szczegóły (Kiedy, Gdzie, Cena, Kategoria) to wiersze z odstępem: ikona w kafelku, nad wartością mała etykieta. Przycisk biletów ma 48–50 px wysokości, „Udostępnij” jest obok (desktop) albo pod nim (telefon), a „Pokaż na naszej mapie” i „Otwórz w Google Maps” mają równą szerokość.
- Kreator „Co dziś robimy?” pokazuje jedno pytanie na ekran (Gdzie, Kiedy, Z kim, Budżet, Nastrój) z paskiem postępu „Krok N z 5”, podsumowaniem odpowiedzi (kliknięcie wraca do kroku) i dużymi kafelkami wyboru z ikonami. „Pokaż od razu” wyszukuje z dotychczasowymi wyborami. Zapytanie do `/api/events/recommendations` bez zmian.
- Strony sezonowe i tematyczne: chipy miast bez obrysów; na telefonie lista miast przewija się w poziomie.
- Desktop: strona nie ma dekoracyjnego tła ani ramki z zaokrąglonym kontenerem; nagłówek, treść i stopka leżą na jednolitym tle `#0B1017`, a treść zachowuje dotychczasową szerokość. Podstrony bez zdjęcia w nagłówku nie mają już zdjęcia koncertu w tle. Mapa w bocznej kolumnie strony głównej nie ma tła karty.
- Strona mapy (`/#mapa`, zakładka Mapa, „Otwórz mapę”, „Pokaż na naszej mapie”): nad mapą wyszukiwarka i szybkie filtry (Dziś, Ten weekend, Bezpłatne, pięć najpopularniejszych kategorii), które zmieniają te same filtry co Odkryj. Lista „N wydarzeń w tym obszarze” pokazuje tylko punkty z widocznego fragmentu mapy i odświeża się po przesunięciu albo przybliżeniu; pod licznikiem są aktywne filtry (kategoria, termin, cena) i sortowanie: według terminu albo od środka mapy. Kliknięcie pozycji przybliża mapę do pinezki i otwiera kartę wydarzenia.
  - Telefon: mapa na cały ekran, pod nią panel z przewijanymi w poziomie kartami; „Lista” rozwija panel do przewijanej listy. Przy otwartej karcie wydarzenia panel się chowa. Panel można przeciągać za uchwyt albo nagłówek: podąża za palcem, a po puszczeniu domyka się do rozwiniętej lub zwiniętej pozycji (krótki ruch wraca, szybkie machnięcie decyduje o kierunku); dotknięcie uchwytu przełącza panel. Klastry na mapie zmieniają się przy przybliżaniu razem z licznikami (bez wygaszania etykiet), więc nie zostają same liczby bez kółek.
  - Desktop: osobny widok pod nagłówkiem, lista po lewej i pełna mapa po prawej (jak na makiecie). Adres dostaje `#mapa`, więc przycisk Wstecz i odświeżenie wracają do mapy; „Odkryj” w nagłówku ją zamyka. „Zobacz szczegóły” w karcie prowadzi do strony wydarzenia.
- Mapy (kartografia, pinezki, klastry, podgląd wydarzenia na mapie) zachowują dotychczasowy wygląd: wewnątrz map przywrócone są poprzednie zmienne kolorów. Panele admina i organizatora zachowują swoje kolory.

## Powtarzające się terminy jako jedna karta — 2026-12-01

- Ten sam tytuł w tym samym miejscu (`locations.id`) to kilka terminów jednego wydarzenia, np. spektakl grany kilka razy, cotygodniowy pubquiz, parkrun. Listy (strona główna, kategorie, miasta, strony tematyczne, kreator) pokazują je jako jedną kartę z najbliższym pasującym terminem i etykietą „jeszcze N terminów”. Najechanie na etykietę pokazuje kolejne daty. Licznik wyników i liczby w kategoriach liczą karty.
- Na mapie takie terminy dają jedną pinezkę zamiast stosu identycznych, a dymek pokazuje „jeszcze N terminów” z pierwszymi datami.
- Strona wydarzenia ma w „Szczegółach wydarzenia” pozycję „Inne terminy w tym miejscu” z linkami do pozostałych nadchodzących dat. W „Podobnych wydarzeniach” nie powtarza się to samo wydarzenie.
- Grupowanie dzieje się przy odczycie (`lib/event-occurrences.ts`, `lib/events.ts`), bez zmian w bazie. Wydarzenia w innym miejscu albo z innym tytułem zostają osobno. To faza 0 planu [docs/event-series-plan.md](event-series-plan.md).

## Ciemny wygląd portalu — 2026-11-30

- Strony publiczne oraz panele konta, organizatora i administratora zawsze wyświetlają się w ciemnej palecie. Usunięto przełączniki desktopowy i mobilny oraz zapis wyboru motywu w przeglądarce.
- Publiczne mapy wydarzeń mają ciemną kartografię, polskie etykiety oraz kolorowe pinezki kategorii oraz wspólne klastry (bąble z liczbą wydarzeń).

## Karty na stronach tematycznych — 2026-11-28

- Listy tematyczne miast i województw, strony sezonowe oraz wyniki kreatora korzystają z tych samych kart co strona główna i strony kategorii. Na telefonie miniatura pojawia się obok tytułu, terminu, miejsca i ceny.
- Adres `/wroclaw/w-weekend` przekierowuje do kanonicznego `/wroclaw/weekend`. Manifest serwisu wskazuje tryb przeglądarki dla uruchamiania z ikony.

## Karty wyników na telefonie — 2026-11-28

- Lista wydarzeń na stronie głównej i listy na stronach kategorii oraz miast używają tego samego zwartego układu poziomego. Obok miniatury widać tytuł, termin, miejsce i cenę. Z karty można otworzyć szczegóły, zapisać wydarzenie oraz, jeśli ma współrzędne, pokazać je na mapie.

## Obrysy w publicznym interfejsie — 2026-11-27

- Odstępy i różnice w tle oddzielają karty i sekcje w publicznej części portalu. Obrysy pomagają rozpoznać pola formularzy, aktywny wybór i fokus klawiatury.
- Nieaktywne kafelki kategorii i pola wyszukiwarki w ciemnym motywie mają ten sam styl na stronie głównej, po zastosowaniu filtrów i na listach kategorii i miast. Tło oddziela dolny pasek nawigacji również na podstronach. Aktywna zakładka, wybrana kategoria i fokus klawiatury mają widoczne obrysy.

## Odkrywanie wydarzeń i „Co dziś robimy?” — 2026-11-27

- Strona miasta prowadzi do aktualizowanych list „Dzisiaj”, „Jutro”, „W weekend”, „Za darmo”, „Z dziećmi”, „Na randkę” i „W okolicy”. Wspólny katalog obsługuje także dodatkowe intencje oraz wybrane listy wojewódzkie. Listy mają własne daty, linki do wydarzeń i powiązane tematy. Adresy `/miasto/dzis`, `/miasto/weekend` i `/miasto/ten-tydzien` nadal działają.
- Kreator `/co-dzis-robimy` wybiera do ośmiu propozycji według miejsca lub geolokalizacji, terminu, towarzystwa, budżetu i charakteru wyjścia. „Zaskocz mnie” korzysta z dopasowanych propozycji. Przy braku wyników formularz pozwala zmienić wybory.
- Cena bez potwierdzenia nie kwalifikuje wydarzenia do listy bezpłatnej. Współrzędne przekazane za zgodą przeglądarki służą do wyszukania rekomendacji. Analityka nowych stron i kreatora podlega dotychczasowej zgodzie na cookies.
- Podstrony z małą liczbą przydatnych wyników lub silnie zbliżone do innych list są dostępne z linków, z dyrektywą `noindex`. [Zasady odkrywania](discovery.md).

## Panel Event Engine w zakładkach — 2026-11-30

- `/admin/engine` jest podzielony na zakładki: Przegląd, Konsola, Decyzje, Źródła, Agenci, Pokrycie, Koszty i AI, Dziennik. Przegląd mieści na jednym ekranie stan silnika, wskaźniki dnia z porównaniem do wczoraj, listę „Wymaga uwagi” z odnośnikami, pasek statusów źródeł, zużycie budżetu i limitów AI oraz stan agentów. Plakietki na zakładkach pokazują liczbę spraw do załatwienia. Zakładka Decyzje oddziela ważne decyzje dla działania aplikacji (reguły prawne, polityki właściciela) od drobnych decyzji o pojedynczych źródłach, parserach i brakujących miastach. Drobne są w zwiniętej tabeli i nie liczą się do plakietek.
- Zakładka **Konsola** w `/admin/engine` to podgląd pracy silnika na żywo w stylu konsoli agenta: każde rozpoczęte, zakończone (z krótkim wynikiem i czasem), ponawiane, odłożone i nieudane zadanie, każdy wpis agenta i każde żądanie sieciowe (adres, status, rozmiar, czas). Na dole widać zadania w toku z licznikiem czasu. Pasek stanu mówi wprost, czy silnik pracuje, czeka, jest zatrzymany wyłącznikiem, stoi bez VPN, czy nie daje sygnału życia (brak sygnału > 30 s = proces mógł się wysypać). Odświeżanie co 2 s, gdy zakładka jest widoczna; filtry: wszystko / zadania / sieć / ostrzeżenia i błędy oraz wybór agenta; przy przewinięciu w górę konsola nie przeskakuje, tylko pokazuje przycisk „↓ N nowych wpisów”.
- Agenci są pokazani jako karty (kolejka, w toku, martwe zadania, odsetek udanych przebiegów), kategorie pokrycia jako paski, a formularz dodawania źródła jest zwinięty. Aktywna zakładka jest w adresie (`?tab=`) i zostaje po zapisaniu formularza.

## Usunięta strona /bot — 2026-11-30

- Na polecenie właściciela usunięto publiczną stronę **/bot** (wcześniej opisywała automat MapaImprezBot i jego nagłówek). Adres zwraca 404. Silnik nie przedstawia się już nazwą ani domeną serwisu (neutralny User-Agent), patrz `docs/event-engine/legal-policy.md`.

## Event Engine i strona /bot — 2026-11-26

- Panel admina ma nową sekcję **Event Engine** (`/admin/engine`): status 13 agentów z pauzą, liczby nowych/aktualizowanych wydarzeń, mapa pokrycia województw, rejestr źródeł z podstawą prawną (wstrzymanie, ponowna weryfikacja, autopublikacja, wycofanie rekordów), kolejka decyzji właściciela, incydenty, historia działań, koszty i twarde limity budżetu, raport dzienny oraz globalny wyłącznik awaryjny. Bez skonfigurowanego silnika strona pokazuje instrukcję podłączenia. Szczegóły: [docs/event-engine](event-engine/AGENTS.md).
- (Usunięte 2026-11-30.) Publiczna strona **/bot** opisywała automat MapaImprezBot.
- Wydarzenia z silnika trafiają do istniejącej moderacji (`pending_review`) z markerem `EventMap engine v1` w notatce i z linkiem do strony organizatora. Od 2026-12-01 opis zawiera fakty szczegółowe ze strony wydarzenia (wykonawcy, wiek, czas trwania, otwarcie drzwi, zapisy) albo opis przeredagowany własnymi słowami przez AI; zdjęcie tylko z wolną licencją (licencja zadeklarowana przez organizatora albo Wikimedia Commons), w przeciwnym razie okładka EventVisual.
- Od 2026-12-05 silnik może dobrać zdjęcie z Wikimedia Commons znalezione przez Openverse, gdy wydarzenie nie ma własnego. Domyślnie wyłączone (`ENGINE_OPENVERSE`). Zdjęcie samego obiektu ma zwykły podpis. Zdjęcie tematu (np. koncert jazzowy, scena teatralna) ma na kartach plakietkę „Zdjęcie ilustracyjne”, a na stronie wydarzenia podpis „Zdjęcie ilustracyjne · Fot. autor, licencja · Wikimedia Commons” (parametr `ilu=1` we fragmencie `main_image_url`, `lib/image-credit.ts`, `components/EventVisual.tsx`).
- Zdjęcie z wolną licencją ma na stronie wydarzenia podpis „Fot. autor, licencja · Wikimedia Commons” z linkiem do strony pliku (dane atrybucji we fragmencie `main_image_url`, `lib/image-credit.ts`); na kartach podpis jest w podpowiedzi (`title`).

## Spójność podstron i stopki — 2026-11-26

- Dół widoku odkrywania korzysta z tych samych powierzchni i akcentów co sekcje polecane. Dotyczy to listy, kafelków kategorii, odnośników do miast, tekstu SEO, kart informacyjnych i stopki. Stopka na telefonie uwzględnia odstęp od dolnej nawigacji.
- Listy kategorii i miast mają hero z fotografią, wspólne filtry, poziome karty wyników oraz panel mapy i nadchodzących wydarzeń na desktopie. Na telefonie licznik, sortowanie i filtry są dostępne nad wynikami.
- Szczegóły wydarzenia układają zdjęcie, tytuł i najważniejsze informacje w siatkę na desktopie oraz w jedną kolumnę na telefonie. Motyw kart, akcji i odnośników jest wspólny dla samodzielnej strony i szczegółów otwieranych w mobilnym widoku odkrywania.
- Mapa na telefonie znów startuje od całej Polski: margines dolny liczy się tylko z widocznego dolnego menu (ukryte menu podstron ma tę samą klasę) i jest ograniczony do ok. 60% wysokości mapy. Wybranie pinezki przybliża mapę do wydarzenia nad kartą podglądu. Otwarte wydarzenie dodaje do dolnego menu piątą zakładkę „Wydarzenie”, która wraca do jego szczegółów z Listy lub Mapy.
- Zakładka Lista została połączona z Odkryj: dolne menu ma pozycje Odkryj / Mapa / Profil (plus „Wydarzenie”, gdy jakieś jest otwarte), także na podstronach. Odkryj bez filtrów pokazuje półki odkrywania, a pod nimi pełną listę wydarzeń; „Zobacz listę” przewija do niej. Każdy aktywny filtr (kategoria, miejscowość, termin, fraza, cena) przełącza Odkryj w układ listingu: na górze „Polecane wydarzenia”, pod nimi wyniki z nagłówkiem i liczbą. Ponowne kliknięcie aktywnego kafelka wraca do odkrywania. Stare odnośniki `#events-list` otwierają Odkryj przy wynikach.
- „Polecane wydarzenia” najpierw pokazują aktywnie promowane wydarzenia pasujące do filtrów, następnie pozostałe promowane (gdy filtr ma ich za mało), a wolne miejsca (do 8) uzupełniają zwykłe wydarzenia z filtra.
- Do czasu odpowiedzi nowego wyszukiwania lista pokazuje szkielet i „Szukam wydarzeń…” zamiast pustego stanu z poprzednią liczbą wyników. Tytuł karty przeglądarki i nagłówek listy (np. „Wyniki dla „jarmark””) podążają za filtrami.
- Promień grupowania zależy od szerokości mapy (mniejszy w podglądzie panelu bocznego i na telefonie, pełny na szerokiej mapie), więc mapa pokazuje rozkład wydarzeń w kraju bez zlewania się w kilka bąbli. Strony sezonowe mają dolną nawigację.
- Telefon: nagłówek strony głównej i list kategorii zostaje przezroczysty i przewija się razem ze zdjęciem hero (wcześniej po 4 px stawał się ciemną belką zasłaniającą górę zdjęcia). Podstrony bez zdjęcia w nagłówku (wydarzenie, strony informacyjne, profil) wykorzystują tę samą fotografię koncertu, przyciemnioną i płynnie przechodzącą w tło. Na desktopie zdjęcie znajduje się po prawej stronie.
- Wyszukiwarka (2026-12-01) nie powiela pól w panelu filtrów. Rząd kategorii zaczyna się od „Wszystkie” i zawiera wszystkie kategorie w kolejności popularności: najwięcej nadchodzących publicznych wydarzeń w bazie (opublikowane, publiczne, nieanulowane, niezakończone), „Inne” zawsze na końcu. Liczniki liczy `lib/category-popularity.ts` (zapytania `count` bez pobierania wierszy, cache 1 h); przy błędzie zostaje kolejność `sort_order`. Rząd przewija się w bok — na telefonie gestem (ucięty kafelek sygnalizuje kolejne), na komputerze także strzałkami przy wygaszonych krawędziach. Wybrana kategoria jest przewijana do widoku.
- Kategorie i hasztagi (etap 3 planu `docs/category-taxonomy-plan.md`, 2026-12-04):
  - przyciski kategorii (rząd, menu boczne, „Więcej”) nie pokazują kategorii nadrzędnej „Kultura” ani starych kategorii zamienionych na tagi („Rodzinne”, „Charytatywne”); w ich miejscu są przyciski tagów „Dla dzieci” i „Charytatywne”, które prowadzą do `/tag/dla-dzieci` i `/tag/charytatywne`. Kategorie i tagi bez nadchodzących wydarzeń są ukryte (liczniki z `lib/category-popularity.ts`, cache 1 h; na razie w skali całej Polski, nie wybranego miasta i terminu);
  - `/kultura` i `/kultura/<miasto>` zostają i pokazują wydarzenia z teatru, wystaw, kina i warsztatów; `/kultura` jest w `sitemap-categories.xml`, a `/kultura/<miasto>` w trasach kategorii i miast;
  - `/rodzinne…` i `/charytatywne…` przekierowują 308 na strony tagów (z miastem; `/dzis`, `/weekend`, `/ten-tydzien` stają się filtrem `kiedy`), choć wiersze kategorii istnieją do etapu 4;
  - strony tagów `/tag/<tag>` i `/tag/<tag>/<miasto>` (oraz `/tag/<tag>/lokalizacja?lat=…&lng=…` dla punktu) mają te same filtry, mapę i listę co strony kategorii; indeksowane są tylko przy co najmniej 3 nadchodzących wydarzeniach, a takie tagi trafiają do `sitemap-tags.xml`. Wyszukiwanie przyjmuje `tag=<slug>` albo `categorySlug=tag/<slug>`;
  - hasztagi (`#DlaDzieci`, `#Mikołajki`): na kartach list i karuzel 2–3 w jednym wierszu, na stronie wydarzenia wszystkie jako odnośniki (tag → `/tag/<tag>`, sezon → strona sezonowa). Pokazywane są tagi zapisane w `event_tags` i tagi sezonowe wyliczane z `lib/seasons.ts`; `#Bezpłatne` jest pomijany, bo cenę widać obok. Tagi czyta osobne zapytanie, więc brak uprawnień do `event_tags` ukrywa tylko hasztagi.
- Długie nazwy pod okrągłymi ikonami kategorii (np. „Warsztaty i edukacja”) łamią się na dwa wiersze; pojedyncze długie słowo zostaje w jednym wierszu i lekko poszerza kolumnę.
- Na końcu rzędu stoi zawsze widoczny kafelek „Więcej” (z liczbą, gdy aktywny jest filtr ceny). Otwiera menu „Kategorie i cena”: wszystkie kategorie jako małe pigułki i cenę (Każda cena / Za darmo / Do 20, 50, 100, 200 zł; wartość z URL spoza listy jest dodawana jako opcja). Na komputerze to dymek pod rzędem (zamyka go klik obok, Escape albo „Gotowe”), na telefonie arkusz od dołu („Pokaż wyniki”). Skróty „Za darmo” i „Na weekend” usunięto, bo powielały cenę i termin; pole wyszukiwania nie ma ikony filtrów.
- Zasięg jest ukryty w rozwinięciu pola miejsca: po wybraniu miejscowości ze współrzędnymi lista podpowiedzi zaczyna się suwakiem „Zasięg” (lewy koniec = „Tylko ta miejscowość”, dalej 5–200 km co 5 km; dla punktu GPS od 5 km). Wyszukiwanie odświeża się 300 ms po zatrzymaniu suwaka. Przy „Cała Polska” suwaka nie ma. Samo pole pokazuje tylko nazwę miejscowości; aktywny promień widać w nagłówku strony („i okolicy · 25 km”).
- „Własny zakres” w polu terminu pokazuje pola Od/Do w jednej linii pod polami wyszukiwarki (komputer i telefon), bez otwierania panelu.
- Pełny arkusz „Filtry wydarzeń” (miejscowość z suwakiem zasięgu, termin, kategorie, cena, aktywne filtry) otwiera wyłącznie przycisk filtrów na mapie telefonu, która nie ma pól wyszukiwarki. Pasek nad wynikami list ma licznik i sortowanie.
- Lista podpowiedzi miejscowości na telefonie dopasowuje wysokość do obszaru nad klawiaturą (`visualViewport`), a po otwarciu klawiatury pole przewija się na górę, więc podpowiedzi nie chowają się pod klawiaturą.
- Otwarcie wydarzenia z Odkryj zaznacza je też na mapie: zakładka Mapa pokazuje jego mini kartę i centruje pinezkę nad nią (mapa ukryta w chwili wyboru centruje się po pokazaniu). W bloku „Lokalizacja” szczegółów wydarzenia jest przycisk „Pokaż na naszej mapie” obok „Otwórz w Google Maps”. W widoku osadzonym przełącza na zakładkę Mapa, a na osobnej stronie wydarzenia prowadzi do `/#mapa=<id>`, gdzie strona główna wybiera i centruje to wydarzenie (na desktopie w mapie panelu bocznego).

## Odwzorowanie wizualizacji — druga iteracja, 2026-11-25

Porównanie pikselowe z trzema wizualizacjami (desktop 1586 × 992, telefon 390 × 844) i poprawki proporcji, kolorów, krawędzi i cieni. Priorytetem jest widok telefonu.

- **Desktop:** dwa rzędy treści jak na wizualizacji — polecane obok mapy (ok. 2:1), a „W ten weekend” obok szerszego panelu „Nadchodzące wydarzenia” (ok. 60/40, panel przyklejony przy przewijaniu). Wyszukiwarka 44 px w proporcjach 232/475/242/208, chipy 38 px z promieniem 13 px, tytuł hero 47–48 px bez ściskania liter, podtytuł 15/22 px z tekstem „Znajdź ciekawe wydarzenia w Twojej okolicy…”, linki menu przesunięte jak na wzorcu. Między 1100 a 1300 px pola i chipy zwężają odstępy, żeby nic się nie ucinało; poniżej 1100 px zostaje dotychczasowy układ z bocznym panelem.
- **Telefon:** nagłówek bez osobnego paska leży na zdjęciu hero do pierwszego przewinięcia; marginesy 11 px; tytuł 27 px, podtytuł 12,5 px; kafelki 64 px (ikona nut ♫ dla koncertów, maska teatralna dla kultury); wyszukiwarka 41 px i pola 40 px z promieniem 12 px; wyszukiwarka na Odkryj nie ma ikony filtrów (filtry zaawansowane są pod „Więcej”, z licznikiem aktywnych filtrów). Polecana karta ma ok. 352 px szerokości z wąskim fragmentem następnej karty. Tekst w polach ma rozmiar wzorca, ale na iOS wpisywany tekst zostaje 16 px, żeby Safari nie powiększało strony (termin jest od 2026-12-03 własną listą, zob. wyżej).
- **Krawędzie i cienie:** obrysy pól, kafelków, chipów, paneli, arkusza mapy, przycisku lokalizacji i dolnego menu są gradientowe (jaśniejsza góra, ciemniejszy dół). Obrys kart wydarzeń to półprzezroczysta jasna linia rysowana na zdjęciu, więc przyjmuje jego kolor (np. fioletowy na zdjęciu koncertu, szaroniebieski nad ciemnym podpisem). Elementy rzucają miękkie cienie, dolne menu i arkusz mapy — ku górze.
- **Kolory:** jedna paleta chipów kategorii dla kart i podglądu na mapie (np. Targi — śliwkowy, Koncerty — fiolet), ciemniejsze szkło kafelków i pól, tło poza Polską w ciemnym turkusie jak na wzorcu.
- **Mapa:** start zawsze od całej Polski w kadrze (na telefonie nad dolnym menu lub nad kartą wydarzenia, z ponownym dopasowaniem po otwarciu karty). Naprawiono błąd, przez który `setPadding()` przerywał animację dopasowania i mapa zostawała na zbyt dużym przybliżeniu. Nazwy miejscowości pojawiają się dopiero po przybliżeniu (polskie etykiety bez zmian). Pinezki mają okrągłą główkę z krótkim ogonkiem, połysk i poświatę; liczniki klastrów są mniejsze. Podgląd na desktopie używa okrągłych znaczników pojedynczych wydarzeń; klastry pokazują liczniki tak jak na pełnej mapie. Licznik „N wydarzeń” na telefonie jest tylko dla czytników ekranu. Karta podglądu: uchwyt, cena i „Zobacz szczegóły” w jednym rzędzie, miejsce z wielokropkiem, atrybucja nad kartą.
- **Świadome różnice wobec wizualizacji:** krój pisma pozostaje Inter (dopasowano rozmiary, grubości i odstępy); etykieta „Zdjęcie ilustracyjne” zostaje (wymóg [polityki mediów](event-media-policy.md)), ale jest mniejsza; zasięg jest suwakiem w rozwinięciu pola miejsca, a cena i pełna lista kategorii są pod „Więcej” na końcu przewijanego rzędu; atrybucja mapy zostaje (licencja OSM/OpenFreeMap); treść kart, zdjęcia i kolory pinezek pochodzą z bazy.

## Ujednolicenie UI według wizualizacji — 2026-11-25

- Wspólne menu, Inter, granatowe szkło, obrysy, pomarańczowe akcenty i dolna nawigacja obejmują również podstrony logowania, konta, szczegółów, regulaminu, sezonowe oraz panele administratora i organizatora.
- Fotografie i gradienty zajmują całą powierzchnię polecanej karty. Desktop pokazuje trzy karty polecane i cztery zwarte karty w sekcji weekendowej. Mobilne karty mają większy tytuł, czytelny pill ceny i szklany przycisk zapisu.
- Mobilny dzwonek otwiera plan z działającymi odnośnikami do zapisanych wydarzeń i konta. Nie pokazuje fikcyjnych powiadomień ani liczników; pomarańczowa kropka z wizualizacji oznacza tylko nieotwarty jeszcze plan i znika po pierwszym otwarciu (`localStorage` `eventmap.planSeen`).
- Mapa ma silniejszą turkusową poświatę granic, ikony pinezek z połyskiem i dopracowany podgląd od dołu. Uchwyt panelu zamyka podgląd. Rzeczywista kartografia, klastrowanie, filtry i istniejące dane pozostają wspólne dla widoków.
- Szczegóły wzorca i ograniczenie bieżącej kontroli przeglądarkowej opisano w [specyfikacji UI](ui-reference-2026-11-25.md).

## Odkryj, Lista i Mapa — lokalna aktualizacja 2026-11-24

- Publiczny interfejs używa lokalnie dostarczanego kroju Inter. Na stronie głównej zdjęcie koncertu przechodzi w granatowe tło, a polecane i pozostałe sekcje pokazują zdjęcia, kolor kategorii, datę, miejsce, cenę i zapis wydarzenia.
- Wyszukiwanie po nazwie, miejscu i dacie aktualizuje wyniki i mapę bez przeładowania. Przewijany rząd zawiera „Wszystkie” i wszystkie kategorie według popularności, a „Więcej” otwiera kategorie i cenę; zasięg to suwak w rozwinięciu pola miejsca, własny zakres dat to pola Od/Do pod wyszukiwarką. Na mapie telefonu przycisk filtrów otwiera pełny arkusz od dołu.
- Polecane wydarzenia uwzględniają aktywne płatne wyróżnienie i aktualne filtry. Odkryj pokazuje także weekend, najbliższe wydarzenia w kolejności dat oraz niepuste sekcje z wczytanych wyników, np. wydarzenia w okolicy, bezpłatne, rodzinne i sezonowe. Zakończone wydarzenia są pomijane.
- Mapa MapLibre używa rzeczywistej kartografii, polskich etykiet, turkusowych granic Polski i województw oraz kolorowych pinezek i klastrów. Na komputerze pozostaje widoczna przy przewijaniu i może zostać otwarta na pełnym ekranie. Na telefonie kliknięcie pinezki otwiera podgląd od dołu. Miasto i geolokalizacja są dostępne z filtrów mapy.
- Dolny pasek telefonu prowadzi do Odkryj, Listy, Mapy i Profilu. Odkryj i Lista pamiętają własne pozycje przewijania. Widoki korzystają ze wspólnych filtrów w adresie. Powrót z Profilu przez dolne menu odtwarza ostatnie filtry i pozycję w danej karcie przeglądarki.
- Oryginalne grafiki są wyświetlane z zachowaniem czytelności plakatu. Wydarzenia bez zdjęcia mogą korzystać z fotografii ilustracyjnej oznaczonej na okładce. Promowane wydarzenie ma etykietę „Promowane”.

## Płatne polecanie wydarzeń — 2026-11-23

- Nowa publiczna strona `/promowanie-wydarzen` (w `sitemap-main.xml`): cena 39 zł brutto za wydarzenie, sprzedawca zwolniony z VAT, wyróżnienie do dnia zakończenia wydarzenia (maks. 30 dni), korzyści, kroki zamówienia i dane sprzedawcy. Linki: stopka („Promuj wydarzenie – 39 zł”), `/dla-organizatorow`, notka pod karuzelą „Polecane wydarzenia”.
- Karuzela „Polecane wydarzenia” oznacza rekordy `is_featured` etykietą „Promowane” i informuje w opisie, że płatne wyróżnienia są pokazywane najpierw.
- Panel organizatora: na dashboardzie ramka z ofertą; w „Moje wydarzenia” notka i kolumna „Polecenie” (`Polecane` / `Zamów polecenie` / `Niedostępne`). „Zamów polecenie” otwiera gotowy e-mail na `kontakt@mapaimprez.pl` z danymi wydarzenia i polami na dane do rachunku.
- Panel użytkownika `/account`: ramka z ofertą i przyciskiem „Zostań organizatorem”.
- Koniec polecenia jest w `events.featured_until`: admin ma pole „Promowane do”, lista admina pokazuje datę lub „wygasło”, organizator widzi „Polecane do DD.MM”. Po terminie polecenie znika samo.
- Regulamin: punkt 10 „Płatne polecanie wydarzeń” (`#platne-polecanie`), dane sprzedawcy w punkcie 1, dane rozliczeniowe w polityce prywatności. Szczegóły procesu: `docs/paid-promotion.md`.

## Poprawki panelu po audycie — 2026-11-01

Usuwanie wydarzenia w panelu admina wymaga potwierdzenia. Nowe wydarzenie admina startuje jako szkic, a organizatora trzeba wybrać. Formularz odrzuca daty późniejsze niż 3 lata od dziś. Statusy są opisane po polsku, a „Opublikuj” nie pojawia się przy opublikowanych. `/admin/cities` listuje rekordy `cities`; `city_pages` przechowuje opcjonalne treści SEO, a identyfikator w adresie edycji to id miasta.

Autouzupełnianie miejscowości pokazuje tylko miejscowości, bez duplikatów pisowni. Mapa ma polskie nazwy wszystkich województw. Navbar nie pokazuje „Zaloguj” przed odczytaniem sesji. Szczegóły: [audyt](site-audit-2026-11-01.md).

## Jedenasty pakiet — spójny wybór lokalizacji, 2026-10-08

W edytorze wydarzenia nowszy wybór miasta, adresu, znanego miejsca lub punktu mapy unieważnia wcześniejsze odpowiedzi geokodowania i oczekujące podpowiedzi. Opóźniony odczyt nie zmienia najnowszego wyboru ani ręcznie poprawionych danych administracyjnych.

Nowy punkt na mapie od razu usuwa identyfikator poprzedniego znanego miejsca i jego adres, miasto oraz dane administracyjne; nazwa miejsca pozostaje. Formularz pokazuje odczytywanie adresu lub informację o niepowodzeniu. Po nieudanym odczycie trzeba ponownie wyszukać miasto/adres albo wybrać znane miejsce. Nie zapisuje się nowych współrzędnych ze starym adresem. [Weryfikacja i ograniczenia](repair-package-11-2026-10-08.md).

## Dziesiąty pakiet — historia wyszukiwania i błędy panelu, 2026-10-08

Wstecz/Dalej przywraca filtry, miasto i termin razem z adresem strony oraz widokiem listy/mapy. Powrót z osadzonego szczegółu zachowuje wyszukiwanie; spóźniona odpowiedź poprzedniego szczegółu nie zastępuje nowego wyboru. Zapisane wydarzenia są pobierane stronami, także gdy limit odpowiedzi bazy jest niższy niż żądana strona.

Formularze profilu i ustawień organizatora pokazują błędy przy polach, stan zapisywania i potwierdzenie rzeczywistego zapisu. Wpisane dane pozostają po błędzie. Ukrycie i anulowanie sprawdzają identyfikator zmienionego własnego wydarzenia; brak wiersza lub odmowa nie daje komunikatu sukcesu. Filtry dat obejmują całe dni Europe/Warsaw, także podczas zmiany czasu.

Przy awarii wylogowania osobny ekran wyjaśnia, że sesja może pozostać aktywna, i pozwala ponowić próbę. Profil organizatora i zakładanie organizacji nadal zależą od uprawnień bazy; ten pakiet nie naprawia RLS ani atomowości tworzenia.

Weryfikacja i stan wysłania: [raport pakietu](repair-package-10-2026-10-08.md).

## Zgoda na pomiar i wiarygodne statystyki — opublikowany dziewiąty pakiet, 2026-10-06

„Odrzuć analitykę” zatrzymuje statystyki interakcji wydarzeń i Google Analytics. Pomiar zaczyna się po akceptacji; cofnięcie zgody usuwa identyfikator analityczny bieżącej karty i blokuje kolejne interakcje. Nowe statystyki nie dodają identyfikatora konta. Banner i opis cookies podają zakres; zapisywanie wydarzeń działa niezależnie od zgody.

Organizator widzi oddzielnie historyczne kliknięcia serca i bieżące zapisania. Dashboard pokazuje rzeczywiste udostępnienia/kontakt w miesiącu Europe/Warsaw. Brakujące lub niepełne statystyki pokazują „—” i alert zamiast zera; poprawne dane drugiego zbioru pozostają dostępne. Liczniki nie są opisane jako unikalne osoby.

Listy admina/moderacji mają pełny licznik i nawigację po 50 rekordów z zachowaniem filtrów, także poza pierwszym 1000. Zmiana filtrów wraca na początek. Awaria i pusta lista są odrębne; ponowienie nie gubi filtrów. Tabele przewijają się we własnym obszarze dostępnym klawiaturą, z kontrastowymi nagłówkami.

418 testów, lint, TypeScript i build przeszły. Statyczny rzeczywisty UI z syntetycznymi danymi sprawdzono przy 360/390/768/1440 px, w obu motywach, bez poziomego overflow strony. Kod pakietów 8/9 opublikowano na mapaimprez.pl; zdalny build, 23 kontrole HTTP i produkcyjny banner/mobile przeszły. [Raport publikacji](production-release-packages-8-9-2026-10-06.md). Odbiór nie zastępuje prawdziwych sesji/Google/RLS; [pomiar/ograniczenia](event-analytics.md), [lokalne CI](ci.md).


## Częściowy zapis i świeżość wydarzeń — opublikowany ósmy pakiet, 2026-10-06

Formularz admina/organizatora zachowuje dane i plik po niepotwierdzonym lub częściowym zapisie. Pokazuje, czy samo wydarzenie się zapisało, oraz linki do edytora i listy w nowych kartach. Pola pozostają dostępne do skopiowania, ale potwierdzonego częściowego zapisu nie można ponownie wysłać tym formularzem. Przy nieznanym wyniku ponowienie jest dostępne dopiero po świadomym sprawdzeniu braku zapisu. Awaria źródła nie pomija decyzji moderacyjnej; kopiowanie i szybka zmiana statusu mają własne czytelne ostrzeżenia. Edytor i zapis wybierają to samo pierwsze źródło.

Publiczne strony, API, aliasy i sitemapy pozostają dynamiczne. Po włączeniu cache mapy nowe żądania punktów korzystają ze wspólnego pakietu po stronie serwera. Zapis w panelu lub webhook Supabase odświeża pakiet przy kolejnym odczycie, a zapasowy limit świeżości to 5 minut. Już wczytany widok aktualizuje się przy kolejnym pobraniu punktów. [Konfiguracja cache mapy](deployment.md#cache-punktów-mapy).

328 testów, TypeScript i build przeszły. Statyczny formularz z syntetycznymi danymi potwierdził oba stany/motywy przy 360/390/768/1440 px bez overflow; nie zastępuje realnego odbioru sesji. Nowy pakiet pozostaje lokalny. Pełne transakcje/idempotencja A04 i staging nadal są otwarte; [projekt rozwiązania bazy](event-write-transaction-proposal.md) nie został wykonany.

Stan produkcji: dotychczasowe zmiany opublikowano 6 października 2026 na [mapaimprez.pl](https://mapaimprez.pl). Build, publiczne API, guardy anonimowej sesji i widoki desktop/mobile przeszły kontrolę po publikacji. Pełny odbiór kont i prawdziwej poczty pozostaje otwarty; [raport wdrożenia](production-release-2026-10-06.md) rozdziela potwierdzone wyniki od ograniczeń.

## Ujednolicony panel filtrów — lokalna aktualizacja 2026-10-06

- Desktop pokazuje jeden zwarty panel: lokalizacja, promień, termin i cena w górnym rzędzie, kolorowe przyciski kategorii pod nimi oraz pasek aktywnych filtrów z akcjami „Wyczyść wszystko” i „Znajdź” na dole. Na średnich ekranach górne pola tworzą dwa rzędy.
- Termin ma przyciski „Wszystkie”, „Dziś”, „Jutro”, „Weekend”, „Ten tydzień” oraz kalendarz z nazwą „Własny termin”; kalendarz rozwija dotychczasowe pola Od/Do. Cena używa jednoznacznych trybów „Za darmo”, „Do kwoty” i „Bez limitu”. Suwaki i pola liczbowe pozostają w tym samym miejscu, a nieaktywne są wyłączone.
- Wybór miasta zachowuje osobne tryby „W mieście” i „W okolicy”. Zmiana promienia przechodzi do wyszukiwania okolicy, a „Cała Polska” wyłącza ograniczenie lokalizacji. Brak centrum nadal blokuje promień. Zachowano autocomplete, walidację dat i liczb oraz model zapytań i URL.
- Na telefonie widoczne są lokalizacja, termin i pasek aktywnych filtrów. Przycisk „Filtry” rozwija promień, cenę i kategorie, pokazuje liczbę aktywnych dodatkowych filtrów i zgłasza `aria-expanded`. Zwinięte kontrolki są ukryte również przed fokusem klawiatury. Kategorie mają 36 px na desktopie i 44 px na telefonie; wybory zgłaszają `aria-pressed` i zachowują kolorowe ikony oraz widoczny fokus.

Przeglądarka potwierdziła wybór Wrocławia klawiaturą, przejście do promienia 73 km, limit 100 zł, zakres 6–20 października 2026, kategorię, darmowe wydarzenia i wyczyszczenie filtrów. Układ przy 360/390/768/1100/1280/1440 px nie poszerza strony ani nie wypycha kontrolek poza ekran. Kontrola typów, lint komponentu, 69 testów publicznego wyszukiwania i końcowy build przeszły (0 błędów, 15 dotychczasowych ostrzeżeń poza panelem). Ta korekta panelu jest na razie lokalna; wcześniejsze wdrożenie produkcyjne opisano w raporcie powyżej.

## Odzyskiwanie hasła i obsługa konta — 2026-10-06

- Link „Nie pamiętasz hasła?” na `/login` prowadzi do `/forgot-password`, zachowując lokalny cel powrotu `next`. Formularz prosi o wiadomość odzyskiwania przez Supabase Auth; komunikat nie ujawnia, czy adres należy do istniejącego konta.
- `/auth/recovery` sprawdza link odzyskiwania przez kod PKCE z typem `recovery` albo `token_hash` z `type=recovery`, następnie kieruje do `/auth/reset-password`. Formularz nowego hasła i jego akcja wymagają zweryfikowanego użytkownika oraz ważnego, krótkotrwałego cookie HttpOnly przypisanego do tego konta. Nieprawidłowy lub wygasły link pozwala poprosić o nowy.
- Nowe hasło jest zapisywane przez `auth.updateUser`; po sukcesie marker jest usuwany, aplikacja zamyka lokalną sesję odzyskiwania i przechodzi do `/login?reset=success` z zachowanym `next`.
- Usuwanie zapisów w `/account` i `/organizer/saved` pokazuje stan oczekiwania oraz błąd przy nieudanej operacji. Karta pozostaje przy błędzie; wygasła sesja prowadzi do logowania z powrotem do listy. Potwierdzone usunięcie aktualizuje pozostałe kontrolki zapisu przez zdarzenie przeglądarki.
- Awaria odczytu Auth lub profilu w API navbara jest logowana po stronie serwera i pokazuje menu osoby niezalogowanej. Publiczny layout pozostaje dostępny.
- Publiczne oznaczenie „Zweryfikowany organizator” pochodzi wyłącznie z `organizers.is_verified`; tooltip wyjaśnia, że dotyczy profilu organizatora. Panele pokazują ten sam stan, a szczegóły nie utożsamiają go z `events.is_verified`.

Implementacja jest opublikowana na produkcji. Dodano produkcyjny origin w Vercel i callback recovery w allowliście Supabase. Nie wykonano próby prawdziwej wiadomości odzyskiwania, dostarczenia przez SMTP ani sesji staging; szablonu wiadomości i SMTP nie zmieniano. Konfigurację opisuje [deployment](deployment.md), a przepływ [Auth](auth.md). Odbiór pełnych sesji pozostaje otwarty.

Lokalny odbiór recovery potwierdził oba motywy i szerokości 360/390/768/1440 px bez poziomego overflow, zachowanie powrotu do konta i blokadę resetu bez kontekstu. Tekst pomocniczy używa kontrastu motywu, a podkreślone linki pomocy mają obszar o wysokości 44 px. Siódmy pakiet przeszedł 274 testy oraz build z kontrolą typów/lint; szczegóły i ograniczenia w [postępie](mvp-progress-2026-10-05.md).

## Formularz wydarzenia i ponowne zgłoszenie — 2026-10-06

- Formularze admina i organizatora walidują całą treść przed uploadem zdjęcia oraz zapisem lokalizacji lub wydarzenia: wymagane pola, limity tekstu, daty w `Europe/Warsaw` i ich kolejność, ceny i walutę, współrzędne, adresy HTTP/HTTPS oraz typ i rozmiar pliku. Błędy pojawiają się przy właściwych polach; podczas zapisu kontrolki pokazują pending i są blokowane.
- Odrzucona walidacja lub awaria przygotowania danych zachowuje wpisane wartości, wybrany plik i stan wyboru lokalizacji, aby użytkownik mógł poprawić formularz albo ponowić próbę.
- Edycja zachowuje dotychczasową `visibility`, `submitted_by_organizer_id` i datę pierwszej publikacji `published_at`. Utworzenie korzysta z osobnych reguł początkowych; zwykły zapis formularza nie zmienia niejawnie właściciela ani prywatności. Pierwsza data publikacji pozostaje także przy zmianach statusu.
- Organizator nadal tworzy `pending_review`, a edycja opublikowanego wydarzenia wraca do tego statusu. Podmienione pola organizatora, statusu i właściciela nie pozwalają zmienić decyzji serwera.
- Odrzucone, nieanulowane wydarzenie można jawnie wysłać ponownie do akceptacji. Akcja „Wyślij ponownie do sprawdzenia” zmienia `rejected` na `pending_review`; zwykłe „Zapisz” pozostawia `rejected`. Inny status lub anulowanie blokuje ponowne zgłoszenie.

Pełny zapis wydarzenia, źródła i działań moderacji nadal nie jest jedną transakcją. Awaria źródła lub moderacji po zapisaniu `events` może pozostawić częściowy wynik; scenariusz A04 pozostaje otwarty. Obsługa walidacji i przygotowania formularza nie zamyka tego problemu ani odbioru RLS na staging.

## Panel wyszukiwania i talie miejsc — aktualizacja 2026-10-06

- Aktualny układ panelu opisuje sekcja „Ujednolicony panel filtrów” powyżej. Zastępuje wcześniejsze rozwijanie ceny i kategorii na desktopie.
- Wydarzenia z tym samym `locations.id` tworzą talię zamiast sekcji małych kart. Front talii zajmuje tę samą szerokość listy co pojedyncze wydarzenie; miejsce dla tylnych kart znajduje się w bocznych marginesach stage, zamiast zwężać aktywną kartę. `EventCardContent` współdzieli zdjęcie, kategorię, datę, tytuł, opis, miejsce, odległość i cenę między zwykłą kartą a dekoracyjnymi podglądami. Tylne karty pokazują pełny układ wydarzenia, bez wypełniania całej powierzchni zdjęciem.
- Stałe warstwy przypisane do ID wydarzeń płynnie zamieniają pozycje; wybrana karta przechodzi na wierzch. Tylne karty są równoległe do frontu, bez obrotu i pionowego przesunięcia. Przy co najmniej trzech wydarzeniach przygaszone podglądy wystają z obu stron; dwie karty mają jeden rzeczywisty podgląd. Większe grupy pokazują do trzech warstw z każdej strony, zachowując wszystkie rekordy w nawigacji.
- Obok nazwy miejsca widać strzałki „Poprzednie wydarzenie” i „Następne wydarzenie” oraz pozycję w talii. Na telefonie pod nazwą miejsca jest wskazówka „Przesuń kartę w bok”. Poziomy ruch na karcie, również na zdjęciu i tekście, przewija talię, a pionowy przewija listę. Zmianę karty ogłasza czytnik ekranu. Działają też odsłonięte krawędzie oraz strzałki klawiatury po ustawieniu fokusu na talii.
- Na telefonie tylne karty mogą sięgać w boczne marginesy i są przycinane przy ekranie. Boczne obszary wyboru mieszczą się w widocznych 16-pikselowych marginesach. Podglądy są dekoracyjne, a akcje wydarzenia i zapis należą do karty na wierzchu. Talia zachowuje wybrany rekord podczas doładowania listy i respektuje ograniczony ruch.
- Licznik talii dotyczy wydarzeń wczytanych do tej listy. Różne ID lub brak lokalizacji nadal nie są łączone po nazwie. Polecane i podobne wydarzenia zachowują swoje karuzele. Gest talii jest oddzielony od przełączania listy/mapy, a aktywna karta zachowuje zapis, szczegóły oraz pokazywanie na mapie.
- Kontrolki używają wspólnej palety i mają widoczny fokus. Aktualny panel zachowuje pole miejscowości o wysokości 44 px oraz mobilne kontrolki o wysokości co najmniej 44 px; desktopowe segmenty i kategorie pozostają kompaktowe. Style panelu i talii są w `app/search-panel.css` i `app/event-venue-deck.css`; wartości filtrów, publiczne zapytania i URL pozostają w dotychczasowym modelu.

Ujednolicenie kart przeszło **165/165 testów w 16 plikach** oraz końcowy build z typami/lint (0 błędów, 15 ostrzeżeń). Odbiór dev obu motywów przy 1440 px potwierdził identyczne 922 × 178 px frontu talii i pojedynczej karty. Przy szerokościach 360/390/768/1100/1440 px front i pojedyncza karta miały odpowiednio 313/343/689/1021/922 px oraz jednakowe obrazy, bez poziomego overflow strony. Oba mobilne obszary wyboru działały bez poziomego przewijania; szczegóły karty 2 „Koniec Świata” fokusowały tytuł, a Escape przywrócił tę samą kartę, link i URL. Desktop potwierdził wybór boczny i strzałki. Po odświeżeniu produkcyjnego podglądu ponownie potwierdzono równe rozmiary przy 1440/390 px, pełną treść tylnych kart, brak dolnych kontrolek i overflow oraz mobilny wybór Ethno 3 i powrót klawiaturą do „Koniec Świata” 2 bez poziomego przewijania. Przywrócono ciemny motyw. Fizycznego gestu palcem nie testowano. Frontend nie został opublikowany na hostingu. Szczegóły: [postęp MVP](mvp-progress-2026-10-05.md).

## Wyszukiwanie i dostępność — szósty pakiet, 2026-10-05

- Znane miasto ma jawne tryby „W mieście” i „W okolicy”. Bez `radius` wyniki obejmują lokalizacje powiązane z miastem; z `citySlug` oraz `radius` obejmują rzeczywisty promień od centrum miasta, również w innych miejscowościach. Wskazany punkt/GPS używa promienia. Lista, mapa i liczniki kategorii interpretują te same filtry URL.
- Sortowanie według daty albo odległości odbywa się na serwerze przed paginacją, dla pełnej pobranej puli kandydatów. Pierwsza paczka ma 20 kart, a „Pokaż więcej” może doładować wszystkie dopasowania (limit widoku 10 000 kart, równy limitowi zapytania); licznik pokazuje pełną liczbę dopasowań. Pula ma limit 50 000 kandydatów, mapa 10 000 punktów z poprawnymi współrzędnymi. Przekroczenie limitu zgłasza błąd, zamiast przedstawiać przycięty zestaw jako kompletny.
- Brak współrzędnych miasta lub wydarzenia pozostaje `null`. Miasto bez centrum nadal działa w trybie miejskim; kontrolki okolicy i sortowania odległości są wtedy wyłączone. Wydarzenie bez współrzędnych może być na liście miejskiej, ale nie tworzy punktu mapy i nie przechodzi filtra promienia.
- Kategorie mają osobny stan ładowania, błędu i przycisk ponowienia. Spóźnione odpowiedzi nie nadpisują nowych filtrów. Licznik listy rozróżnia wszystkie wyniki, wyświetlone karty i liczbę punktów na mapie.
- Pierwsze wyniki SSR respektują datę, cenę, promień i sortowanie z URL. Przekierowania kanoniczne zachowują dozwolone filtry; wyjątek nawigacji Next.js nie jest przechwytywany jako awaria geokodowania.
- Dolne menu na telefonie wyświetla równe przyciski „Lista” i „Mapa” z ikonami nad etykietami. Po otwarciu wydarzenia pojawia się trzeci przycisk „Wydarzenie”. Podświetlenie wskazuje bieżący widok, a odstęp od dolnej krawędzi uwzględnia bezpieczny obszar ekranu.
- W mobilnym workspace nieaktywne panele mają `inert` i `aria-hidden`. Otwarcie wydarzenia przenosi fokus na jego tytuł i zmienia tytuł karty przeglądarki. Zamknięcie/Escape przywraca źródłowy widok listy albo mapy, URL filtrów i dostępny wcześniej fokus; Escape z mapy wraca do listy. Zmiana na szerokość desktopową przywraca listę.
- Link do miejsca używa istniejącego adresu Google Maps, rzeczywistych współrzędnych lub tekstowego adresu i miasta. Bez punktu szczegóły pokazują „Wyszukaj miejsce w Google Maps”, jeśli istnieje sensowny adres; pomijają placeholdery i nie rysują fikcyjnej mapy.
- Edycja profilu organizatora wymaga potwierdzonego zmienionego wiersza przed przekierowaniem. RLS zwracające zero rekordów nie powoduje pozornego sukcesu; brakujące uprawnienia bazy pozostają osobnym zadaniem.

Lokalne API potwierdziło Wrocław: 15 wyników w mieście, 14 w promieniu 5 km i 18 w promieniu 100 km (Bielawa, Nysa, Opole, Wrocław). Przeglądarka potwierdziła 15 wyników dla Wrocławia i 50 km ze sortowaniem odległości oraz zachowanie filtrów po odświeżeniu. Po kontrolowanej lokalnej awarii przy zmianie na 73 km lista i kategorie pokazały błędy; ponowienie na końcowym produkcyjnym podglądzie przywróciło 16 kart i count 16. API listy, punktów i kategorii dały zgodne 16/16/16, z zachowanymi filtrami published/public/nieanulowane. Odświeżenie zachowało 73 km/nearest.

Odbiór klawiatury potwierdził fokus na tytule i zmianę tytułu dokumentu, historię wstecz/dalej szczegółów, powrót Escape do listy po otwarciu karty oraz do mapy po otwarciu jej podglądu, z odtworzeniem fokusu wywołującego przycisku. Escape z mapy wraca do listy. Oba motywy i szerokości 360/390/768/1100/1440 px nie mają poziomego overflow. Końcowe **149/149 testów w 14 plikach** oraz build z kontrolą typów i lint przeszły (0 błędów, 15 ostrzeżeń). Podgląd produkcyjny działa lokalnie; frontend nie został opublikowany na hostingu. Użytkownik potwierdził brak staging; [postęp MVP](mvp-progress-2026-10-05.md) i [checklista Auth/RLS](mvp-release-checklist-2026-10-05.md) opisują dalszy odbiór.

## Spójność publicznego UI — 2026-10-05

- Strona główna i publiczne widoki korzystające z `HomePage` mają wspólne powierzchnie kart, filtry, typografię i odstępy. Style discovery są zebrane w `app/discovery.css`, importowanym po `app/globals.css`.
- Panel wyszukiwania używa układu opisanego w sekcji „Ujednolicony panel filtrów” powyżej: cztery sekcje na desktopie i rozwijane dodatkowe filtry na telefonie.
- Hero zachowuje pięć kompaktowych kafelków. Margines publicznego widoku na telefonie wynosi 16 px z każdej strony, a Polecane pozostają nad filtrami.
- Zwykłe karty, karuzele Polecanych i karuzele miejsc używają wspólnych formatów daty, ceny, lokalizacji i odległości z `lib/event-presentation.ts`. Szczegóły również korzystają z tego formatu ceny i respektują oznaczenie całodniowe. Lokalizacja nie powtarza nazwy miasta, a odległość używa polskiego separatora dziesiętnego.
- Strzałki oraz podpowiedź przewijania karuzeli pojawiają się tylko wtedy, gdy karty nie mieszczą się w jej szerokości. Na telefonie pozostaje widoczny fragment następnej karty.
- Sidebar składa się z osobnych kart mapy, nadchodzących wydarzeń i popularnych kategorii. Nie zawiera sekcji powiadomień.
- Mobilne szczegóły nie rozszerzają swojej wewnętrznej siatki ponad ekran przez rozmiar obrazu lub długą treść. Tytuły, opisy i adresy mogą się zawijać.
- Kanoniczny link wydarzenia działa również dla importowanych slugów z wielkimi literami. Odczyt preferuje dokładne dopasowanie, a później sprawdza literalny slug bez rozróżniania wielkości liter; wieloznaczne dopasowania są odrzucane.

Pakiet przeszedł lokalny build i odbiór w przeglądarce. Szczegóły zakresu weryfikacji i pozostałych prób: [postęp MVP](mvp-progress-2026-10-05.md).

## Zapisane wydarzenia — wdrożone RPC, 2026-10-05

Własna lista zapisów i przyciski zapisu korzystają z nowych funkcji SQL wdrożonych po zgodzie właściciela. Zapis/usunięcie są idempotentne; funkcja odrzuca zapis wydarzenia niepublicznego lub anulowanego. Usunięcie jest możliwe po wycofaniu wydarzenia. Awaria odczytu zapisów pokazuje komunikat i ponowienie zamiast pozorować wylogowanie; błędy zapisu są widoczne również na kartach. Lista konta nadal wyświetla wyłącznie wydarzenia zwrócone przez publiczne zapytanie.

## Filtry i stany wyszukiwania — 2026-10-05, trzeci pakiet

- Mobilny panel pokazuje od razu miejsce i termin; aktualny przycisk „Filtry” rozwija dodatkowe opcje na telefonie. Desktop pokazuje wszystkie pola, a aktywne filtry pozostają widoczne po mobilnym zwinięciu.
- Kategorie są stale widoczne na desktopie i w rozwijanej sekcji na telefonie; wybory zgłaszają `aria-pressed` i mają widoczny fokus klawiatury. Przyciski mają 36/44 px wysokości, indywidualne kolory ikon kategorii i tło dopasowane do motywu.
- Lista ma szkielet podczas pobierania i zwięzły licznik. Pusty stan proponuje wyczyszczenie daty/kategorii/ceny lub przejście do całej Polski. Błąd pobierania ma osobny komunikat z ponowieniem; nie jest przedstawiany jako brak oferty.
- Po zmianie filtrów lista, markery i liczniki kategorii usuwają stare rekordy na czas pobierania. Każdy odczyt ma własne ładowanie, błąd i ponowienie; mapa pokazuje te stany na telefonie i desktopie.
- Autocomplete głównego panelu anuluje poprzednie zapytanie Photon, zachowuje lokalne podpowiedzi przy błędzie i nie odpytuje Nominatim. Brak dopasowania nie pokazuje niepowiązanych popularnych miast. Combobox ma nazwę, unikalne ID opcji i `aria-activedescendant`; usunięcie filtra miejscowości przełącza zakres na całą Polskę.


## Karuzele i dalsze naprawy MVP — 2026-10-05

- Polecane wydarzenia są nad filtrami wyszukiwania. Kompaktowe karty przewijają się poziomo; telefon pokazuje fragment następnej karty. Działają strzałki, klawiatura, scroll-snap i preferencja ograniczonego ruchu. Nagłówek i skróty kategorii są niższe na telefonie.
- Polecane respektują bieżące filtry. Osobne publiczne zapytanie pobiera do 8 rekordów `is_featured`; mają pierwszeństwo przed najbliższymi wydarzeniami z wyników. Gdy brak wyróżnionych, pasek pokazuje najbliższe pasujące wyniki. To wybór na podstawie wyróżnienia i daty, bez personalizacji ani automatycznego ustawiania flag w bazie.
- Wydarzenia z tym samym `locations.id` w aktualnej paczce wyników tworzą teraz talię miejsca. Kolejność grup wynika z pierwszego wydarzenia, wewnątrz zachowana jest kolejność wyników. Liczba opisuje aktualną listę, nie cały kalendarz miejsca. Różne identyfikatory lub brak lokalizacji nie są łączone po podobnej nazwie. Kolejne paczki mogą uzupełnić grupy.
- Podobne wydarzenia w szczegółach również używają poziomej karuzeli. Przesuwanie karuzeli nie przełącza widoku lista/mapa. Kliknięcia z Ctrl/Cmd zachowują zwykłe zachowanie linków.
- Szczegóły osadzone na telefonie pokazują adres i link Google Maps. Nie rysują mapy fikcyjnej Warszawy przy braku współrzędnych. Przycisk Cookies na mobilnej mapie jest po lewej, poza przyciskiem zamknięcia.
- Lista, markery i liczniki uwzględniają wydarzenia z zakończeniem późniejszym niż dolna granica czasu, również gdy już się rozpoczęły. Bez daty końca nie zgadują długości. Aktywny filtr promienia wyklucza wydarzenia bez współrzędnych. Szósty pakiet uzupełnił model promienia znanego miasta o wyszukiwanie okolicy poza jego granicami.
- Formularze logowania/rejestracji zachowują bezpieczną lokalną ścieżkę `next`, również podczas onboarding Google. Dodawanie wydarzenia wraca do formularza; propozycja konta organizatora odpowiada tej czynności. Rejestracja z sesją przechodzi do celu, bez sesji pokazuje komunikat aktywacji e-mail.
- JSON-LD pomija nieznaną cenę, datę końca, dostępność biletów i nie utożsamia organizatora z wykonawcą. Informacja o minionym terminie bez daty końca nie twierdzi, że znamy czas zakończenia.
- Podpowiedzi miast i adresów korzystają z Photon i lokalnych miast. Awaria nie uruchamia Nominatim autocomplete. Ograniczenie potwierdza [oficjalna polityka](https://operations.osmfoundation.org/policies/nominatim/). Istniejące jawne wyszukiwanie i reverse geocoding wymagają osobnej kontroli limitu ruchu całej aplikacji, cache i możliwości zmiany providera.

## Pakiet MVP — 2026-10-05

Widok Cała Polska pokazuje miasta bez umownych odległości, także w polecanych i bocznej liście. Nagłówki i status lokalizacji wyjaśniają zasięg oferty. Status GPS jest widoczny. Sortowanie odległości wymaga poprawnego centrum lokalizacji; od szóstego pakietu obejmuje pełną pulę dopasowań przed paginacją. Dla dzieci wybiera kategorię Rodzinne. Usunięto nieczynne CTA newslettera, powiadomień i społeczności; dodawanie wydarzenia ma działający link.

Daty klienta i serwera są liczone w Europe/Warsaw. JSON-LD używa bezpiecznej serializacji. Szczegóły i pozostałe zadania: [postęp MVP](mvp-progress-2026-10-05.md).

Panel wyszukiwania zapisuje w URL datę, cenę, aktywny `radius` i `sort=nearest`. Cena obsługuje tryby „Za darmo”, „Bez limitu” i limit maksymalny, np. `?kiedy=weekend&cena=max&cenaMax=80`. Promień ustawia suwak 5–200 km (co 5 km) w rozwinięciu pola miejsca, cena ma gotowe limity 20–200 zł; URL nadal przyjmuje dowolny promień 5–200 km i cenę 0–500 zł (cena spoza listy pojawia się jako dodatkowa opcja). Tryb miejski usuwa `radius`. Zmiany filtrów aktualizują adres przez `history.replaceState()` i pobierają pierwszą paczkę z `/api/events/search`. Limit 10 000 kart obowiązuje po przefiltrowaniu i uporządkowaniu całej puli kandydatów.

## Publiczne przeglądanie wydarzeń

Strona główna `/`:

- pobiera wydarzenia z Supabase przez `getHomeData()`;
- używa publicznej nazwy i domeny `MapaImprez.pl` w logo, metadanych i publicznych URL-ach;
- pokazuje hero, Polecane i panel wyszukiwania, a następnie elastyczną kolumnę wydarzeń z prawym sidebarem szerokości 310 px; do 1100 px główny układ przechodzi w jedną kolumnę;
- pokazuje wyróżnione wydarzenia w poziomej karuzeli nad panelem wyszukiwania;
- w sidebarze pokazuje osobne karty z mapą MapLibre, nadchodzącymi wydarzeniami i popularnymi kategoriami;
- wydarzenia w sekcji `Nadchodzące wydarzenia` linkują do swoich stron szczegółowych, a odnośnik `Zobacz kalendarz wydarzeń` przewija bieżącą stronę do pełnej listy;
- ikony serca w sekcji `Nadchodzące wydarzenia` używają tej samej logiki `saved_events`, co przyciski zapisu na głównych kartach wydarzeń;
- pobieranie pinezek zaczyna się po zbliżeniu do mapy w panelu bocznym lub po otwarciu mapy. MapLibre i kafelki panelu bocznego ładują się po krótkim odczekaniu. Przycisk pozwala otworzyć mapę wcześniej;
- mapa w sidebarze po załadowaniu jest osadzona w osobnej karcie z nagłówkiem, wewnętrznym marginesem i zaokrągleniem;
- mapa na starcie używa zasięgu `Cała Polska`, obejmuje kadrem całą Polskę i pokazuje wydarzenia bez ograniczenia promieniem;
- mapa grupuje blisko położone wydarzenia wszystkich kategorii w jedno skupisko: okrągły bąbel z liczbą wydarzeń, białym obrysem i poświatą. Średnica i kolor rosną z liczbą wydarzeń (bursztyn < 10, pomarańcz < 50, czerwono-pomarańczowy < 200, czerwień ≥ 200). Kliknięcie przybliża widok do rozbicia skupiska; pojedyncze wydarzenia zachowują pinezkę z ikoną i kolorem kategorii. Wcześniej każda kategoria klastrowała się osobno, przez co w jednym mieście powstawało kilkanaście nakładających się pinezek.
- mapa pobiera osobny lekki zestaw punktów z poprawnymi współrzędnymi dla aktualnych filtrów, niezależnie od paginowanej listy kart. Powyżej 10 000 punktów zgłasza błąd zamiast przycinać zestaw; licznik „na mapie” może być mniejszy od liczby wyników listy.
- przy dużym zbliżeniu pinezki, które nachodziłyby na siebie, rozsuwają się automatycznie. Linie wskazują rzeczywiste położenie wydarzeń, a każda pinezka zachowuje swoją ikonę i kolor. Gdy w grupie jest więcej pinezek, niż mieści się w dostępnym miejscu, można przejść do kolejnych.
- popup pojedynczej pineski pokazuje zdjęcie wydarzenia, klikalny tytuł prowadzący do szczegółów, adres i krótki opis.
- podstrony zakończonych, nadal opublikowanych wydarzeń pozostają dostępne i indeksowalne; zdjęcie jest wyszarzone, a komunikat kieruje do przyszłych podobnych wydarzeń. Nieaktualny link do biletów jest na takim widoku ukryty.
- publiczne szczegóły wydarzeń są renderowane jako statyczne ISR z krótką rewalidacją; prywatny stan przycisku zapisu jest dociągany po stronie klienta, aby nie wymuszać dynamicznego HTML dla botów i niezalogowanych użytkowników.
- opisy wydarzeń zachowują pojedyncze przejścia do nowej linii oraz akapity oddzielone pustym wierszem, bez interpretowania treści jako HTML.
- mapa pokazuje subtelnie kolorowane województwa o zróżnicowanej palecie, granice powiatów widoczne już od niższego poziomu przybliżenia na bazie warstwy `boundary` oraz numery budynków przy dużym przybliżeniu.
- etykiety mapy są preferowane w języku polskim, jeśli styl kafelków udostępnia pole `name:pl`; nazwy dużych, średnich i małych miejscowości pojawiają się wcześniej niż w stylu bazowym i są renderowane pod pinezkami wydarzeń.
- filtruje po presetach daty, niestandardowym zakresie dat, promieniu albo zasięgu `Cała Polska`, kategorii i opcji darmowych wydarzeń;
- pozwala wybrać lokalizację z autouzupełniania albo GPS;
- domyślnie sortuje wydarzenia według daty, z możliwością przełączenia na sortowanie po odległości.
- na widoku mobilnym zachowuje marginesy 16 px od krawędzi, a hero pokazuje pięć kompaktowych kafelków;
- panel wyszukiwania posiada główną akcję „Pokaż wydarzenia”; kliknięcie buduje URL z wybranych filtrów (kategoria, miasto/lokalizacja) i nawiguje do odpowiedniej podstrony (np. `/koncerty/wroclaw` lub `/lokalizacja?lat=...&lng=...&radius=...`);
- panel `SearchPanel` jest dostępny w publicznych widokach `HomePage`; miejsce i termin są widoczne od razu, cena i kategorie rozwijają się pod „Więcej filtrów”; na podstronach data filtruje dynamicznie, a zmiana kategorii lub miasta nawiguje po głównej akcji;
- panel pokazuje aktywne filtry jako chipy z przyciskami usuwania oraz pozwala wyczyścić wszystkie wybory; podsumowanie pozostaje widoczne przy zwiniętych dodatkowych filtrach;
- zdjęcie koncertu przechodzi w granatowe tło strony głównej na komputerze i na telefonie.
- stan ładowania strony głównej używa skeletonu o stabilnej wysokości zbliżonej do finalnego układu, żeby ograniczać przesunięcia layoutu podczas streamingu danych.

- autouzupelnianie lokalizacji najpierw dopasowuje aktywne miasta z tabeli `cities`, a potem scala je z wynikami Photon/OSM, czyli providera search-as-you-type dla miejsc; dzieki temu czesciowe wpisy typu `Srebrna Go`, `Stoszow` albo `Budzow` moga zwracac trafniejsze miejscowosci.
- autouzupelnianie lokalizacji wyswietla doprecyzowane etykiety z wojewodztwem, ale po wyborze zachowuje kanoniczny slug miasta (np. `Wroclaw (woj. dolnoslaskie)` nawiguje jak `wroclaw`).
- zewnetrzne wyniki miejscowosci bez aktywnej strony miasta przechodza do widoku geolokalizacji po wspolrzednych zamiast zgadywac slug dla niejednoznacznych nazw.
- teksty lokalne uzywaja bezpiecznej odmiany dla nazw konczacych sie na `Gora`, np. `Srebrna Gora` jest prezentowana jako `w Srebrnej Gorze`.
- `/regulamin` pokazuje publiczny regulamin serwisu, polityke prywatnosci / RODO oraz polityke cookies; link do strony jest dostepny w navbarze, stopce i glownym sitemap.
- Przy pierwszej wizycie aplikacja pokazuje banner cookies z wyborem `Akceptuje` albo `Odrzuc analityke`; Google Analytics laduje sie dopiero po zgodzie, a wybor mozna zmienic przyciskiem `Cookies`.

## Szczegóły wydarzenia

URL:

```text
/wydarzenie/[slug]
```

Technicznie obsługiwane przez `app/wydarzenie/[slug]/page.tsx`. Stary format `/wydarzenia/[slug]` przekierowuje na nowy adres, jeśli slug odpowiada wydarzeniu.

Szczegóły pokazują (redesigned premium layout):

**Hero section** (grid 2-kolumnowy):
- duży obraz wydarzenia zachowujący oryginalne proporcje (bez przycinania);
- badge kategorii na obrazie;
- tytuł, meta-chipy (miasto, data, dzień tygodnia, godzina);
- krótki opis (`short_description`);
- zielony przycisk CTA „Zobacz bilety / strona wydarzenia" (link z `ticketUrl` / pierwszego `event_sources.source_url`);
- przycisk „Udostępnij" (Web Share API / schowek);
- przycisk „Zapisz" z ikoną serca; dla zalogowanego użytkownika zapis trafia do `saved_events`, a niezalogowany jest kierowany do logowania z powrotem na wydarzenie;
- pasek podsumowania: Cena, Kategoria, Organizator.

**Nawigacja sekcji** — linki kotwicowe: Szczegóły, Organizator, Źródła.

**Pasek informacji** — 4 elementy z ikonami w zielonych kółkach:
- KIEDY (data i godzina, obsługa zakresu dat);
- GDZIE (pełny adres z lokalizacji);
- CENA (sformatowana cena + „Bezpłatne" / „Bilety płatne");
- KATEGORIA.

**Sekcja treści** (grid 2-kolumnowy):
- opis wydarzenia z funkcją „Pokaż więcej / Pokaż mniej" (collapsible z gradientem);
- mapa MapLibre z adresem i linkiem „Otwórz w Google Maps" (generowany z `google_maps_url` lub współrzędnych).

**Sekcja dolna** (grid 2-kolumnowy):
- organizator z awatarem (logo lub inicjał), nazwą, statusem weryfikacji i linkiem do profilu;
- źródła wydarzenia z ikonami, nazwami i URL-ami;
- do 6 podobnych wydarzeń z tej samej kategorii w poziomej karuzeli kart z obrazkami, kategorią, datą, lokalizacją i ceną.

Analityka szczegolow wydarzenia:

- route `POST /api/events/[id]/analytics` zapisuje zdarzenia w `event_analytics`;
- strona szczegolow zapisuje `view`, klikniecie biletow, telefonu, strony WWW, mapy, udostepnienia i zapisu wydarzenia.

## Strony miast

URL:

```text
/{citySlug}
```

Publiczny widok miasta rozwiązuje aktywną miejscowość z `cities`:

- tylko `is_active = true`;
- metadata i kanoniczny adres miejscowości;
- opcjonalne centrum z `latitude` i `longitude`, bez fikcyjnego punktu przy braku danych;
- wydarzenia z tego miasta bez `radius`, albo ze wskazanego promienia od jego centrum z `radius`.

## Kategorie

URL:

```text
/{categorySlug}
```

Strona:

- pobiera kategorię z `categories`;
- pobiera wydarzenia przez `category_id`;
- generuje metadata i JSON-LD `CollectionPage`;
- renderuje `HomePage`, pierwsze filtrowane wyniki SSR i dalszą paginację przez publiczne API.

## Geolokalizacja

URL:

```text
/lokalizacja?lat=50.589&lng=16.812&radius=30
```

Strona:

- czyta współrzędne i promień z query params;
- pobiera pierwszą stronę przez `searchPublicEvents()` na serwerze z filtrami daty, ceny, promienia i sortowania;
- renderuje `HomePage` z `initialLocation` zbudowaną z parametrów;
- meta `robots: noindex, nofollow` — nieskończona liczba kombinacji;
- tytuł: "Wydarzenia w okolicy | MapaImprez".

URL z kategorią:

```text
/koncerty/lokalizacja?lat=50.589&lng=16.812&radius=30
```

- obsługiwane przez `app/[category]/[city]/page.tsx` gdy `city === "lokalizacja"`;
- filtruje wydarzenia po kategorii;
- również `noindex, nofollow`.
- Adresy `/{kategoria}/{miasto}` rozpoznają istniejącą kategorię i aktywne miasto oraz pokazują wynik aktualnych filtrów, również pusty stan. Fallback do geolokalizacji dotyczy miejscowości rozpoznanych przez geokodowanie; zachowuje dozwolone filtry i używa uzyskanych współrzędnych.
- `sitemap-category-cities.xml` nie tworzy już iloczynu wszystkich kategorii i aktywnych miast; korzysta z realnych par kategorii i miast wynikających z publicznych wydarzeń.
- `/robots.txt` wskazuje `sitemap.xml` i blokuje indeksowanie paneli, API oraz stron logowania/rejestracji.
- Typowe skany WordPress (`/wp-admin/*`, `/wp-login.php`, `/xmlrpc.php`) dostają szybkie 404 z `X-Robots-Tag: noindex, nofollow`, zamiast wpadać w publiczne trasy wydarzeń.
- Plik indeksu sitemapy `sitemap.xml` zawiera znacznik `<lastmod>` dla każdego z sub-sitemapów, aby wskazać Google kiedy uległy one zmianie.
- Strona wydarzenia pod nieaktualnym adresem (inna kategoria lub miasto niż obecne) przekierowuje trwale (308) na adres kanoniczny z zachowaniem filtrów. Stare adresy kategorii usuniętych w reorganizacji kategorii (`/kabarety`, `/mecze`, `/dozynki`, później `/rodzinne`, `/charytatywne`) przekierowują trwale (308) na nową kategorię albo stronę tagu, gdy tych kategorii nie będzie już w bazie (`docs/category-taxonomy-plan.md`).
- Adresy URL generowane przez `eventPath()` są zawsze sprowadzane do małych liter (`.toLowerCase()`). Dynamiczna strona szczegółów wydarzenia ma wbudowany redirect (HTTP 307) ze ścieżek z wielkimi literami na ich kanoniczny odpowiednik z małymi literami, co eliminuje problem duplikatów URL-i.
- Strona główna posiada kanoniczny link `/` w głównym layoucie, aby zabezpieczyć ją przed powstawaniem duplikatów z parametrami UTM lub parametrami wyszukiwania.
- Zaimplementowano skrypty strukturyzowanych danych `BreadcrumbList` w formacie JSON-LD dla stron wydarzenia, kategorii oraz miast, aby ułatwić wyszukiwarce prezentację ścieżki w wynikach wyszukiwania.
- Uporządkowane dane wydarzenia (`Event` JSON-LD) zostały uzupełnione pod kątem wymogów Google Search Console: dodano automatyczny fallback dla `endDate` (start + 2h), pole `validFrom` dla oferty `Offer` (na bazie daty aktualizacji lub startu - 30 dni), pole `performer` z nazwą organizatora oraz bezwzględny adres URL dla obiektu `organizer` (fallback na domenę główną).
- Panele `/admin/**`, `/organizer/**`, `/account`, `/auth/onboarding`, `/login` i `/register` maja metadane `noindex, nofollow`.
- Favicon jest publikowany jawnie jako wersjonowany `/icon.svg` z logo MapaImprez; legacy `/favicon.ico` przekierowuje trwale (308) do aktualnej ikony, aby wyszukiwarki odswiezyly stary znak.
- Stare adresy `/wydarzenie/[slug]` i `/wydarzenia/[slug]` przekierowuja istniejace wydarzenia na kanoniczne URL-e szczegolow albo zwracaja HTTP 404 dla brakujacych slugow.
- Sitemapy wydarzen, miast oraz par kategoria-miasto zawieraja `lastmod`, gdy data aktualizacji jest dostepna w bazie.

## Fallback dla nieistniejących miast

Gdy użytkownik wywoła adres URL z miastem, które nie istnieje w bazie danych ani jako znane miasto (np. `/koncerty/budzow-woj-dolnoslaskie` lub `/budzow-woj-dolnoslaskie`):
- Serwer automatycznie próbuje zgeokodować slug (podmieniając myślniki na spacje) za pomocą API Nominatim (OpenStreetMap).
- Jeśli API zwróci współrzędne geograficzne, serwer wykonuje przekierowanie tymczasowe (HTTP 307) na stronę geolokalizacji z odpowiednimi parametrami `lat`/`lng` oraz promieniem 30 km (np. `/koncerty/lokalizacja?lat=50.589&lng=16.812&radius=30` lub `/lokalizacja?lat=50.589&lng=16.812&radius=30`).
- Jeśli geokodowanie nie powiedzie się (np. dla losowego ciągu znaków), serwer zwraca standardowy błąd 404 (NotFound).
- Taki mechanizm chroni przed błędami 404 dla mniejszych miejscowości wpisanych w wyszukiwarkę i jednocześnie zapobiega indeksowaniu niepotrzebnych dynamicznych podstron (ponieważ strona docelowa posiada tag `noindex`).

## Login, rejestracja i sesja

- `/login` obsluguje bledy Supabase Auth w formularzu, bez wywolywania 500 w Server Components.
- `/login` ma logowanie Google OAuth, formularz email/hasło, link do rejestracji i odzyskiwania hasła. Po zmianie hasła pokazuje potwierdzenie `reset=success`.
- `/register` obsluguje rejestracje przez Google OAuth oraz email/haslo, z wyborem roli: Widz (rola `user`) lub Organizator (rola `organizer`), wymaganym checkboxem akceptacji regulaminu oraz osobnym potwierdzeniem zapoznania sie z polityka prywatnosci / RODO i polityka cookies. Dla organizatorów automatycznie tworzy profil organizacyjny (`organizers` i `organizer_users`).
- Callback `/auth/callback` wymienia kod Google na sesje SSR i wykrywa, gdy pierwsze "logowanie" Google w rzeczywistosci utworzylo konto Auth.
- Nowe konto rozpoczęte z `/login` trafia obowiązkowo na `/auth/onboarding`, gdzie użytkownik akceptuje dokumenty i wybiera rolę przed utworzeniem/uzupełnieniem profilu aplikacyjnego.
- Przy rejestracji Google organizator otrzymuje profil organizacji, członkostwo i rolę przez `upgrade_my_organizer_account`. Aktualizacja aplikacji wymaga wcześniejszego wdrożenia tej funkcji w Supabase. [Kolejność wdrożenia](organizer-account-upgrade-proposal.md).
- `signInAction()`, `signInWithGoogleAction()` oraz `signUpAction()` używają Supabase Auth.
- `/account` jest panelem konta Widza: pozwala ustawić `profiles.display_name` oraz wyświetlać i usuwać zapisane wydarzenia; organizatora przekierowuje do `/organizer`.
- Organizator edytuje nazwę użytkownika w `/organizer/settings`, a zapisane wydarzenia przegląda w osobnej zakładce `/organizer/saved` swojego panelu.
- Ikony serca na kartach wydarzeń i przycisk na szczegółach zapisują stan w `saved_events`; lista konta pokazuje tylko wydarzenia nadal opublikowane, publiczne i nieanulowane.
- Wylogowanie idzie przez `POST /auth/sign-out`.
- Navbar posiada nowoczesny wygląd zintegrowany z portalem (efekt glassmorphism/rozmycia tła) i dynamicznym menu profilu dla zalogowanego użytkownika (wygodny dropdown z inicjałem, nazwą, adresem email, rolą, linkiem do panelu zarządzania oraz wylogowaniem).
- Kliknięcie logo na stronie głównej wymusza powrót do czystego `/`, resetując aktywny stan filtrów, query string i kotwice.
- Menu nawigacji jest dostosowane do urządzeń mobilnych (poniżej 1024px) – chowa się automatycznie i wysuwa za pomocą estetycznego przycisku hamburgera zmieniającego się w znak zamknięcia (X), blokując przewijanie strony pod spodem.
- Navbar pokazuje „Moje konto i zapisane” kontom bez roli organizatora; organizator widzi jeden link do panelu organizatora.
- Navbar nie pokazuje statycznego selektora lokalizacji, zeby nie sugerowac aktywnej lokalizacji uzytkownika.

## Panel admina

Układ wspólny dla wszystkich podstron `/admin/**` (od 2026-11-30):

- boczne menu z grupami Przegląd / Wydarzenia / Słowniki / System, licznikiem kolejki „Do zatwierdzenia” i przyciskiem zwijania do paska ikon (wybór zapamiętany w przeglądarce; bez zapisanego wyboru ekrany 781–1535 px startują zwinięte); na telefonie menu jest poziomym, przewijanym paskiem;
- na stronach admina cała karta strony (navbar + treść) jest szersza, do 1680 px;
- listy (`/admin/events`, `/admin/review`, `/admin/organizers`, `/admin/locations`, `/admin/categories`, `/admin/cities`) wypełniają wysokość okna, a przewija się tylko tabela; nagłówek tabeli i pierwsza kolumna są przyklejone, paginacja jest stale widoczna w stopce tabeli;
- filtry są w nagłówkach kolumn: pola tekstowe (zastosowanie po 450 ms lub Enter, Esc czyści), listy wyboru, zakresy dat w okienku z presetami (Dziś, 7/30 dni, Ten miesiąc / Minione); klik w nazwę kolumny sortuje, kolejny klik odwraca kierunek; filtry i sortowanie są w adresie URL, a zmiana filtra wraca na pierwszą stronę;
- aktywne filtry widać jako chipy z usuwaniem pojedynczo lub „Wyczyść wszystko”; skrót `/` przenosi do pierwszego filtra;
- przycisk „Kolumny” ukrywa i pokazuje kolumny (zapamiętane w przeglądarce); domyślnie ukryte są rzadziej używane kolumny, np. „Edytowano”, „Opublikowano”, „Promowanie”;
- statusy wydarzeń mają kolorowe plakietki (szkic, do sprawdzenia, opublikowane, odrzucone, zarchiwizowane).

`/admin`:

- pasek z liczbą wydarzeń czekających na decyzję (link do kolejki);
- kafelki z liczbą wydarzeń w każdym statusie, prowadzące do przefiltrowanej listy;
- ostatnio dodane wydarzenia i szybkie akcje (dodaj wydarzenie / lokalizację / organizatora, kolejka moderacji, Event Engine).

`/admin/events`:

- zakładki statusów z licznikami nad tabelą;
- filtry w nagłówkach: tytuł/szukaj, termin, miasto, kategoria, organizator, status, promowanie, daty dodania i publikacji;
- akcje w wierszu: edytuj (ikona), opublikuj (ikona, gdy nieopublikowane) oraz menu „⋯” z odrzuceniem z powodem, archiwizacją i trwałym usunięciem (z potwierdzeniem).

`/admin/events/new` i `/admin/events/[id]/edit`:

- formularz wydarzenia;
- status dostępny tylko dla admina;
- wybór kategorii, organizatora i lokalizacji;
- interaktywny picker lokalizacji z mini-mapa MapLibre, wyszukiwarka zapisanych miejsc, autocomplete miasta ograniczonym do Polski oraz autocomplete pola `Ulica i numer` ograniczonym do wybranego miasta; mini-mapa uzywa tych samych warstw administracyjnych i numerow budynkow co mapa publiczna; wybor podpowiedzi albo przesuniecie pinezki wypelnia wspolrzedne i dane administracyjne;
- możliwość wgrania obrazu wydarzenia do Cloudinary albo podania zewnętrznego linku;
- zapis źródła wydarzenia.

`/admin/organizers`:

- tabela organizatorów;
- link do edycji.

`/admin/organizers/new` i `/admin/organizers/[id]/edit`:

- formularz organizatora;
- możliwość podania `owner_user_id` i utworzenia powiązania w `organizer_users`.

`/admin/categories`:

- tabela kategorii wydarzeń (kolor, nazwa, slug, ikona, kolejność sortowania);
- przyciski edycji oraz bezpiecznego usuwania (wymaga potwierdzenia użytkownika i nie pozwala na usunięcie, jeśli kategoria posiada powiązane wydarzenia).

`/admin/categories/new` i `/admin/categories/[id]/edit`:

- formularz kategorii z polami: nazwa, slug (opcjonalny, generowany automatycznie z nazwy), kolor (wygodny color picker wraz z polem tekstowym), ikona, kolejność sortowania.

### Rozszerzone sekcje panelu admina

`/admin/review`:

- kolejka wydarzen ze statusem `draft` albo `pending_review`;
- akcje: sprawdz, opublikuj, odrzuc (okienko z polem powodu, który zobaczy organizator).

`/admin/locations`:

- tabela lokalizacji z nazwa, adresem, miastem, danymi administracyjnymi, liczba wydarzen i sygnalem potencjalnych duplikatow;
- link do edycji;
- usuwanie jest dostepne tylko dla lokalizacji bez przypisanych wydarzen.

`/admin/locations/new` i `/admin/locations/[id]/edit`:

- formularz lokalizacji z mini-mapa MapLibre, warstwami wojewodztw/powiatow, numerami budynkow, autocomplete miasta, autocomplete pola `Ulica i numer` zaleznym od miasta i przesuwalna pinezka;
- pola: nazwa miejsca, ulica i numer, miasto, kod pocztowy, gmina, powiat, wojewodztwo, Google Maps URL i Place ID.

`/admin/cities`:

- tabela stron lokalnych SEO z miastem, slugiem, statusem aktywnosci, wojewodztwem, wspolrzednymi centrum i liczba wydarzen liczona przez `locations.city_id`.

`/admin/cities/new` i `/admin/cities/[id]/edit`:

- formularz strony miasta z aktywacja/dezaktywacja, `meta_title`, `meta_description`, tekstem wstepnym, slugiem, centrum miasta, powiatem i wojewodztwem.

## Panel organizatora

Po zalogowaniu użytkownik wraca do otwieranej podstrony panelu. Lista wydarzeń zachowuje w adresie poprawne filtry. Odnowienie sesji na trasach panelu przekazuje aktualne cookies do przeglądarki.

`/organizer`:

- pokazuje statusy wydarzeń;
- pokazuje wydarzenia powiązane z organizatorami użytkownika;
- pokazuje empty state, jeśli konto ma rolę `organizer`, ale nie ma wpisu w `organizer_users`.

`/organizer/events/new`:

- dodaje wydarzenie ze statusem `pending_review`;
- przypisuje wydarzenie do organizatora użytkownika;
- interaktywny picker lokalizacji z mini-mapa, warstwami wojewodztw/powiatow, numerami budynkow, wyszukiwarka zapisanych miejsc, autocomplete miasta oraz autocomplete pola `Ulica i numer` zaleznym od wybranego miasta;
- pozwala wgrać obraz wydarzenia do Cloudinary albo podać zewnętrzny link.

`/organizer/events/[id]/edit`:

- edytuje tylko własne wydarzenie;
- po edycji opublikowanego wydarzenia ustawia `pending_review`.
- pozwala zmienić obraz wydarzenia przez upload do Cloudinary albo zewnętrzny link.

### Aktualny MVP panelu organizatora

`/organizer`:

- pelni role dashboardu organizatora;
- pokazuje liczniki aktywnych wydarzen, wydarzen do zatwierdzenia, miesiecznych wyswietlen i klikniec kontaktu;
- pokazuje najblizsze wydarzenia, powiadomienia panelowe / komunikaty wynikajace z odrzuconych wydarzen, miejsca uzywane w wydarzeniach oraz podstawowe statystyki;
- zalogowany użytkownik może rozszerzyć konto. Supabase tworzy organizację, członkostwo `owner` i nadaje rolę `organizer` w jednej transakcji przez `upgrade_my_organizer_account`;
- pokazuje empty state, jesli konto ma role `organizer`, ale nie ma wpisu w `organizer_users`.

`/organizer/events`:

- lista wydarzen organizatora;
- filtrowanie po statusie oraz zakresie dat w `Europe/Warsaw`. Filtr „Szkic” obejmuje również starsze wydarzenia bez zapisanego statusu;
- statusy prezentowane jako: szkic, oczekuje, opublikowane, odrzucone, archiwalne;
- szybkie akcje edycji, ukrycia, anulowania i duplikacji. Anulowanie wymaga potwierdzenia. Akcje ukrycia i anulowania znikają, gdy operacja została już wykonana;
- podglad publiczny dostepny tylko dla wydarzen opublikowanych, publicznych i nieanulowanych;
- przy odrzuconych wydarzeniach pokazuje ostatnia uwage admina z `events.review_note`;
- mini-checklista jakosci wydarzenia.

`/organizer/events/new`:

- dodaje wydarzenie ze statusem `pending_review`;
- przypisuje wydarzenie do organizatora uzytkownika;
- przy kolizji automatycznego adresu zapisuje wydarzenie z unikalnym dopiskiem. Kolizja ręcznie wpisanego adresu pokazuje błąd przy polu;
- interaktywny picker lokalizacji z mini-mapa, wyszukiwaniem adresow i automatycznym geokodowaniem;
- pozwala wybrac znane miejsce z listy lokalizacji przed wpisywaniem nowej lokalizacji;
- pozwala wgrac obraz wydarzenia do Cloudinary albo podac zewnetrzny link.

`/organizer/events/[id]/edit`:

- edytuje tylko wlasne wydarzenie;
- po edycji opublikowanego wydarzenia ustawia `pending_review`;
- wykrywa zmianę statusu, widoczności, anulowania lub czasu aktualizacji, która nastąpi w trakcie zapisu formularza. Po konflikcie pozostawia dane w formularzu;
- wyczyszczenie obu pól źródła usuwa nazwę i URL pierwszego źródła;
- pozwala zmienic obraz wydarzenia przez upload do Cloudinary albo zewnetrzny link;
- pokazuje checkliste jakosci: tytul, data, lokalizacja, opis minimum 300 znakow, zdjecie glowne, kategoria, link do biletow / strony i cena.
- pokazuje historie moderacji z `event_moderation_logs`.

`/organizer/profile`:

- pozwala organizatorowi edytowac istniejace pola profilu: nazwa, slug, typ, opis, telefon, email, WWW, Facebook, Instagram i logo URL;
- informuje, ze zdjecie w tle, TikTok i stale miasto dzialania wymagaja migracji bazy.

`/organizer/stats`:

- pokazuje statystyki wydarzen;
- liczy wyswietlenia i klikniecia z `event_analytics`;
- zapisania liczy z `event_analytics` oraz dodatkowo z `saved_events`.

`/organizer/saved`:

- pokazuje zapisane wydarzenia organizatora wewnątrz jego panelu;
- używa tej samej bezpiecznej warstwy `saved_events`, ale nie dubluje panelu `/account`.

`/organizer/settings`:

- pozwala zaktualizowac nazwe kontaktowa profilu;
- pokazuje powiazanych organizatorow;
- dla zwyklego konta udostepnia rozszerzenie do konta organizatora.

Produkcyjny Supabase ma reguły edycji własnej organizacji, ukrywania opublikowanego wydarzenia i ochrony właściciela. Panel i onboarding Google na produkcji korzystają z funkcji rozszerzania konta. [Ochrona zapisu organizatora](organizer-write-hardening-proposal.md) · [Rozszerzenie konta](organizer-account-upgrade-proposal.md).

## Stany techniczne

- Globalne `loading.tsx` i `error.tsx`.
- Strona główna ma fallback dla błędów publicznego pobierania wydarzeń/kategorii z Supabase: renderuje pusty stan i fallbackowe kategorie oraz loguje błąd po stronie serwera.
- Navbar ma fallback dla błędów Supabase Auth/profilu i pokazuje stan niezalogowany zamiast wywracać cały layout.
- Dynamiczne ładowanie map bez SSR.
- JSON-LD dla wydarzenia, strony miasta i kategorii.
- Przykładowe wydarzenia demo można dodać przez `supabase/seed-demo-events.sql`; seed używa slugów `demo-*` i jest idempotentny.

## Niezaimplementowane mimo tabel w bazie

- UI preferencji powiadomień z `notification_preferences`.
- Scraper i panel źródeł scrapingu.
- AI extraction pipeline.
- Upload obrazów do Supabase Storage.

Izolowane testy automatyczne istnieją w `tests/` i są uruchamiane przez Vitest. Pełne testy integracyjne Auth/RLS pozostają do wykonania na staging.

## Ostatnie aktualizacje UI

- Na urzadzeniach mobilnych publiczne listy wydarzen maja staly, pelnoszeroki dolny przelacznik `Lista | Mapa` z ikonami Lucide i animowanym wskaznikiem aktywnego widoku. Widok mapy korzysta z filtrow ustawionych na liscie i interaktywnie podaza za poziomym gestem palca, rysika lub myszy; po puszczeniu domyka albo cofa przejscie. Przycisk `Pokaz na mapie` na karcie centruje wybrane wydarzenie i otwiera jego mini karte.
- Mobilny widok mapy nie duplikuje panelu filtrow. Klikniecie pinezki pokazuje kontrolowana mini karte wydarzenia z krotkim opisem, a powrot do listy zachowuje poprzednia pozycje przewijania.
- Klikniecie `Zobacz wydarzenie` w mini karcie mapy otwiera szczegoly w trzecim mobilnym widoku i rozszerza dolny przelacznik do `Lista | Mapa | Wydarzenie`. Widok pokazuje obraz, najwazniejsze informacje, CTA, opis i organizatora, a zakladka pozostaje dostepna jako ostatnio ogladane wydarzenie podczas powrotu do mapy lub listy. Plynny gest pagera obejmuje wtedy wszystkie trzy ekrany.
- Mobilny widok wydarzenia ustawia w pasku adresu jego kanoniczny URL bez niszczenia stanu listy i mapy. Historia przegladarki odtwarza aktywny widok, filtry, zaznaczona pinezke i ostatnie wydarzenie; bezposrednie wejscie lub odswiezenie kanonicznego URL nadal korzysta z pelnej serwerowej strony szczegolow.
- Mobilna zakladka `Wydarzenie` korzysta ze wspolnego `EventDetailView` w trybie osadzonym, bez dodatkowej mapy i stopki. Otwieraja ja karty listy, polecane wydarzenia oraz mini karta mapy; wybor podobnego wydarzenia podmienia zawartosc, URL i przewija panel szczegolow na poczatek.
- Naglowek strony, opis, breadcrumbsy, sekcje kategorii/miast, linki `Inne wydarzenia` i tekst SEO odzwierciedlaja aktualny stan filtrow klienta. Podstrony kategorii i miast pobieraja wyniki z backendu po aktualnych filtrach, lacznie z count i paginacja.
- Lista publiczna pobiera pierwszą paczkę 20 kart i pełną liczbę dopasowań. Serwer sortuje pełną pulę przed wyborem stron i limitu 300 kart. „Pokaż więcej wydarzeń” pobiera następne strony po 20 dla aktualnych filtrów z `/api/events/search`. Mini karta mapy pobiera pełne dane wydarzenia dopiero po wybraniu punktu lub „Pokaż na mapie”.
- Publiczne formatowanie dat traktuje wartosci wydarzen bez jawnej strefy jako czas lokalny `Europe/Warsaw`, zeby nie pokazywac godziny przesunietej o offset serwera.
- Formularz admina wydarzen pozwala ustawic flage `is_featured` przez checkbox `Promowane`.
- Strona glowna dociaga promowane wydarzenia osobnym zapytaniem i pokazuje je w sekcji `Polecane wydarzenia` bez ograniczenia do najblizszego tygodnia.
- Tabele panelu admina dla wydarzen, kolejki review, organizatorow, lokalizacji, kategorii i miast SEO maja filtry, wyszukiwarke oraz sortowanie po kluczowych polach rekordow.
- Generowanie slugow transliteruje polskie znaki, np. `Łódź` -> `lodz`, `Wrocław` -> `wroclaw`, zamiast zamieniac je na myslniki.

## Zasilanie katalogu — 2026-10-29

Publiczne obrazy mają wspólną obsługę braków i błędów: lokalna fotografia tematyczna z oznaczeniem „Zdjęcie ilustracyjne” oraz nazwą, datą i miastem; przy nieznanym temacie własna oprawa typograficzna. Istniejące obrazy i plakaty mają pierwszeństwo oraz zachowują pełny kadr. Rozwiązanie obejmuje listę, karuzele, szczegóły, zapisane wydarzenia i mapowe podglądy. Osiem fotografii ma zapisane źródła i licencje; generowanie AI jest wyłączone. [Zasady i implementacja](event-media-policy.md).

Opublikowano 21 zweryfikowanych wydarzeń w 10 miastach, w tym 8 bezpłatnych. Każda nowa pozycja ma źródło, autorski opis, potwierdzoną godzinę i współrzędne. Uzupełnianie całej Polski jest zaplanowane codziennie o 09:00 w lokalnej aplikacji Codex, przez przegląd źródeł i kontrolowany import. Szczegóły: [raport publikacji](content-supply-runs/2026-10-29.md) oraz [procedura zasilania](content-supply.md). Nie dodano crawlera do aplikacji ani zmian publicznego UI.

### Oprawa wydarzeń wdrożona 1.11.2026

EventVisual działa na produkcji. Potwierdzono listę, karuzele, szczegóły i mobilny podgląd mapy, lokalne licencjonowane fotografie z oznaczeniem ilustracyjnym oraz oryginalne plakaty bez obcinania tekstu. Dopasowanie chóru nie obejmuje Chorwacji, a uproszczony popup nie wymyśla godziny wydarzenia całodniowego. Odbiór: [raport wdrożenia](event-media-release-2026-11-01.md).

## Poprawki audytu 2026-11-01

- Publiczne odpowiedzi nie pobierają e-maila organizatora.
- Link Mapa otwiera mapę mobilną lub przewija do mapy desktopowej. Skróty hero resetują pozostałe filtry daty/kategorii/ceny i przewijają do wyników.
- Skróty /kategoria/dzis, /weekend i /ten-tydzien przekierowują do filtrów kategorii przed geokodowaniem. W niedzielę od 18:00 czasu Warszawy weekend wskazuje kolejny weekend.
- Strona /dla-organizatorow wyjaśnia zgłaszanie i moderację przed rejestracją.
- Ceny mają dwie cyfry po przecinku. Podobne wydarzenia pochodzą z tego samego miasta i kategorii. Mapa szczegółów zaczyna przy punkcie wydarzenia z zoomem 14 i nie przechwytuje kółka.
- Regulamin, stopka i podgląd mapy mają style ciemnego motywu; ustawienia cookies są w stopce poza obszarem mapy i filtrów.
- Mobilny nagłówek jest niższy; długie sekcje SEO i linków mają ograniczoną wysokość z przewijaniem. Odbiór wizualny na urządzeniach pozostaje do wykonania.
- Karuzela „Polecane wydarzenia” jest pod panelem filtrów, bezpośrednio nad listą wyników (nagłówkiem, sortowaniem i licznikiem), na desktopie i telefonie. Pierwsza porcja listy ma 12 wydarzeń, kolejne dostępne przyciskiem „Pokaż więcej wydarzeń”.

## Tytuły i opisy w wynikach wyszukiwania

Zmiana z 10 listopada 2026 r. wynika z danych Search Console. Karty koncertów były na pozycjach 6–10 przy CTR ok. 0,5%, ponieważ tytuł zawierał tylko nazwę wydarzenia.

- Karta wydarzenia (`lib/event-metadata.ts`): tytuł `{nazwa} {w mieście} – {D.M.RRRR}`, bez powtarzania miasta obecnego już w nazwie. Segmenty pisane wielkimi literami i rozdzielone `|` są normalizowane. Sufiks „| MapaImprez” trafia do tytułu tylko wtedy, gdy całość ma do 70 znaków. Opis zaczyna się od dnia, godziny, miejsca, miasta i ceny („bilety od 89 zł”, „wstęp bezpłatny”), potem jest skrót opisu (do 160 znaków). Open Graph i Twitter używają tych samych tekstów.
- Strona miasta (`lib/listing-seo.ts`): „Imprezy we Wrocławiu – listopad 2026: koncerty i wydarzenia” z bieżącym miesiącem.
- `/{miasto}/dzis`, `/{miasto}/weekend`, `/{miasto}/ten-tydzien`: tytuły w formie pytań użytkowników z konkretną datą, np. „Co robić we Wrocławiu w weekend 14–15 listopada?”. Zakres weekendu odpowiada filtrowi `weekend`.
- Strona główna: „Kalendarz imprez w Polsce – imprezy w okolicy dziś | MapaImprez.pl”, z dopasowanymi tagami Open Graph.

## Strony sezonowe

Dodane 10 listopada 2026 r. Ich celem jest ruch z sezonowych zapytań, np. „jarmark bożonarodzeniowy 2026”, „mikołajki”, „koncerty świąteczne” i „sylwester 2026”.

| URL | Okno dat (czas lokalny) | Dopasowanie po tytule |
|---|---|---|
| `/jarmarki-bozonarodzeniowe` | 1 listopada – 7 stycznia | „jarmark”/„kiermasz” oraz słowo świąteczne w tytule lub krótkim opisie |
| `/mikolajki` | 28 listopada – 8 grudnia | „Mikołaj…” |
| `/koncerty-swiateczne` | 20 listopada – 27 grudnia | kategoria koncerty albo „koncert”/„gala”/„kolęd…” oraz słowo świąteczne, bez jarmarków |
| `/sylwester` | 26 grudnia – 15 stycznia | „sylwest…”, „noworoczn…”, „nowy rok” albo start 31 grudnia od 18:00 |

- Definicje są w `lib/seasons.ts`, a odczyt w `lib/seasonal-events.ts`. Odczyt używa `searchPublicEvents`, więc zachowuje filtry `published`, `public` i nieanulowane oraz pomija zakończone wydarzenia. Nie potrzeba nowych tabel ani tagów.
- Rok edycji przełącza się po końcu okna. Po 8 grudnia `/mikolajki` pokazuje edycję następnego roku.
- Strona grupuje wydarzenia według miast: najpierw miasta z największą liczbą wydarzeń, przy remisie największe miasta. Zawiera chipy-kotwice miast, linki do stron miast, sekcję FAQ, linki do pozostałych sezonów oraz JSON-LD `CollectionPage`/`ItemList`, `BreadcrumbList` i `FAQPage`.
- Przy mniej niż 3 wydarzeniach strona ma `noindex, follow` i nie trafia do `sitemap-main.xml`. Od 3 wydarzeń jest indeksowana i wpisana do mapy.
- Stopka ma kolumnę „Na sezon” z linkami do wszystkich stron sezonowych.

## Odmiana nazw miast

`formatInCity` korzysta z `lib/city-locative.ts`: słownika wszystkich 88 aktywnych miast (stan z 10 listopada 2026 r.) i największych miast Polski. Dla nieznanych nazw działają reguły końcówek, z obsługą nazw wielowyrazowych i z łącznikiem („w Nowym Mieście Lubawskim”, „w Busku-Zdroju”). Wcześniejsza heurystyka dawała formy typu „w Piłie” czy „w Siedlcem”. Nowe miasta warto dopisywać do słownika.
