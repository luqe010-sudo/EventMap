# Event Engine — opis działania (do planowania kolejnych kroków)

Stan na 30.11.2026. Opis przygotowany do wklejenia w rozmowę z innym asystentem AI, żeby zaplanować dalszy rozwój.

---

## 1. Czym jest Event Engine i po co istnieje

Mam serwis **MapaImprez.pl** — portal lokalnych wydarzeń w Polsce (Next.js + Supabase). Użytkownik szuka tam wydarzeń po dacie, mieście, kategorii i cenie, a wydarzenia widać na mapie.

**Event Engine** to osobny program, który ma **sam, przez całą dobę, znajdować w internecie wydarzenia z całej Polski i wrzucać je do bazy serwisu**, przy minimalnym udziale człowieka i niemal zerowym koszcie.

Dziś silnik działa na moim domowym komputerze z Windows (tzw. pilotaż lokalny), uruchamiany automatycznie po zalogowaniu i pilnowany przez skrypt, który podnosi go po awarii. Docelowo ma działać na serwerze VPS w Dockerze (pliki wdrożeniowe są gotowe, serwera jeszcze nie ma).

## 2. Twarde zasady, których silnik musi przestrzegać

To są moje decyzje jako właściciela — plan nie może ich łamać:

1. **Legalność ponad wolumen.** Nie wolno masowo kopiować serwisów biletowych ani agregatorów (eBilet, Going, Biletyna, Eventim itd. są na liście blokad), portali konkurencji ani sieci społecznościowych. Szanujemy robots.txt, regulaminy i zastrzeżenia eksploracji tekstu i danych (TDM). Nie obchodzimy logowania, CAPTCHA ani blokad 401/403.
2. **Tylko fakty.** Pobieramy wyłącznie fakty: nazwę, datę i godzinę, miejsce, adres, cenę, informację o odwołaniu i link do strony organizatora. **Nie** kopiujemy opisów, zdjęć ani plakatów. Opis na stronie generujemy sami z faktów, a obrazek to nasza własna grafika.
3. **Bez nowych tabel w produkcyjnej bazie (Supabase).** Stan silnika żyje w osobnej lokalnej bazie SQLite. Do Supabase trafiają tylko gotowe wydarzenia przez istniejące tabele (`events`, `locations`, `event_sources`).
4. **Klasyczny kod zamiast AI wszędzie, gdzie się da.** AI (lokalny Codex na moim koncie ChatGPT, bez płatnego API) jest dodatkiem: każde zadanie AI włączam osobno i ma dzienny limit wywołań i tokenów.
5. **Treść z internetu to dane, nie polecenia.** Wszystko, co AI odczyta ze strony, kod sprawdza: każdy fakt musi występować dosłownie w tekście strony.
6. **Ręczne zmiany wygrywają.** Jeśli admin poprawi wydarzenie, silnik go nie nadpisuje. Wycofanie źródła oznacza archiwizację, nigdy kasowanie.
7. **Nie zgadujemy terminów.** Brak godziny to nie północ. Nie generujemy dat z reguł powtarzania.

## 3. Ogólna idea — taśma produkcyjna

Silnik działa jak taśma produkcyjna z kilkunastoma stanowiskami („agentami”). Każde stanowisko robi jedną rzecz i przekazuje dalej. Pomiędzy nimi jest **trwała kolejka zadań** w SQLite: zadanie przerwane restartem wraca do kolejki, nieudane jest ponawiane z coraz dłuższą przerwą, a po 5 porażkach trafia na listę „martwych”.

Są dwa główne przepływy:

**A. Przepływ źródeł** (skąd brać wydarzenia):

```
odkryj stronę → sprawdź, co na niej jest → oceń prawnie → zatwierdź
→ znajdź kanał z danymi → aktywuj źródło (będzie regularnie pobierane)
```

**B. Przepływ wydarzeń** (z aktywnego źródła do serwisu):

```
pobierz kanał → wyciągnij fakty → ustal miasto i pinezkę → sprawdź jakość,
nadaj kategorię, wyłap duplikaty → napisz opis → opublikuj lub wyślij do moderacji
```

