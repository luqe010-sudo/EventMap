# Event Engine — polityka prawna źródeł

Wersja reguł w kodzie: `LEGAL_RULES_VERSION = 2026-11-26.v1` (`engine/src/legal/policy.ts`). To nie jest porada prawna; reguły wymagają zatwierdzenia przez właściciela w panelu (kolejka decyzji → „Reguły prawne”). Do tego czasu **żadne źródło nie jest akceptowane automatycznie**.

## Co pobieramy i publikujemy

Fakty o publicznych wydarzeniach: nazwa, data i godzina, miejsce i adres, cena/wstęp wolny, status (odwołane), link do strony organizatora, a od 2026-12-01 także fakty szczegółowe podane przez organizatora (wykonawcy, ograniczenie wiekowe, czas trwania, otwarcie drzwi, język, zapisy, cykl/festiwal, wyprzedanie). Fakty nie są utworami w rozumieniu prawa autorskiego. Nie publikujemy danych osobowych ani logotypów.

**Opisy (zmiana 2026-12-01, prośba właściciela: „nie pobiera opisów wydarzeń i ich nie przeredagowuje… podstrony są bardzo ubogie”).** Opis organizatora jest odczytywany ze strony wydarzenia jako dane robocze (SQLite silnika, `details.sourceText`) i **nigdy nie jest publikowany w oryginale**. Publikujemy:
- opis z faktów (szablon kodu, `content.ts`), wzbogacony o fakty szczegółowe, albo
- opis napisany własnymi słowami przez zadanie AI `rewrite` (zgoda właściciela w panelu). Kod odrzuca wynik, który powtarza ciąg 5 kolejnych słów organizatora (poza nazwami i tytułami z faktów), zawiera liczby lub nazwy własne spoza faktów i tekstu organizatora, linki albo reklamę — wtedy zostaje opis z faktów. Wynik streszcza fakty i informacje (te nie są chronione), a nie przejmuje sposobu wyrażenia (który jest chroniony). Przy każdym opisie zostaje informacja o źródle i link do organizatora.

**Grafiki (zmiana 2026-12-01).** `main_image_url` jest ustawiane tylko dla obrazu z licencją pozwalającą na użycie komercyjne i zmiany — CC0, domena publiczna, CC BY, CC BY-SA (NC/ND odrzucane) — w tej kolejności (`engine/src/media.ts`):
1. obraz organizatora (schema.org `image`, `og:image`) **tylko** gdy licencję deklaruje sam obraz (`ImageObject.license`) albo strona (`rel="license"`). Plakat bez takiej deklaracji nie jest używany — publiczna dostępność to nie licencja;
2. zdjęcie obiektu z Wikimedia Commons: P18 encji Wikidata źródła (gdy wydarzenie odbywa się w siedzibie źródła) albo jedynego elementu Wikidata o dokładnie tej nazwie położonego w mieście wydarzenia;
3. zdjęcie wykonawcy z Wikimedia Commons: jedyny element (muzyk, zespół, komik) o dokładnie tej nazwie;
4. (od 2026-12-05, `engine/src/openverse.ts`, przełącznik `ENGINE_OPENVERSE`, domyślnie wyłączony) zdjęcie znalezione przez wyszukiwarkę Openverse: najpierw zdjęcie miejsca (wszystkie znaczące słowa nazwy obiektu i miasto w tytule pliku), potem zdjęcie tematu ze stałego słownika (tag, kategoria albo słowo tytułu). Regulamin Openverse mówi, że serwis nie sprawdza licencji, więc Openverse służy tylko do wyszukiwania: używamy wyłącznie plików Wikimedia Commons, których licencję, autora i miniaturę bierzemy z API Commons. Flickr i inni dostawcy są wyłączeni (decyzja właściciela D2). Nigdy nie szukamy po nazwie wykonawcy. Odrzucamy pliki z portretami, twarzami i dziećmi (tytuł, tagi, kategorie Commons). Tłum na imprezie publicznej jest dozwolony (art. 81 ust. 2 pkt 2 pr. aut.). Zdjęcie tematu jest oznaczone `ilu=1` i podpisane na portalu „Zdjęcie ilustracyjne”, więc nigdy nie udaje zdjęcia z tego wydarzenia. Plan i otwarte decyzje: [openverse-images.md](openverse-images.md).

Licencję pliku Commons kod sprawdza każdorazowo przez API Commons (`extmetadata`); pomija pliki oznaczone jako niewolne oraz z ograniczeniami (wizerunek, znak towarowy). Atrybucja (autor, licencja, strona pliku) jest zapisywana we fragmencie adresu (`#fot=…&lic=…&src=…`) i wyświetlana przy zdjęciu na stronie wydarzenia (`lib/image-credit.ts`, `components/EventVisual.tsx`). Bez takiej grafiki zostaje lokalna licencjonowana okładka EventVisual. Reguły źródeł L4–L6 dotyczą faktów; prawo do grafiki wynika wyłącznie z jej własnej licencji, dlatego tekst reguł (i `LEGAL_RULES_VERSION`) się nie zmienia.

Otwarte dla właściciela (nie wdrożone): użycie plakatów organizatora bez deklarowanej licencji wymagałoby osobnej decyzji właściciela co do ryzyka prawnego (brak ogólnego wyjątku „materiałów promocyjnych” w polskim prawie).

Narzędzia: do eksploracji stron silnik używa biblioteki open source **Crawlee** (Apache-2.0) wyłącznie jako kolejki i harmonogramu żądań. Wszystkie żądania wykonuje własny Fetcher silnika z tymi samymi zasadami co dotąd (robots.txt, odstępy na host, brak obchodzenia 401/403/429/CAPTCHA). Nie używamy funkcji Crawlee służących do omijania blokad: rotacji proxy, puli sesji, odcisków przeglądarki ani przeglądarki bezgłowej.

