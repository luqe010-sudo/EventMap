# Plan: zdjęcia z Openverse dla wydarzeń bez własnej grafiki

Stan (2026-12-05, wieczór): **etap 0 i kod etapu 1 gotowe, silnik nie zrestartowany, `ENGINE_OPENVERSE=off`**. Właściciel zatwierdził D1 (zdjęcia tematów z podpisem) i D2 (a: bez Flickra), odpowiadając „Tak, zaczynaj”. Na portalu podpis brzmi „Zdjęcie ilustracyjne”, tak samo jak przy okładkach redakcyjnych. Zapas w postaci bezpośredniego wyszukiwania w Commons nie jest jeszcze zrobiony. Szczegóły w STATE.md. Prośba właściciela: „Zaplanuj użycie Openverse API do dopasowywania zdjęć do wydarzeń, do których nie ma oryginalnego zdjęcia. Musi to robić silnik Event Engine.” oraz „Jeśli znasz lepsze darmowe narzędzie od Openverse API to zaproponuj.”

## 1. Punkt wyjścia

- `engine/src/media.ts` (`chooseImage`, zadanie `content.enrich`) dobiera dziś grafikę w kolejności: obraz organizatora z zadeklarowaną licencją → zdjęcie siedziby źródła z Wikidata/Commons → zdjęcie obiektu (dokładna nazwa + miasto) → zdjęcie wykonawcy (dokładnie jeden byt w Wikidata). Licencja każdego pliku Commons jest sprawdzana przez API Commons, atrybucja jedzie we fragmencie `main_image_url` (`#fot=…&lic=…&src=…`) i wyświetla ją `lib/image-credit.ts`.
- Gdy nic nie pasuje, `main_image_url` = null, a portal pokazuje okładkę `EventVisual` z jednym z ok. 13 zdjęć redakcyjnych (`lib/event-cover-media.ts`, `data/media/editorial-photos.json`) dobranym po kategorii albo słowie w tytule, z podpisem „Zdjęcie ilustracyjne”.
- Openverse ma więc dać coś, czego okładka nie daje: **zdjęcie konkretnego miejsca** (obiekt, plac, park) albo **zdjęcie konkretnego tematu** (jazz, chór, planszówki, jarmark, bieg) zamiast jednego zdjęcia na całą kategorię, i większą różnorodność na listach.
- Grafika nie wpływa na wynik jakości ani kompletność (`tiers.ts` patrzy tylko na `commons_performer`). Zdjęcia z Openverse nie będą sygnałem poziomu A.

## 2. Openverse a inne darmowe źródła (odpowiedź na pytanie właściciela)

| Źródło | Licencje | Klucz / konto | Zgodność z niezmiennikami | Ocena |
|---|---|---|---|---|
| **Openverse API** (`api.openverse.org/v1/images/`) | CC0, PDM, CC BY, CC BY-SA (filtr `license=`), plus NC/ND do odfiltrowania | Bez konta działa anonimowo z dławieniem; konto = `name` + `description` + **e-mail** | Licencje CC zgodne z niezmiennikiem 2. Regulamin: Openverse **nie gwarantuje** licencji (użytkownik ma je sprawdzić u źródła), aplikacja ma „widocznie zaznaczyć”, że korzysta z Openverse, zakaz scrapowania katalogu, możliwe opłaty za użycie komercyjne lub duże. Limitów liczbowych dokumentacja nie podaje. | Szeroki indeks (Flickr, Commons, muzea), filtry `category=photograph`, `aspect_ratio`, `size`, tagi maszynowe z `accuracy`. Wymaga weryfikacji licencji u źródła. |
| **Wikimedia Commons API** (wyszukiwanie `generator=search`, przestrzeń File, dane strukturalne „przedstawia” `haswbstatement:P180=…`) | Licencja pliku sprawdzana per plik (`extmetadata`), już w kodzie | Bez konta, bez klucza | W pełni zgodne: silnik już tego używa, licencja jest weryfikowana u źródła. | Najpewniejsze prawnie, ale mniej zdjęć „z wydarzeń”, słabsze rankingi trafności. |
| **Flickr API** | CC (część zdjęć), licencje można filtrować | Klucz wymaga konta Flickr (tożsamość właściciela) | Konto narusza zasadę prywatności (niezmiennik 16), chyba że właściciel zgodzi się na osobne konto. | Najwięcej zdjęć koncertów i festiwali na CC. Przydaje się raczej do sprawdzania licencji niż do wyszukiwania. |
| **Pexels API** | Własna licencja Pexels (nie CC) | Klucz wymaga konta | Licencja spoza listy w niezmienniku 2, więc potrzebna decyzja właściciela. Wymaga konta. | Ładne, „stockowe” zdjęcia, dobre jako zdjęcia poglądowe. |
| **Unsplash API** | Licencja Unsplash (nie CC) | Klucz + akceptacja aplikacji do trybu produkcyjnego | Spoza listy licencji. Wymagany hotlink z ich CDN i wywołanie śledzące pobranie przy każdym użyciu, czyli dodatkowy ruch do obcego serwisu. | Wysoka jakość, najwięcej warunków. |
| **Pixabay API** | Licencja Pixabay (nie CC) | Klucz wymaga konta | Spoza listy licencji. Zakaz trwałego hotlinkowania: obrazy trzeba kopiować na własny serwer (silnik nie ma magazynu plików). | Niepasujące do architektury. |