Silnik przyjmuje tylko **dane strukturalne**, czyli formaty maszynowe, w których data i miejsce są jednoznaczne:

- **ICS / iCalendar** — pliki kalendarza,
- **schema.org JSON-LD** — ukryte w kodzie strony opisy wydarzeń (dla Google),
- **API WordPress „The Events Calendar”** — popularna wtyczka kalendarza,
- **RSS** — tylko jako źródło linków do podstron.

Strony bez takich danych (sam HTML) normalnie są pomijane jako `no_integration`. Wyjątkiem jest odczyt przez AI, opisany niżej.

## 4. Agenci — kto co robi

Wszyscy agenci działają w jednym procesie i dzielą **6 równoległych slotów** roboczych. Kolejka ma priorytety, więc pobieranie źródeł wyprzedza odkrywanie.

| Agent | Co robi, po ludzku | Jak często |
|---|---|---|
| **Supervisor** | Pilnuje kolejki i porządku, czyści stare zadania, robi raport dzienny. | co 10 min, raport co godzinę (wysyłany po 7:00) |
| **Discovery** (odkrywanie) | Buduje rejestr stron do sprawdzenia: z Wikidata (ok. 3,5 tys. stron gmin i powiatów oraz ok. 1,4 tys. instytucji kultury) i z mojej ręcznie zebranej listy (seed). Potem **sonduje** każdą stronę: czy ma ICS, JSON-LD, RSS albo API kalendarza. | sondowanie co 15 min po 40 stron (ok. 160/h); odświeżenie Wikidata i seedu co 7 dni |
| **Legal** (zgodność prawna) | Sprawdza robots.txt, szuka w regulaminie zakazów kopiowania, sprawdza zastrzeżenie TDM i licencję. Przypisuje regułę prawną (niżej). Gdy nie umie rozstrzygnąć, tworzy „decyzję właściciela”. | po sondzie; aktywne źródła ponownie co 90 dni |
| **Integration** | Dla zatwierdzonego źródła wybiera najlepszy kanał danych (API > ICS > JSON-LD > RSS), robi próbne pobranie i, jeśli są wydarzenia, aktywuje źródło. Jeśli kanału nie ma, źródło dostaje status `no_integration`. | po zatwierdzeniu |
| **Crawler** | Pobiera kanały aktywnych źródeł. Używa nagłówków „czy coś się zmieniło” (ETag), żeby nie pobierać niepotrzebnie. **Interwał jest adaptacyjny: od 6 godzin do 7 dni** (bez zmian = rzadziej, zmiany = częściej). Pobiera też do 30 stron szczegółów wydarzeń na przebieg. Zachowuje 5 s odstępu na jeden serwer. | sprawdza co 5 min, które źródła są „do pobrania” |
| **Extraction** | Zamienia pobraną odpowiedź na „kandydatów” (pojedyncze wydarzenia z faktami), wykrywa zmiany w znanych wydarzeniach i łączy serie (np. wystawa codziennie przez miesiąc = jedno wydarzenie z datą końca). | po każdym pobraniu |
| **Geo** | Dopasowuje miasto do tabeli miast serwisu i ustala pinezkę (geokodowanie przez OpenStreetMap/Nominatim, maks. 1 zapytanie/s, z cache). Odrzuca pinezki dalej niż 35 km od miasta. Może sam dodać brakujące miasto, jeśli czekają na nie co najmniej 3 wydarzenia i Nominatim jednoznacznie je potwierdzi (maks. 30 miast na dobę). | po ekstrakcji |
| **Quality** | Waliduje i liczy **wynik jakości 0–1**, nadaje kategorię regułami, wyłapuje duplikaty między źródłami i rzeczy niebędące wydarzeniami (ogłoszenia, nabory, imprezy zamknięte, miejsca za granicą). | po geo |
| **Content** | Pisze własny opis z faktów (szablony po polsku albo AI). | po jakości |
| **Publisher** | **Jedyny agent z kluczem zapisu do bazy produkcyjnej.** Sprawdza duplikaty z tym, co już jest w Supabase, i zapisuje wydarzenie jako opublikowane albo „do moderacji”. Aktualizuje zmienione wydarzenia, obsługuje odwołania. Pilnuje dziennego limitu publikacji. | po opisie; dodatkowo przegląd co 15 min |
| **Maintenance** | Diagnozuje awarie źródeł, robi proste naprawy (ponowne sondowanie, pauza), robi kopie bazy co 6 h, zgłasza „naprawę kodu”, gdy parser przestał działać. | co godzinę |
| **Growth** | Analizuje pokrycie województw i kategorii, ustala priorytety odkrywania i zgłasza brakujące miasta. | co 12 h |
| **Finance** | Liczy koszty i alarmuje przy 80% budżetu. Budżet to 0 zł, bo nic nie kosztuje. | co godzinę |
| **AI** | Opcjonalne zadania na lokalnym Codex (niżej). | przegląd co 30 min |

