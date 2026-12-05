# Portale biletowe jako źródło odkrywania i weryfikacji — propozycja (2026-12-03)

Status: **propozycja, nic nie wdrożono**. Portale biletowe (eBilet, Going., Biletyna, Eventim, Ticketmaster, KupBilecik, Bilety24…) pozostają na liście blokad L0 (`engine/src/legal/policy.ts`) do decyzji właściciela. To nie jest porada prawna.

## Cel właściciela

> Duże portale biletowe mają szeroką ofertę koncertów, festiwali i spektakli z potwierdzonymi terminami. Traktować je jako źródło **odkrywania, weryfikacji i pozyskiwania danych** — nie jako katalog do skopiowania. MapaImprez nie może być kopią ich katalogu.

To dobrze pasuje do poziomów publikacji (`engine/src/tiers.ts`): wydarzenia z portali to w większości poziom A (znani wykonawcy, areny, festiwale, duże miasta).

## Ramy prawne (dlaczego nie zwykłe scrapowanie)

1. **Prawo producenta bazy danych** (ustawa z 27.07.2001 o ochronie baz danych, art. 6 i 8): zakazane jest pobieranie istotnej części bazy, a także powtarzające się i systematyczne pobieranie nieistotnych części, jeśli jest sprzeczne z normalnym korzystaniem z bazy. Katalog portalu biletowego to wzorcowa baza z istotną inwestycją. TSUE (C‑762/19 CV‑Online Latvia) wymaga przy tym ryzyka dla zwrotu inwestycji. Serwis, który pokazuje te same wydarzenia i kieruje ruch gdzie indziej, jest tu w złej pozycji.
2. **Regulamin = umowa.** Regulaminy portali zwykle zakazują automatycznego pobierania. Według TSUE (C‑30/14 Ryanair) regulamin może ograniczać korzystanie nawet z bazy niechronionej.
3. **Zastrzeżenie TDM** (art. 26³ pr. aut.): portal może wyłączyć eksplorację tekstu i danych do celów komercyjnych.
4. **Ochrona przed botami.** Duże portale ją mają; obejście byłoby sprzeczne z niezmiennikami silnika (bez rotacji proxy, odcisków przeglądarki, obchodzenia 403/CAPTCHA).

Stąd zasada z 2026-11-16 („Rób to legalnie”) i blokada L0. Poniższe drogi ją zachowują.

## Drogi — od najbezpieczniejszej

| # | Droga | Co daje | Ryzyko | Koszt wdrożenia |
|---|---|---|---|---|
| 1 | **Oficjalny dostęp:** API/feed partnerski albo program afiliacyjny z plikiem wydarzeń | pełne, aktualne dane z licencją; przy afiliacji — przychód z linków do biletów (monetyzacja z EOS) | niskie: warunki umowy | nowy typ integracji `partner_feed`, klucz w sekretach, decyzja L1 per portal |
| 2 | **Sygnały bez pobierania portalu:** link do biletów na stronie organizatora (`details.ticketUrl`), znany wykonawca z Wikidata, to samo wydarzenie w kilku źródłach | podniesienie wydarzeń do poziomu A, weryfikacja terminu | brak | częściowo już działa (`tiers.ts`) |
| 3 | **Pojedyncze sprawdzenia** strony wydarzenia w portalu (np. ≤ 50 dziennie, tylko gdy robots.txt, regulamin i TDM pozwalają) | potwierdzenie daty/miejsca dla wydarzenia znalezionego gdzie indziej | średnie: „systematyczne pobieranie”, regulamin | mały; wymaga decyzji właściciela i sprawdzenia regulaminu każdego portalu |
| 4 | Masowe pobieranie katalogu | wszystko | wysokie (baza danych, regulamin, blokady) | **nie rekomenduję** |

### Co wiadomo o oficjalnym dostępie (sprawdzone 2026-12-03, wymaga potwierdzenia u dostawców)

- **Ticketmaster**: [Discovery Feed 2.0](https://developer.ticketmaster.com/products-and-docs/apis/discovery-feed) wymienia Polskę wśród obsługiwanych krajów. [Discovery API v2](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2) nie podaje listy krajów — `countryCode=PL` trzeba sprawdzić z kluczem. [International Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/international-discovery/v2) nie przyjmuje nowych kluczy.
- **eBilet**: [regulamin](https://www.ebilet.pl/regulamin/) wspomina sprzedaż przez afiliantów; [materiały marketingowe](https://mcbs.ebilet.pl/media/ajsnac5l/us%C5%82ugi-performance-marketing-ebilet.pdf) opisują linki do wydarzeń i iframe. Publicznej dokumentacji feedu nie znalazłem — zapytać przez [współpracę](https://www.ebilet.pl/now/wspolpraca/).
- **Going., Biletyna, Eventim, KupBilecik, Bilety24**: brak publicznej dokumentacji API/feedu w wynikach — zapytać o program partnerski.

## Jak nie zostać kopią katalogu (dotyczy także danych z licencją)

1. **Portal jako trop, organizator jako źródło.** Wydarzenie z portalu najpierw staje się tropem: silnik szuka tego samego wydarzenia u organizatora lub obiektu (źródła już dozwolone, L4–L6) i publikuje stamtąd. Portal tylko potwierdza termin i miejsce (sygnał „ogłoszone w kilku źródłach” → poziom A).
2. **Wydarzenia tylko z portalu** — wyłącznie poziom A, własny opis z faktów, nigdy opis ani grafika portalu, link do organizatora i (przy afiliacji) link do biletów.
3. **Limit udziału**: np. ≤ 30% nowych publikacji dziennie i w każdej kategorii z samych portali — reszta to wydarzenia lokalne (B), których portale nie mają: bezpłatne, biblioteczne, miejskie.
4. **Wartość dodana strony**: mapa, promień, strony miast i kategorii, łączenie wielu źródeł, wydarzenia bezpłatne — to, czego katalog portalu nie daje.

Uzupełnienie z 2026-12-05 (Ticketmaster: warunki API, KupBilecik: program partnerski, źródła publiczne) jest w [open-event-sources.md](open-event-sources.md).

## Decyzje dla właściciela

1. Którą drogą iść: rekomenduję **1 + 2** (oficjalny dostęp, tam gdzie jest, plus sygnały), bez 3 i 4 do czasu odpowiedzi portali.
2. Do których portali napisać o feed/afiliację (proponuję: Ticketmaster — klucz deweloperski; eBilet, Going., Biletyna — formularze współpracy). Zapytania wysyła właściciel; silnik nie kontaktuje się z portalami.
3. Czy linki afiliacyjne do biletów mogą być na stronach wydarzeń.
4. Limit udziału wydarzeń „tylko z portalu” (propozycja 30%).

Po decyzji: integracja `partner_feed` (parser + test z fiksturą syntetyczną, bez sieci), reguła L1 per portal z zachowaniem L0 dla scrapowania, licznik udziału w Publisherze, podbicie `LEGAL_RULES_VERSION` i wpis w `legal-policy.md`.