**Rekomendacja.** Żadne darmowe narzędzie nie jest po prostu lepsze od Openverse dla tego projektu. Najlepszy jest **duet**:

1. **Openverse jako wyszukiwarka** (trafność, filtry, tagi maszynowe, Flickr i Commons w jednym zapytaniu),
2. **weryfikacja licencji u źródła**: dla wyników z Wikimedia przez istniejące `commonsFile()` (API Commons). Wynik, którego licencji nie da się potwierdzić u źródła, nie jest używany,
3. **Commons API bezpośrednio jako zapas**, gdy Openverse dławi albo nie działa. Commons nie wymaga konta i nie stawia warunków regulaminowych.

Pexels warto rozważyć dopiero jako trzeci etap, wyłącznie dla zdjęć poglądowych tematów, jeśli CC nie da pokrycia. To wymaga dwóch decyzji właściciela: rozszerzenia listy licencji w niezmienniku 2 i założenia konta.

## 3. Zasady (proponowane, do zatwierdzenia)

1. **Tylko licencje z niezmiennika 2**: zapytanie z `license=cc0,pdm,by,by-sa`, a kod i tak sprawdza licencję każdego wyniku tym samym `reusableLicense`/`commonsLicenseOk`.
2. **Weryfikacja u źródła, nie wiara w indeks.** Wynik z `source=wikimedia` (adres pliku Commons) przechodzi przez `commonsFile()`; do publikacji idzie licencja, autor i miniatura z API Commons, nie z Openverse. Wyniki z Flickra i innych dostawców w etapie 1 są **odrzucane** (zob. decyzja D2).
3. **Nigdy nie szukamy po nazwisku ani nazwie zespołu.** Wyszukiwanie tekstowe po nazwie wykonawcy zwraca przypadkowe osoby (ryzyko pomyłki i naruszenia wizerunku). Wykonawców obsługuje dalej Wikidata z warunkiem „dokładnie jeden byt”.
4. **Wizerunek.** Odrzucamy wyniki z tagami (maszynowymi z `accuracy` ≥ 0,8 albo autorskimi) typu `portrait`, `face`, `selfie`, `headshot`, `child`, `baby`, `kid`, `wedding`, a także pliki Commons z ograniczeniem „personality” (już w `commonsLicenseOk`). Tłum, scena i plener są dozwolone: art. 81 ust. 2 pkt 2 pr. aut. zwalnia wizerunek będący szczegółem zgromadzenia lub imprezy publicznej. `mature=false` (domyślnie).
5. **Zdjęcie tematu to zdjęcie poglądowe.** Nigdy nie udaje zdjęcia z tego wydarzenia: we fragmencie adresu dodatkowy parametr `ilu=1`, a portal pokazuje „Zdjęcie poglądowe · Fot. …”. Zdjęcie miejsca (obiekt, plac) jest zdjęciem tego miejsca i nie dostaje `ilu=1`.
6. **Pierwszeństwo źródeł bez zmian.** Openverse to ostatni krok `chooseImage`, po wszystkich obecnych. Przy odświeżeniu (`content.enrich` z `refresh`) zdjęcie z Openverse może zostać **zastąpione** grafiką organizatora z licencją albo zdjęciem z Wikidata. W drugą stronę nigdy.
7. **Prywatność (niezmiennik 16).** Żądania przez `Fetcher` (neutralny User-Agent, VPN na komputerze właściciela), bez rejestracji konta w etapie 1, bez nagłówków wskazujących serwis. Hotlink obrazów jak dziś (miniatury `upload.wikimedia.org`). Nie hotlinkujemy endpointu `/v1/images/{id}/thumb/`: regulamin nie mówi, że wolno.
8. **Ręczne zmiany wygrywają.** Uzupełnienie istniejących rekordów zapisuje `main_image_url` tylko gdy w Supabase jest null, rekord ma marker silnika i nie ma konfliktu `updated_at`.

## 4. Projekt techniczny

### Moduł `engine/src/openverse.ts`