## 5. Reguły prawne (kiedy źródło wolno używać)

Każde źródło przechodzi przez reguły w tej kolejności:

- **L1 — decyzja właściciela** (albo AI, jeśli włączę zadanie `decide`; wtedy reguła nazywa się `L1_ai`): ma pierwszeństwo, ale AI nie może obejść listy blokad, robots.txt ani TDM.
- **L0 — lista blokad**: serwisy biletowe, agregatory, sieci społecznościowe → zawsze blokada.
- **L2 — robots.txt** zabrania (albo jest niedostępny) → blokada.
- **L3 — regulamin zakazuje kopiowania lub jest zastrzeżenie TDM** → do decyzji.
- **L4 — otwarta licencja** (CC0, CC BY itp.) → akceptacja.
- **L6 — sektor publiczny** (gminy, powiaty, instytucje samorządowe; ustawa o ponownym wykorzystywaniu informacji) → akceptacja.
- **L5 — własny kanał organizatora** (organizator publikuje swoje wydarzenia na swojej domenie w formacie maszynowym) → akceptacja.
- **Brak podstawy** → decyzja właściciela.

Reguły L4–L6 zatwierdziłem ręcznie w panelu. Od 30.11 zadanie AI `decide` rozstrzyga otwarte decyzje o źródłach: zatwierdza tylko oficjalne strony organizatorów lub jednostek publicznych bez zakazu w regulaminie, a resztę odrzuca.

## 6. Ocena jakości i publikacja

Każdy kandydat startuje z wynikiem **1,0** i traci punkty za problemy:

- **blokujące** (wynik spada do 0): brak miejsca i adresu, miasto nierozpoznane, brak wiarygodnej pinezki w Polsce, brak kategorii, miejsce za granicą, błędna cena, już rozpoczęte, niepubliczne;
- **kary**: brak adresu −0,15; kategoria „inne” −0,2; kategoria przypisana przez AI −0,1; kategoria domyślna źródła −0,1 albo −0,2; tylko data bez godziny (dla koncertów, stand-upów itp.) −0,2; godzina 00:00 −0,25; wygląda na zajęcia lub kurs −0,2; odczytane przez AI z HTML −0,15; cena powyżej 3000 zł −0,3.

**Tryb publikacji** jest teraz ustawiony na `publish` z limitem 1000 wydarzeń na dobę. Wydarzenie publikuje się samo tylko wtedy, gdy **jednocześnie**:

1. źródło ma włączoną **autopublikację**,
2. wynik jakości wynosi **≥ 0,85**,
3. wydarzenie nie zostało odczytane przez AI z HTML (`ai_html` nigdy nie publikuje się samo).

W przeciwnym razie wydarzenie trafia do **moderacji** w panelu `/admin/review` (status `pending_review`) i czeka na człowieka.

**Autopublikacja źródła** włącza się automatycznie (co 30 min), gdy źródło ma co najmniej 5 sprawdzonych wydarzeń, zero odrzuconych przez jakość, co najmniej 60% z wynikiem ≥ 0,85 i nie jest źródłem `ai_html`. Gdy źródło dostanie autopublikację, agent `publish.promote` (co 15 min) publikuje jego wydarzenia czekające w moderacji.

