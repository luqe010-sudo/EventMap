# Obrazy wydarzeń: dwa formaty i miejsca wyświetlania

Stan: 2026-12-05. Kod: `lib/event-image.ts`, `components/EventSlotImage.tsx`, `components/EventVisual.tsx`, `components/EventImageField.tsx`. Zasady praw do materiałów są w [event-media-policy.md](event-media-policy.md) i nie zmieniły się.

## Założenia

- Dwa formaty źródłowe: **poziomy 16:9** (zalecany 1600×900) i **pionowy 4:5** (zalecany 1200×1500).
- Każda inna proporcja jest przyjmowana. Obraz trafia do bliższego formatu: porównujemy logarytm proporcji, więc kwadrat jest pionowy, a 3:2 poziomy. W swoim formacie obraz jest kadrowany wokół punktu ostrości, który ustawia osoba wgrywająca.
- Można wgrać jeden obraz albo oba. Każde miejsce na stronie (slot) bierze format, który mu pasuje. Wzorem jest eBilet: każde wydarzenie ma tam osobny plik pionowy (552×736) i poziomy (656×369), rzędy na stronie głównej używają jednego albo drugiego, a strona wydarzenia przełącza plik przez `<picture>` (poziomy na telefonie, pionowy na desktopie).
- Obrazu nie przycinamy do formatu, do którego nie pasuje. W slocie drugiego formatu pokazujemy go w całości na rozmytej, powiększonej kopii samego siebie, zamiast ciemnych pasów.
- Plakat z tekstem przy krawędziach może dostać opcję „Cały obraz” (`ft=c`). Wtedy nie jest kadrowany także w swoim formacie.

## Sloty

Każda ramka obrazu na stronie ma dokładnie jeden z dwóch formatów. Proporcje ustawia `app/image-frames.css`, ładowany po arkuszach układu. Rozmiary zostają w arkuszach układu.

| Slot | Ramka | Gdzie | Bez obrazu w formacie ramki |
|---|---|---|---|
| `card` | 16:9 | karuzele (`EventCarousel` bez `featured`), podobne wydarzenia, dymek mapy | pionowy w całości na rozmyciu |
| `banner` | 16:9 | zdjęcie na stronie wydarzenia i w arkuszu wydarzenia na telefonie | pionowy w całości na rozmyciu |
| `poster` | 4:5 | karty „Polecane wydarzenia” (cała karta jest ramką, tekst na dolnej części) | poziomy w całości, w górnej części ramki, rozmycie przechodzi pod tekst |
| `thumb` | 4:5 | miniatury w wierszach list (`EventCard`), zapisane, lista przy mapie | dowolny, kadrowany wokół punktu ostrości |

`thumb` kadruje każdy obraz (poza „Cały obraz”), bo w miniaturze 104×130 px obraz w całości byłby nieczytelny. Pełny obraz jest na stronie wydarzenia. Kafle listy mapy bez obrazu (ikona kategorii) mają ten sam kształt 4:5. Okładki zastępcze (ikona kategorii, zdjęcie ilustracyjne) wypełniają ramkę każdego kształtu.

`EventVisual` przyjmuje `slot` albo `{ phone, wide }`: wtedy `EventSlotImage` przełącza plik (`<picture>`) i sposób dopasowania (CSS) od 1024 px. Nowe miejsce na obraz powinno dostać ramkę 16:9 albo 4:5 w `app/image-frames.css` i pasujący `slot`.

Obrazy zapisane bez rozmiaru, czyli z silnika i sprzed tej zmiany, są mierzone w przeglądarce po wczytaniu. Kadrujemy je tylko wtedy, gdy kadr zostawia co najmniej 90% obrazu (`MAX_UNKNOWN_CROP`). W przeciwnym razie pokazujemy je w całości na rozmyciu. Wcześniej część miejsc wymuszała `object-fit: cover` z `object-position: 50% 38%`, a część `contain` na ciemnym tle. Te reguły CSS zostały usunięte.