- `openverseSearch(fetcher, config, query)` wywołuje `GET {ENGINE_OPENVERSE_URL}/v1/images/?q=…&license=cc0,pdm,by,by-sa&category=photograph&aspect_ratio=wide&size=large,medium&extension=jpg,jpeg,png&mature=false&page_size=20`, z `skipRobots` jak inne API i `accept: application/json`. Parsowanie defensywne, bo treść odpowiedzi to dane, nie instrukcje.
- Limity: minimalny odstęp między żądaniami (`ENGINE_OPENVERSE_MIN_INTERVAL_MS`, domyślnie 3000) i dzienny limit wywołań (`ENGINE_OPENVERSE_DAILY_CALLS`, domyślnie 100, metryka `openverse_calls`). Odpowiedź 429 albo 5xx włącza przerwę w `store` (`openverse_cooldown`, z `Retry-After` albo 1 h, dalej wykładniczo do 24 h). W czasie przerwy krok Openverse jest pomijany, a wydarzenie idzie bez zdjęcia albo z zapasu Commons. Nigdy nie wstrzymujemy przez to publikacji.
- Pamięć wyników: `remember(db, "openverse_query", key, …)` przez 30 dni, jak `image_lookup`. Tematów jest kilkadziesiąt, więc po rozruchu zapytań będzie niewiele.
- Wyłącznik: `ENGINE_OPENVERSE=off|dry_run|on`, domyślnie `off`. `dry_run` wybiera zdjęcie i zapisuje je w SQLite (metryka, podgląd w panelu), ale nie wysyła do Supabase.

### Co wyszukujemy (`openverseQueries(facts, categorySlug, city, tags)`)

1. **Miejsce**: `"<obiekt> <miasto>"` (oczyszczona nazwa obiektu jak w `chooseImage`), tylko przy zweryfikowanym obiekcie (`!facts.venueAssumed`, długość ≥ 4). Akceptacja tylko wtedy, gdy znormalizowany tytuł zdjęcia zawiera wszystkie znaczące słowa nazwy obiektu, a tytuł lub tagi zawierają miasto. Pochodzenie `openverse_venue`.
2. **Temat**: słownik w kodzie mapujący tag silnika (`event-tags.ts`) albo kategorię na angielską frazę (indeks jest głównie anglojęzyczny), np. `jazz` → „jazz concert”, `muzyka-klasyczna` → „symphony orchestra concert”, `koledy` → „choir christmas concert”, `planszowki` → „board games table”, `boze-narodzenie` + `targi` → „christmas market stalls”, `aktywnie` + „bieg” w tytule → „city marathon runners”, `szanty` → „sea shanty concert”, kategoria `teatr` → „theatre stage”, `wystawy` → „art gallery exhibition”, `warsztaty` → „craft workshop hands”, `dozynki` → „harvest festival wreath”, `kino` → „cinema screen audience”. Pierwszeństwo ma tag, potem kategoria. Pochodzenie `openverse_theme`, zawsze z `ilu=1`.

### Wybór spośród wyników

- Filtr: licencja (pkt 3.1), źródło weryfikowalne (pkt 3.2), szerokość ≥ 1000 px i proporcje 1,2–2,2, brak tagów wizerunkowych (pkt 3.4), adres `http(s)`, domena spoza `isBlockedDomain`.
- **Różnorodność**: spośród pozostałych wybór deterministyczny `hash(candidateId) mod n`. Limit użyć jednego zdjęcia: maks. 1 nadchodzące wydarzenie na miasto w tym samym tygodniu i maks. 10 nadchodzących łącznie. Dla limitu potrzebna jest migracja SQLite v9: tabela `image_uses (image_key, candidate_id, city_id, start_day)`. To tabela silnika, w Supabase nic nie dochodzi.
- Wynik `EventImage` z nowymi wartościami `origin`: `openverse_venue` | `openverse_theme`. Opcjonalne pole `illustrative: true` przechodzi do `imageUrlWithCredit` jako `ilu=1`.

### Gdzie w potoku