## 7. Moduł AI (lokalny Codex)

Cztery zadania (plus naprawa kodu), każde włączane osobno, z limitem dziennym (obecnie do 80 wywołań i 2 mln tokenów na dobę na serwerze). Jedno wywołanie to ok. 9–22 tys. tokenów i 5–30 s.

- **`decide`** — rozstrzyga decyzje o źródłach paczkami po 25. Dziś: 20 wywołań, 339 zatwierdzonych, 161 odrzuconych.
- **`extract`** — czyta stronę bez danych strukturalnych (sam tekst) i wyciąga wydarzenia. Kod weryfikuje każdy fakt w tekście. Takie wydarzenia **zawsze idą do moderacji**. Przegląd co 30 min bierze **maks. 2 źródła** naraz. Dziś: 8 wywołań, 1 zachowane wydarzenie.
- **`categorize`** — przypisuje kategorię wydarzeniom z kategorią „inne” (na podstawie samego tytułu).
- **`describe`** — pisze opisy z faktów (bez tekstu źródła).
- **`repair`** — naprawia parser w osobnej kopii repozytorium, tylko po mojej zgodzie, bez wysyłania i bez automatycznego scalania.

## 8. Panel sterowania

`/admin/engine` w serwisie (tylko dla admina), z zakładkami: Przegląd, Decyzje, Źródła, Agenci (z widokiem „Teraz w toku”), Pokrycie, Koszty i AI, Dziennik. Można tam pauzować agentów, włączyć wyłącznik awaryjny, rozstrzygać decyzje, włączać i wyłączać zadania AI i autopublikację źródeł oraz wycofywać źródła.

## 9. Liczby — jak jest naprawdę (30.11.2026, ok. 13:45)

### Lejek źródeł (ok. 4400 zarejestrowanych stron)

| Status źródła | Liczba | Znaczenie |
|---|---|---|
| `discovered` | 2125 | jeszcze niesprawdzone (kolejka sondowania, ok. 13 h pracy) |
| `blocked` | 582 | zablokowane (lista blokad, robots, odrzucone) |
| `needs_owner` | 425 | czekają na decyzję (429 otwartych decyzji) |
| `approved` | 288 | zatwierdzone, czekają na próbę integracji |
| **`no_integration`** | **917** | **zatwierdzone prawnie, ale bez kanału danych** |
| **`active`** | **63** | **faktycznie dostarczają wydarzenia** |

**Kluczowa liczba:** z 956 prób aktywacji udało się tylko **64 (ok. 7%)**. Pozostałe 892 strony (głównie gminy, domy kultury, biblioteki) nie mają ICS, JSON-LD ani API kalendarza, tylko zwykły HTML.

### Lejek wydarzeń (kandydaci w lokalnej bazie)

| Status | Liczba |
|---|---|
| opublikowane | 337 |
| duplikaty | 236 |
| czekają na pinezkę (`needs_geo`) | 145 |
| w moderacji | 103 |
| czekają na miasto (`needs_city`) | 53 |
| odrzucone przez jakość | 35 |

### Publikacje dziennie

- 28.11: 156 nowych + 132 awansowane z moderacji (jednorazowe nadrabianie zaległości),
- 29.11: 7 (komputer spał przez większość doby),
- 30.11: 53 nowe + 46 awansowanych.

### Aktywne źródła

Z 63 aktywnych źródeł tylko ok. 20 ma autopublikację i coś publikuje. Najwięcej dają: wroclaw.pl (80), teatr.grudziadz.pl (33), filharmoniakoszalinska.pl (33), tauronarenakrakow.pl (26), kalendarzimprez.plock.eu (21), stodola.pl (20). Pozostałe ok. 42 źródła nie mają autopublikacji, często mają tylko 1–2 wydarzenia i nigdy nie dojdą do progu 5 sprawdzonych.

## 10. Dlaczego działa słabo — diagnoza