## Zapis bez nowej kolumny

Wszystko mieści się w `events.main_image_url`, tak jak podpis licencji z silnika (`lib/image-credit.ts`). Bazowy URL to obraz główny: poziomy, jeśli jest, w przeciwnym razie pionowy. Fragment URL (przeglądarka nie wysyła go do serwera obrazu) niesie metadane:

```
https://…/main.jpg#w=1600&h=900&fy=40&v2=https%3A%2F%2F…%2Fposter.jpg&v2w=1200&v2h=1697&v2ft=c
```

- `w`, `h`: rozmiar obrazu głównego; `fx`, `fy`: punkt ostrości w % (brak = 50); `ft=c`: cały obraz bez kadru;
- `v2`: drugi obraz (tylko http/https) z tymi samymi kluczami z przedrostkiem `v2`;
- klucze silnika `fot`, `lic`, `src`, `ilu` opisują obraz główny. Zostają przy zapisie formularza, dopóki obraz główny się nie zmieni (`image_previous`).

Kod poza `lib/event-image.ts` nie parsuje fragmentu. Zgodność: stare wartości (sam URL) działają jako obraz o nieznanym rozmiarze. Formularz bez pól `image_fields` nadal zapisuje jeden plik lub link jak dawniej. Limit 2048 znaków obowiązuje dla całej wartości. Dwa długie linki zamiast plików zwracają błąd przy polu.

**Opcja na później (wymaga zgody i migracji, niewykonana):** osobne kolumny, np. `events.image_portrait_url text` oraz rozmiary i punkty ostrości w `jsonb`. Wymagałoby to regeneracji `database.types.ts`, zmiany zapytań publicznych i silnika. Fragment URL wystarcza, dopóki obrazy nie potrzebują filtrowania w SQL.

## Formularz (krok „Grafika”)

- Dwa pola: poziome i pionowe. Każde przyjmuje plik (przeciągnięcie lub wybór, do 5 MB, JPG/PNG/WebP/GIF/AVIF) albo link.
- Obraz, którego proporcja jest bliższa drugiemu, wolnemu polu, przechodzi tam sam, z komunikatem. Plik wybrany w innym polu nie zmienia pliku pola, które zachowuje własny obraz.
- Kadr ustawia się, przeciągając obraz w ramce albo strzałkami (Shift = większy krok). Pod ramką widać rozdzielczość, procent widocznego obrazu, ostrzeżenie o małej rozdzielczości oraz przyciski „Cały obraz”, „Wyśrodkuj”, „Zmień” i „Usuń”.
- Podgląd pokazuje ramkę 16:9 (karuzele, strona wydarzenia, mapa), kartę polecanych 4:5 i miniaturę listy według tych samych reguł co `EventVisual`.
- Serwer bierze rozmiar wgranego pliku z odpowiedzi Cloudinary. Dla linku bierze rozmiar zmierzony w przeglądarce.
- Pliki z Cloudinary są dostarczane jako `f_auto,q_auto,c_limit,w_…`. Oryginał zostaje nienaruszony, a kadr robi CSS, więc punkt ostrości można zmienić później.

## Warianty na kolejne kroki (decyzja właściciela)

1. **Plakat obok faktów na stronie wydarzenia (desktop):** slot `{ phone: "banner", wide: "poster" }` i dwukolumnowe hero w `app/wide-layout.css`, jak w eBilecie, gdy wydarzenie ma obraz pionowy.
2. **Uzupełnienie rozmiarów starych obrazów:** jednorazowy skrypt mierzący obrazy i dopisujący `w`/`h` do fragmentu. Bez niego są mierzone w przeglądarce, co działa poprawnie, ale po wczytaniu może zmienić dopasowanie.
3. **Silnik:** zapisywanie `w`/`h` przy obrazach z Wikimedia, które znają rozmiar pliku (`engine/src/media.ts`).