- `chooseImage` (`media.ts`): nowy ostatni krok po wykonawcy. Kontekst dostaje `config.openverse`, a wywołania idą w `content.enrich` (agent `content`, rola `worker`, bez klucza serwisowego, zgodnie z niezmiennikiem 4).
- Zapas: gdy Openverse jest w przerwie albo nic nie zwrócił, opcjonalne wyszukiwanie Commons po tej samej frazie (`commonsSearch`, `generator=search&gsrnamespace=6`) z tą samą weryfikacją. Osobny przełącznik `ENGINE_COMMONS_SEARCH`.
- **Uzupełnienie istniejących rekordów**: zadanie `content.image_backfill` (co 6 h, porcje po 50, najpierw poziom A i wysoki EOS) bierze nadchodzących kandydatów z `supabase_event_id`, `image IS NULL` i już wzbogaconych, a potem uruchamia tylko kroki Openverse i Commons. Po wyborze kolejkuje `publish.image_update` (Publisher), który przez `updateOwnedEvent` zmienia wyłącznie `main_image_url`, tylko gdy w Supabase jest null i bez konfliktu `updated_at`. Nie przechodzi przez `content.write`, więc nie ma ponownych zadań AI.
- Metryki: `images_openverse_venue`, `images_openverse_theme`, `openverse_calls`, `openverse_rejected_license`, `openverse_rejected_person`, `openverse_cooldowns`. W panelu `/admin/engine` stan przełącznika, wywołania dzisiaj/limit i przerwa.

### Portal (mała zmiana, poza silnikiem)

- `lib/image-credit.ts`: odczyt `ilu=1` → `illustrative: true`, etykieta źródła „Flickr” dla `flickr.com` (na etap 2).
- `components/EventVisual.tsx`: podpis „Zdjęcie poglądowe” przed atrybucją, gdy `illustrative`.
- Wzmianka o Openverse wymagana regulaminem (decyzja D3), np. „Wyszukano w Openverse” w atrybucji albo na stronie o serwisie.
- `docs/current-features.md` zaktualizować przy wdrożeniu.

### Testy (`engine/test/openverse.test.ts`, bez sieci, fiksturki syntetyczne)

Budowa zapytań z faktów i tagów; odrzucenie NC/ND, braku licencji, źródeł nieweryfikowalnych i tagów wizerunkowych; weryfikacja przez podmieniony `commonsFile`; akceptacja zdjęcia miejsca tylko przy zgodnej nazwie i mieście; rotacja i limity użyć; przerwa po 429 z `Retry-After`; limit dzienny; pamięć 30 dni (drugi przebieg bez żądań); kolejność w `chooseImage` (Openverse nigdy przed obrazem organizatora ani Wikidata); zastąpienie zdjęcia z Openverse przy odświeżeniu; `publish.image_update` nie nadpisuje istniejącego `main_image_url` ani rekordu po ręcznej zmianie; `ilu=1` w `imageUrlWithCredit` i w `parseImageCredit`.

## 5. Etapy

0. **Pomiar** (bez sieci, odczyt kopii SQLite): ile nadchodzących kandydatów nie ma zdjęcia, z podziałem na kategorie i tagi; jakie tematy i obiekty dominują. Na tej podstawie słownik tematów.
1. **Openverse + weryfikacja Commons**, `ENGINE_OPENVERSE=dry_run` przez 1–2 doby. Przegląd próbki 50 wybranych zdjęć w panelu (trafność, wizerunek). Potem `on` dla nowych wydarzeń i uzupełnienie istniejących. Pierwszy przebieg na żywo z komputera właściciela tylko po jego zgodzie i potwierdzeniu VPN (niezmiennik 16).
2. **Flickr** (po decyzji D2): weryfikacja licencji u źródła albo przez API Flickr (konto), albo przez stronę zdjęcia pobraną `Fetcherem` z poszanowaniem robots.txt. Robots.txt i oznaczenie licencji na stronie trzeba sprawdzić przy wdrożeniu. Bez weryfikacji Flickr zostaje wyłączony.
3. **Opcjonalnie Pexels** dla zdjęć poglądowych (decyzje D4 i D5).

Po wdrożeniu do zaktualizowania: niezmiennik 2 w `AGENTS.md`, `legal-policy.md` (sekcja „Grafiki”), `architecture.md`, `RUNBOOK.md` (nowe zmienne środowiskowe), `STATE.md`.

## 6. Decyzje właściciela

- **D1.** Zgoda na zdjęcia poglądowe tematów (z podpisem „Zdjęcie poglądowe”) obok zdjęć miejsc. Bez niej etap 1 obejmuje tylko zdjęcia miejsc.
- **D2.** Flickr: (a) wyłączony, (b) weryfikacja przez stronę zdjęcia, (c) konto i klucz API Flickr. Rekomendacja: (a) na start, potem (b), jeśli robots.txt pozwala.
- **D3.** Forma wzmianki o Openverse wymaganej regulaminem (w atrybucji zdjęcia czy na stronie o serwisie). Wzmianka nie zdradza automatu, ale to decyzja o publicznej treści.
- **D4.** Rejestracja w Openverse (e-mail kontaktowy) dla wyższych limitów. Rekomendacja: nie na start; najpierw anonimowo z pamięcią wyników, a rejestracja dopiero przy dławieniu, na adres niezwiązany z właścicielem.
- **D5.** Ewentualne rozszerzenie listy licencji o licencję Pexels (etap 3).