Prywatność właściciela (decyzja z 2026-11-30: „legalnie” nie znaczy „publicznie”): silnik nie ujawnia danych właściciela ani serwisu. User-Agent jest neutralny (`Mozilla/5.0 (compatible)`, bez nazwy bota, domeny i kontaktu); publiczna strona `/bot` została usunięta. Prawo nie wymaga przedstawiania się — wymaga przestrzegania robots.txt, zastrzeżeń TDM, regulaminów i blokad dostępu, co robimy bez zmian (robots.txt sprawdzamy dla `*` i dla dawnej nazwy `MapaImprezBot`, wybierając surowszą regułę). Na komputerze właściciela cały ruch idzie przez VPN (stałe wyjście dla prywatności, nie rotacja adresów do omijania blokad); gdy VPN nie działa, silnik nie wysyła żadnego żądania.

## Kolejność reguł

| Reguła | Wynik | Opis |
|---|---|---|
| L1 decyzja właściciela | akceptacja / blokada | ma pierwszeństwo nad wszystkim |
| L0 lista blokad | blokada | serwisy biletowe (Biletyna, eBilet, Going, Eventim, Ticketmaster, KupBilecik, Bilety24…), agregatory i portale konkurencyjne, sieci społecznościowe za logowaniem. Ochrona przed naruszeniem prawa producenta bazy danych (art. 6 i 8 ustawy o ochronie baz danych) |
| L2 robots.txt | blokada | zakaz dla strony głównej lub kanału; robots niedostępny (5xx/sieć) = zakaz |
| L3 regulamin / TDM | decyzja właściciela | wykryty zakaz kopiowania/pobierania/scrapingu, zastrzeżenie eksploracji tekstu i danych (art. 26³ pr. aut.; `<meta name="tdm-reservation">`, `/.well-known/tdmrep.json`) |
| L4 otwarta licencja | akceptacja* | CC0, CC BY, CC BY-SA, PDDL (bez NC/ND) |
| L6 sektor publiczny | akceptacja* | gminy, powiaty, `gov.pl` (także sam `www.gov.pl`, np. rejestr MKiDN „Odkryj kulturę”; wcześniej kod rozpoznawał tylko subdomeny), samorządowe instytucje — ponowne wykorzystanie ISP (ustawa z 11.08.2021), o ile strona nie stawia warunków. Od wersji reguł `2026-11-30.v2` (zgoda właściciela: „Tak rozszerz reguły”) w dowolnej formie — także zwykła strona HTML bez kanału; wcześniej tylko z kanałem ICS/RSS/schema.org/API. Rozpoznanie sektora publicznego: domena (`gov.pl`, `um.`, `ug.`, `gmina`, `powiat`, `bip`…) albo rodzaj `municipality` w rejestrze; instytucje kultury nadal idą do decyzji (AI `decide`) |
| L5 własny kanał organizatora | akceptacja* | organizator/obiekt publikuje własne wydarzenia na własnej domenie (ICS, RSS, schema.org, publiczne API kalendarza WordPress), robots pozwala, brak zakazu/TDM |
| L5 — oficjalna strona (od 30.11.2026) | akceptacja* | przy zatwierdzonej polityce `html_l5`: oficjalna strona muzeum, biblioteki, teatru, klubu lub festiwalu z Wikidata (P856) albo z listy kuratorskiej (`kind` organizer/institution/venue), robots pozwala, brak zakazu/TDM — bez decyzji AI ani właściciela |
| brak podstawy | decyzja właściciela | — |

\* tylko gdy reguła jest zatwierdzona przez właściciela dla bieżącej wersji. Źródła, które spełniłyby niezatwierdzoną regułę, nie zasypują kolejki: czekają pod jedną decyzją „Zatwierdź reguły…”, a po zatwierdzeniu są automatycznie zwalniane (`legal.recheck_due`).

Źródła aktywne są weryfikowane ponownie co 90 dni; zmiana robots.txt jest respektowana przy każdym pobraniu (cache 24 h).

## Pochodzenie i wycofanie

- `candidates` + `provenance` (SQLite): URL, hash treści, reguła prawna i czas każdej obserwacji.
- Supabase: `event_sources.source_type = 'engine'`, `external_id = engine:<sourceId>:<id>`, `source_url` = strona organizatora; `events.review_note` = `EventMap engine v1; source=<id>; key=<klucz>; url=<url>`.
- Wycofanie źródła (panel → „Wycofaj rekordy”): wszystkie wydarzenia źródła → `archived`, źródła wydarzeń → `is_active=false`. Operacja odwracalna przez admina, zapisana w audycie.

## Atrybucje

- Wikidata — CC0 (atrybucja niewymagana; używana tylko do odkrywania adresów stron).
- OpenStreetMap/Nominatim — dane ODbL: współrzędne z geokodowania wymagają atrybucji „© OpenStreetMap contributors” w serwisie (do potwierdzenia, czy mapa już ją wyświetla — patrz decyzje). Zasady użycia publicznego Nominatim: ≤1 req/s, identyfikujący User-Agent, cache — spełnione.

## Otwarte kwestie prawne (dla właściciela)

1. Zatwierdzenie reguł L4/L5/L6 (lub części).
2. Czy portale miejskie (np. kalendarz miasta zbierający wydarzenia wielu podmiotów) traktować jako L6, czy kierować pojedynczo do decyzji.
3. Ewentualna konsultacja prawnika ws. prawa sui generis baz danych przy dużej skali z jednej domeny (silnik już ogranicza się do własnych wydarzeń organizatora).
4. Portale biletowe jako źródło odkrywania i weryfikacji (propozycja 2026-12-03, bez zmiany L0): `ticket-portals.md`.