1. **Wąskie gardło to brak danych strukturalnych na stronach.** Odkrywanie i ocena prawna działają (tysiące stron), ale ok. 93% zatwierdzonych stron nie ma formatu, który silnik umie bezpiecznie czytać. Taśma jest szeroka na wejściu i bardzo wąska przed publikacją.
2. **Ścieżka AI dla zwykłych stron jest prawie zamknięta.** Tylko 2 źródła co 30 minut, a każde wydarzenie z niej i tak wymaga ręcznej moderacji. Przy 917 źródłach `no_integration` to tygodnie i masa ręcznej pracy.
3. **Publikacja jest skokowa, a nie ciągła.** Aktywne źródła pobiera się co 7–40 godzin. Po pobraniu większość wydarzeń jest już w bazie, więc wychodzą głównie aktualizacje i duplikaty. Nowe wydarzenia przybywają tylko wtedy, gdy organizator doda coś nowego albo aktywuje się nowe źródło.
4. **Małe źródła utykają w moderacji.** Próg „5 sprawdzonych wydarzeń” do autopublikacji jest nieosiągalny dla gminy, która ma 1–3 wydarzenia w kalendarzu.
5. **Problemy z lokalizacją.** 198 kandydatów czeka na pinezkę albo miasto (Nominatim słabo radzi sobie z polskimi adresami; tabela miast serwisu była mała).
6. **Wrażenie „silnik tylko odkrywa”.** Odkrywanie generuje najwięcej zadań (setki sond na godzinę), więc dominuje w widoku na żywo, choć nie blokuje pobierania (pobieranie ma wyższy priorytet).
7. **Środowisko.** Silnik działa na domowym komputerze. Uśpienie, brak sieci i restarty powodowały przerwy (to częściowo naprawiono: blokada usypiania, odkładanie zadań przy braku sieci).
8. **Drobne błędy w danych.** Część źródeł jest zarejestrowana podwójnie (np. wroclaw.pl, teatr.grudziadz.pl, zgorzelec.eu, ciechocinek.pl), co zawyża liczbę duplikatów. Jako aktywne źródło przeszło też `web.archive.org`, które nie powinno być źródłem.

## 11. Możliwe kierunki (do przemyślenia, nie zdecydowane)

- **Szersza ścieżka AI dla stron HTML:** więcej źródeł na przegląd, większe limity; autopublikacja `ai_html` dla źródeł sektora publicznego z dobrą historią (to luzuje zasadę „AI zawsze do moderacji”).
- **Niższy próg autopublikacji dla małych, oficjalnych źródeł** (np. gminy i instytucje publiczne z regułą L6: 2–3 wydarzenia zamiast 5).
- **Więcej adapterów** dla popularnych systemów stron gmin i domów kultury (popularne CMS-y samorządowe, inne wtyczki kalendarzy) — to mogłoby zamienić część `no_integration` na `active` bez AI.
- **Regionalne i miejskie kalendarze publiczne** (np. portale miast, informacja turystyczna), które zbierają wydarzenia wielu podmiotów w jednym miejscu — decyzja prawna, czy traktować je jako sektor publiczny.
- **Częstsze pobieranie** najbardziej wydajnych źródeł.
- **Lepsze geokodowanie** (normalizacja adresów, domyślne miejsca dla instytucji, własny geokoder).
- **Sprzątanie rejestru:** podwójne źródła, blokada archiwów typu web.archive.org.
- **Przeniesienie na VPS**, żeby silnik działał 24/7 niezależnie od mojego komputera.
- **Mierniki sukcesu:** ile nowych przyszłych wydarzeń dziennie, ile miast pokrytych, jaki odsetek bez moderacji.

## 12. O co proszę

Pomóż mi zaplanować kolejne kroki tak, żeby silnik **realnie dostarczał więcej nowych, poprawnych wydarzeń dziennie**, nie łamiąc zasad z punktu 2. Proszę o:

1. ocenę, które wąskie gardło ma największy wpływ i co zrobić najpierw,
2. plan w etapach (szybkie poprawki → zmiany średnie → większe przebudowy),
3. dla każdego kroku: oczekiwany efekt, ryzyko (prawne i jakościowe) i jak zmierzyć, czy zadziałało,
4. pytania, na które muszę odpowiedzieć jako właściciel, zanim ruszymy.
