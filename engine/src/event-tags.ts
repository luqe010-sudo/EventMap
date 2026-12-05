// Hashtags given by the engine (docs/category-taxonomy-plan.md, owner 2026-12-04: "przystosuj
// Event Engine do tagowania wydarzeń", then "dopisz" for the 56 tags of the expansion). Deterministic
// rules on facts (title, the source's keywords, age limit, category, start month) — no language model.
// The engine never creates tags: it picks only from the admin's list in Supabase (`tags`), and only
// adds rows to `event_tags`, never removes one.
//
// The 80 tag slugs and their display order are the site's (lib/event-tags.ts TAG_DEFINITIONS). The
// rules for the 56 expansion tags are those of docs/hashtags-expansion-proposal.sql (tested on 2 991
// published events), written for normalizeText() output: lower case, no Polish letters, words
// separated by single spaces.

import { type EventFacts, normalizeText } from "./facts.ts";
import { MATCH_TITLE } from "./quality.ts";

/** Bump when the rules change: the backfill (publish.tag_backfill) then runs once more over our records. */
export const ENGINE_TAG_RULES_VERSION = 2;

/** Same limit as the organiser's form (lib/tag-editor.ts) — a card shows 2–3, the page all. */
export const ENGINE_MAX_TAGS = 5;

type TagRule = {
  slug: string;
  re: RegExp;
  exclude?: RegExp;
  /** Only in these categories. */
  categories?: readonly string[];
  /** Never in these categories (the tag would repeat the category). */
  excludeCategories?: readonly string[];
  /** Start month (1–12, Europe/Warsaw): an occasion word means something else out of season. */
  months?: readonly number[];
  /** Also read the organiser's description (working data, never published): access information lives there. */
  fullText?: boolean;
};

/** "Tylko dla dorosłych", "18+", "od 16 lat": no audience tag for children or families. */
const ADULT_ONLY = /\b(bez dzieci|nie dla dzieci|(tylko|wylacznie) dla doroslych|dla doroslych|18 plus|od 1[6-8] (lat|roku zycia)|erotyk|striptiz)\b/;

/** "Teatrzyk A'la Kabaret" is a cabaret, not a children's show. */
const NOT_FOR_CHILDREN = new RegExp(`${ADULT_ONLY.source}|\\bkabaret`);

/**
 * Rules in the site's display order (groups: audience, occasion, form, music, interest, activity,
 * character, access). Genre and topic rules read the title and the source's own keywords only — never
 * the venue name ("Jazz Club", "Filharmonia", "Dom Muzyki i Tańca" host everything).
 */
const RULES: readonly TagRule[] = [
  // Dla kogo
  { slug: "dla-dzieci", re: /\b(dla dzieci|dla (najmlodszych|maluchow|malucha|przedszkolakow|dzieciakow)|dzieci(ecy|ece|ecym|ecego|ecej|aki)\b|teatrzyk|bajk|bajecz|childrensevent|kids\b|mali (odkrywcy|artysci)|dzieci i (rodzicow|rodzin|opiekunow)|z dziecmi)/, exclude: NOT_FOR_CHILDREN },
  { slug: "dla-maluchow", re: /\b(maluchow|dla maluch|maluszk|niemowl|dla najmlodszych|bobas|brzdac|0 3 lat|do (lat )?(3|trzech) lat|do trzeciego roku)/, exclude: NOT_FOR_CHILDREN },
  // "Rodzinne rewolucje" is a comedy title: the adjective counts only next to an activity.
  { slug: "rodzinne", re: /\b(dla (calych )?rodzin|dla calej rodziny|z rodzina|familijn|family\b|rodzinn\w* (warsztat|zajec|zwiedzan|spacer|piknik|festyn|koncert|atrakcj|niedziel|sobot|gr[ay]\b|kino|seans|poranek|wycieczk|bieg|rajd|turniej|zabaw|animacj|wieczor|spotkan|mikolajk|dzien|swieto|koledowan|spektakl|teatrzyk|przedstawien|film|bal\b)|(warsztat|zajec|zwiedzani|spacer|piknik|festyn|koncert|kino|seans|poranek|zabaw|spotkani|niedziel|sobot)\w* rodzinn)/, exclude: ADULT_ONLY },
  { slug: "dla-mlodziezy", re: /\b(dla mlodziezy|dla nastolatkow|nastolat|dla dzieci i mlodziezy|teen|mlodziezow\w* (warsztat|spotkan|turniej|konkurs|dyskotek))/, exclude: /\b(dla doroslych|18 plus)\b/ },
  { slug: "dla-studentow", re: /\b(dla student|impreza studencka|juwenali|studenck\w* (impreza|festiwal|teatr|klub|przegl|noc|prac)|prac\w* studenck)/ },
  { slug: "dla-doroslych", re: /\b(dla doroslych|(tylko|wylacznie) dla doros|18 plus|od 18 (lat|roku))/ },
  { slug: "dla-seniorow", re: /\b(dla seniorow|senioral|(klub|dzien|dni|swiet|tydzien|akademi)\w* senior|60 plus|uniwersytet\w* trzeciego wieku|utw\b)/, exclude: /\b(znizk\w* dla seniorow|bilet\w* (senior|dla seniorow))\b/ },
  { slug: "dla-par", re: /\b(dla par\b|dla zakochanych|we dwoje)/ },
  { slug: "dla-singli", re: /\b(dla singli|singles\b|speed ?dating|randk\w* w ciemno)/ },
  { slug: "z-psem", re: /\b(z psem|z psami|z pupil|psy mile widziane|dogtrekking|canicross|psi (piknik|spacer|bieg)|dla psow\b|dog friendly|psiak)/, exclude: /\b(bez psow|zakaz (wstepu z )?(psem|psami))\b/ },
  // Okazje i cel
  { slug: "charytatywne", re: /\b(charytatywn|dobroczynn|wosp|wielk\w* orkiestr\w* swiatecznej pomocy|na rzecz (chor|hospicj|fundacj|schronisk|potrzebuj|podopieczn|dzieci|leczenia|ukrainy)|zbiork\w* (pieniedzy|funduszy|na leczenie)|licytacj|aukcj\w* (charytatywn|na rzecz)|pomagamy|dla (hospicjum|schroniska))/ },
  { slug: "wosp", re: /\b(wosp\b|wielk\w* orkiestr\w* swiateczn|final\w* orkiestr)/ },
  { slug: "ferie-zimowe", re: /\b(feri(e|i|ach|om)\b|zima w miesc|zimow\w* (zaj|warsztat|akcj|polkol)|polkoloni\w* zimow)/, months: [1, 2, 3] },
  { slug: "walentynki", re: /\b(walentynk|valentine|dzien zakochanych)/, months: [1, 2] },
  { slug: "dzien-kobiet", re: /\b(dzien kobiet|dnia kobiet|8 marca|swiet\w* kobiet)/, months: [2, 3] },
  { slug: "wielkanoc", re: /\b(wielkanoc|pisank|smigus|lany poniedzia|rzezuch|rekawk|emaus|kraszank|swieconk|niedziel\w* palmow|swiateczn)/, months: [3, 4] },
  { slug: "noc-muzeow", re: /\bnoc\w* muzeow/, months: [5, 6] },
  { slug: "dzien-matki", re: /\b(dzien matki|dnia matki|dzien mamy|dnia mamy|dla mamy\b)/, months: [5] },
  { slug: "dzien-dziecka", re: /\b(dzien dziecka|dnia dziecka|dzien dzieci\b|childrens? day|children s day)/, months: [5, 6] },
  { slug: "dzien-ojca", re: /\b(dzien ojca|dnia ojca|dla taty|dla tat\b|dzien taty)/, months: [6] },
  { slug: "wakacje", re: /\b(wakac|lato w miesc|polkoloni\w* (letni|wakac)|kolonie\b|letni\w* (zaj|warsztat|akcj|polkol|kino))/, months: [6, 7, 8, 9] },
  { slug: "dni-miasta", re: /\b(dni (miasta|gminy|wsi|osiedla|powiatu|ziemi)|swiet\w* (miasta|gminy|wsi|ziemi)|urodzin\w* miasta)/ },
  { slug: "dozynki", re: /\b(dozynk|swiet\w* plonow)/ },
  { slug: "halloween", re: /\b(halloween|helolin|noc\w* (duchow|potworow|strachow|wiedzm)|dyniobrani|dyniow\w* (festiwal|piknik|warsztat))/, months: [10, 11] },
  { slug: "swieto-niepodleglosci", re: /\b(niepodlegl|11 listopada|11 11\b)/, months: [10, 11] },
  { slug: "andrzejki", re: /\b(andrzejk|wrozb|lani\w* wosku)/, months: [11, 12] },
  { slug: "boze-narodzenie", re: /\b(bozonarodzen|wigili|jaselk|szopk|betlejem|swiateczn|gwiazdk|christmas|xmas|choink|adwent|advent|oplat(ek|k)|koledowan)/, months: [11, 12, 1] },
  // Forma w połączonej kategorii (stand-up i kabaret, sport)
  { slug: "kabaret", re: /\bkabaret/ },
  { slug: "mecze", re: MATCH_TITLE, categories: ["sport", "mecze"] },
  // Muzyka
  { slug: "jazz", re: /\b(jazz|dzez|swing\b|bebop|big band)/ },
  { slug: "blues", re: /\bblues/ },
  { slug: "rock", re: /\b(rock\b|rockow|rock n roll|punk\b|punkow|punk rock|grunge|hard rock)/ },
  { slug: "metal", re: /\b(metal\b|metalow|heavy metal|thrash|death metal|black metal|metalcore|deathcore)/ },
  { slug: "rap", re: /\b(rap\b|raper|raperk|rapow|hip ?hop|hiphop)/ },
  { slug: "muzyka-klasyczna", re: /\b(symfoni|filharmoni\w* (koncert|orkiestr|dzieciom)|orkiestr\w* (symfoniczn|kameraln|filharmoni)|muzyk\w* kameraln|kwartet\w* smyczk|recital\w* (fortepian|skrzypcow|organow|wiolonczel|piesni)|koncert\w* (organow|fortepianow|skrzypcow|symfoniczn|kameraln|filharmoni)|muzyk\w* (klasyczn|dawn|baroko|barokow)|wiolonczel|chopin|mozart|beethoven|vivaldi|schubert|bach\b|czajkowsk|moniuszk|szymanowsk|chor\w* (kameraln|filharmoni))/,
    // Symphonic covers and light-music galas are not classical music.
    exclude: /\b(muzyk\w* (rozrywkow|filmow)|symfonicznie|przeboj|rock|pop\b|queen|abba|metallica|disney)/ },
  { slug: "muzyka-filmowa", re: /\b(muzyk\w* (filmow|z film)|film music|hans zimmer|ennio morricone|kilar\b|john williams|soundtracks?\b)/ },
  { slug: "disco-polo", re: /\bdisco ?polo\b/ },
  { slug: "elektronika", re: /\b(techno|(deep|tech|disco|acid) house|house music|muzyk\w* (house|elektroniczn)|trance\b|drum (and |n )?bass|dnb\b|edm\b|rave\b|elektroniczn\w* (impreza|set|brzmien)|electronic music)/ },
  { slug: "folk", re: /\b(folk(\b|ow)|kapel\w* ludow|zespol\w* (ludow|piesni i tanca|folklorystyczn)|muzyk\w* ludow|piesn\w* ludow|goralsk\w* (muzyk|kapel))/ },
  { slug: "szanty", re: /\bszant/ },
  { slug: "koledy", re: /\b(koled|pastoralk)/ },
  // A concert is live music by definition: the tag would repeat the category.
  { slug: "muzyka-na-zywo", re: /\b(muzyk\w* na zywo|live music|zagra na zywo|graja na zywo|koncert\w* na zywo)/, excludeCategories: ["koncerty"] },
  // Zainteresowania
  { slug: "food-trucki", re: /\b(food ?truck|foodtruck|street ?food)/ },
  { slug: "kuchnia-regionalna", re: /\b(kuchni\w* (regionaln|polsk|ludow|tradycyjn|staropolsk|slask|kaszubsk|goralsk|podlask)|potraw\w* (regionaln|tradycyjn)|produkt\w* (regionaln|lokaln)|pierog|smak\w* (regionu|tradycji|regionaln)|kulinarn\w* (dziedzictw|tradycj))/ },
  { slug: "degustacje", re: /\b(degustac|tasting|winobrani|winograni|festiwal\w* (win|piw|whisk|kaw|czekolad|serow)|whiske?y|piw\w* kraftow|craft beer|wina\b|mlodego wina)/ },
  { slug: "rekodzielo", re: /\b(rekodziel|handmade|hand made|ceramik|ceramicz|garncar|haft|szydelk|makram|decoupage|rzemiosl|rzemieslnicz|wikliniar|bizuteri\w* (handmade|reczn)|filcowan|pajak\w* ludow)/ },
  { slug: "folklor", re: /\b(folklor|obrzed|tradycj\w* ludow|sztuk\w* ludow|zespol\w* (piesni i tanca|folklorystyczn|regionaln)|kapel\w* ludow|stroj\w* ludow|wycinank|pisank|kultur\w* ludow|wierzeni\w* ludow|kol\w* gospodyn|pajak\w* ludow)/ },
  { slug: "historia", re: /\b((konkurs|wyklad|spacer|lekcj|rajd|gr[aey]|wyjazd|piknik|spotkani|prelekcj|festiwal|inscenizac)\w* (edukacyjno )?historyczn|edukacyjno historyczn|histori\w* (miasta|regionu|wsi|ziemi)|lekcj\w* histori|wyklad\w* histor|dziedzictw|sredniowiecz|patriotyczn|powstan\w* (warszawsk|wielkopolsk|styczniow|listopadow|slask)|rocznic\w* (bitwy|powstania|wybuchu))/ },
  { slug: "rekonstrukcje", re: /\b(rekonstrukc\w* (historyczn|bitw|walk)|rekonstruktor|grup\w* rekonstrukc|inscenizac\w* (historyczn|bitw)|piknik\w* (historyczn|militarn|wojskow)|militar)/ },
  { slug: "ksiazki", re: /\b(ksiazk|literac|literatur|spotkani\w* autorsk|wieczor\w* autorsk|poezj|poetyck|poet|pisar|glosne czytanie|czytani\w* (ksi|bajek|dzieciom)|kryminal|reportaz|premier\w* ksi|dkk\b)/ },
  { slug: "fotografia", re: /\b(fotograf|photo|fotoreporta|wystaw\w* zdj|fotokonkurs|talbotypi|camera obscura)/ },
  { slug: "taniec", re: /\b(tanca\b|tancz|taniec|tancow|potanc|dancing|tango|salsa|bachat|zumb|balet|milong|flamenco|breakdance|line dance|bal\b|roztancz)/ },
  { slug: "moda", re: /\b(mod[ay]\b|fashion|pokaz\w* mod|projektan|vintage|second ?hand|wymian\w* (ubra|ciuch)|szafing|stylizac)/ },
  { slug: "nauka", re: /\b(naukow|festiwal\w* nauki|noc\w* naukowc|eksperyment\w* (naukow|chemiczn|fizyczn|dla dzieci)|pokaz\w* (naukow|eksperyment|chemiczn|fizyczn)|astronom|planetari|obserwatori|robotyk|chemi[ai]\b|fizyk[ai]\b|popularnonaukow|centrum nauki|kosmos|kosmiczn)/ },
  { slug: "technologia", re: /\b(nowe technologie|nowych technologii|nowoczesn\w* technolog|technologi\w* (cyfrow|informacyjn)|sztuczn\w* inteligenc|ai\b|programowani|kodowani|startup|start up|hackathon|hakaton|druk\w* 3d|drukark\w* 3d|wirtualn\w* rzeczywisto|vr\b|robotyk|robot\b|robotow\b|robotami\b|dron|cyberbezpiecze|lego (education|robot|mindstorms|spike))/ },
  { slug: "ekologia", re: /\b(eko\b|ekolog|recykl|zero ?waste|zmian\w* klimat|kryzys\w* klimat|przyrodnicz|sprzatani\w* (swiata|las|rzek|park|gor|plaz)|sadzeni\w* drzew|wymian\w* roslin|ochron\w* (przyrody|srodowiska|klimatu|ptak)|bioroznorodno)/ },
  { slug: "zwierzeta", re: /\b(zwierz[ea](t|k|m|\b)|zoo\b|zoolog|psiak|psow\b|kotow\b|koni\b|konie\b|jezdzieck|hipik|hipoterap|ptakow|ptaki\b|ornitolog|schronisk\w* (dla zwierz|dla ps|dla kot)|w schronisku|alpak|wystaw\w* golebi|terrary|akwary|dinozaur|egzotyczn\w* zwierz)/ },
  { slug: "podroze", re: /\b(podroznik|podroznicz|slajdowisk|festiwal\w* podr|z plecakiem|travel)/ },
  { slug: "planszowki", re: /\b(planszow|gier planszow|board ?game|planszomani)/ },
  { slug: "gaming", re: /\b(gaming|gamer|e ?sport|gier wideo|gry wideo|gry komputer|gier komputer|konsol(a|e|i|ach)\b|playstation|xbox|nintendo|retro ?gam|minecraft|fortnite|league of legends|counter strike|lan party)/ },
  { slug: "fantastyka", re: /\b(fantasy|fantastyk|sci ?fi|science fiction|star wars|gwiezdn\w* wojn|tolkien|harry potter|harrego pottera|wiedzmin|larp|konwent\w* (fantast|mang|anime|gier|gry|popkult|komiks)|cosplay|dungeons|rpg\b)/ },
  { slug: "anime", re: /\b(anime|manga|mangi\b|k ?pop\b|j ?pop\b|cosplay|kultur\w* japonsk|japonsk\w* (festiwal|dzien|kultur)|otaku)/ },
  { slug: "motocykle", re: /\b(motocykl|moto ?(piknik|zlot|show|serce)|harley|motocross|chopper|zlot\w* motor)/ },
  // Aktywność
  { slug: "aktywnie", re: /\b(bieg(?!l|un)|run\b|parkrun|nordic|rower|kolarsk|trekking|wspinacz|wspinan|jog[ai]\b|yog[ai]\b|fitness|zumb|crossfit|triathlon|duathlon|splyw|kajak|narciar|lyzw|lodowisk|parkour|morsowani|rolk|wrotk|na orientacj|marszobieg|pilates|trening\w* (otwart|dla)|zajecia sportow|sportow\w* (piknik|dzien|zaj))/ },
  { slug: "na-wodzie", re: /\b(splyw|kajak|zegl|regat|rejs\w* (statk|lodzi|po\b|wycieczk)|wycieczk\w* (statk|lodzi)|lod(ka|ki|kach|kami|ek|ke)\b|statk(iem|u|i)\b|sup\b|paddle|windsurf|kitesurf|wakeboard|nurkow|motorowk|morsowani|smocz\w* lod|dragon boat)/ },
  { slug: "zwiedzanie", re: /\b(zwiedzani|zwiedzamy|oprowadzani|spacer\w* (z przewodnik|tematyczn|histor|architekton|kuratorsk|miejsk)|z przewodnikiem|przewodnik\w* po\b|wycieczk\w* (po\b|z przewodnik|piesz|rowerow|autokar)|dzien otwart|dni otwart|drzwi otwart|noc\w* muze|tras\w* (turystyczn|zwiedzan))/ },
  { slug: "dni-otwarte", re: /\b(dzien otwart|dni otwart|drzwi otwart|open day|otwart\w* (dzien|drzwi))/ },
  { slug: "gry-terenowe", re: /\b(gr[aey] (terenow|miejsk|plenerow)|gier (terenow|miejsk)|questing|quest\b|podchod|geocach|escape ?room|poszukiwani\w* skarb|na orientacj)/ },
  { slug: "edukacyjne", re: /\b(edukacyjn|lekcj|zajecia edukac|wyklad|prelekcj|popularnonaukow|dla szkol|dla przedszkol|warsztat\w* edukac|konkurs wiedzy|olimpiad)/ },
  { slug: "relaks", re: /\b(relaks|relax|chill|odprez|medytac|mindful|kapiel\w* (w dzwi|gong|dzwi)|gong|mis\w* tybet|dzwiek\w* mis|saun|spa\b|wyciszeni)/ },
  { slug: "zdrowie", re: /\b(zdrowi[ae]\b|zdrowy|zdrowe|zdrowego|wellness|profilaktyk|badani\w* (bezp|profil|przesiew)|mammogra|krwiodaw|oddaj krew|jog[ai]\b|yog[ai]\b|pilates|dietety|odzywiani|pierwsz\w* pomoc|ratownictw\w* (medycz|przedmedycz)|psycholog|dzien pacjenta)/ },
  { slug: "networking", re: /\b(networking|meetup|meet up|spotkani\w* (biznes|przedsiebiorc|branzow)|biznes|business\b|forum gospodarcz|konferencj\w* (biznes|branz|kobiet)|przedsiebiorczo)/ },
  // Charakter
  { slug: "plener", re: /\b(plener|na swiezym powietrzu|open ?air|pod chmurk|pod golym niebem|piknik|w parku|na plazy|splyw|kajak|dogtrekking|nordic walking|rajd (piesz|rowerow))/, exclude: /\b(nie w plenerze|przeniesion\w* (do sali|pod dach)|park\w* (wodn|trampolin|technologiczn|naukow|rozrywki)|aquapark)/ },
  { slug: "pod-dachem", re: /\b(pod dachem|w hali\b|w zamknietym pomieszczeniu|przeniesion\w* (do sali|pod dach))/ },
  { slug: "kameralne", re: /\b(kameraln\w* (koncert|wiecz|spektakl|recital|spotkani|atmosfer|klimat|wydarzeni|wyst)|(koncert|wieczor|spektakl|recital|spotkanie)\w* kameraln)/ },
  { slug: "lokalne", re: /\b(kol\w* gospodyn|kgw\b|solectw|osiedlow|odpust|festyn\w* (parafialn|wiejsk|solec|osiedlow)|dni wsi|swiet\w* wsi|sasiedzk)/ },
  { slug: "integracyjne", re: /\b(integracyjn\w* (spotkani|piknik|impreza|zabaw|festyn|wydarzeni|warsztat|bieg|turniej)|(spotkanie|piknik|impreza|zabawa|festyn)\w* integracyjn|integracja (sasiedzk|miedzypokoleniow))/ },
  { slug: "cykliczne", re: /\b(cykliczn|w ramach cyklu|co tydzien|co miesiac|\d+ edycj|[ivxlc]{2,} edycj|edycj[ai] (festiwal|przegl|koncert|biegu|turniej))/ },
  // Dostępność (the organiser's description too, and the facts read from the event page)
  { slug: "zapisy", re: /\b(zapisy|zapisow|obowiazkow\w* (zapis|rejestrac|rezerwac)|wymagan\w* (zapis|rejestrac|rezerwac)|liczba miejsc (jest )?ograniczon|ilosc miejsc (jest )?ograniczon|decyduje kolejnosc zgloszen|zgloszenia (przyjmujemy|pod numer|przez formularz))/, fullText: true },
  { slug: "bez-barier", re: /\b(jezyk\w* migow|pjm\b|tlumacz\w* (na )?(polski )?(jezyk\w* )?migow|audiodeskrypc|petl\w* indukcyjn|dla osob (gluchych|niesl|niewidom|slabowidz)|dostepn\w* dla osob (z niepelnosprawn|na wozkach)|bez barier|relaxed performance|spektakl\w* wyciszon|neuroroznorodn|przyjazn\w* (osobom )?(w spektrum|autyzm|sensoryczn))/, fullText: true }
];

/**
 * Street names and venues that look like topics, cut before matching (as in the expansion SQL):
 * "al. Niepodległości" is no #ŚwiętoNiepodległości, "Dom Muzyki i Tańca" no #Taniec.
 */
const STREET = /(^|[\s(])(ul\.|al\.|aleja\b|alei\b|aleje\b|pl\.|plac\b|placu\b|os\.|osiedle\b|osiedlu\b|rondo\b|ronda\b|skwer\b)\s*[^,.;:()|–—-]*/giu;
const TOPIC_VENUE = /\b(dom\w* muzyki i tanca|teatr\w* ludow\w*|uniwersytet\w* ludow\w*|piwnic\w* pod baranami|stary browar|muze\w* literack\w*|zwierzyniec\w*|gospodarstw\w* zwierz\w*|folwark\w* zwierz\w*)\b/g;

function matchText(parts: ReadonlyArray<string | null | undefined>): string {
  const raw = parts.filter(Boolean).join(" ").replace(/\b18\s*\+|\+\s*18\b/g, "18 plus").replace(STREET, "$1 ");
  return ` ${normalizeText(raw).replace(TOPIC_VENUE, " ")} `;
}

const WARSAW_MONTH = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", month: "numeric" });

/** Range of the age limit ("3–6 lat" → 3..6); null when there is no closed range. */
function ageRange(ageLimit: string | null | undefined): { lower: number; upper: number } | null {
  const match = /(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*(lat|r\.|roku)/i.exec(ageLimit ?? "");
  if (!match) return null;
  const lower = Number(match[1]);
  const upper = Number(match[2]);
  return upper >= lower ? { lower, upper } : null;
}

/** Minimal age ("od 16 lat", "16+") from the age limit; null when absent. */
function minimalAge(ageLimit: string | null | undefined): number | null {
  // "od 18 miesięcy" is a toddler, not an adult: the unit must be years.
  const match = /(?:od\s*(\d{1,2})\s*(?:lat|roku|r\.|\+)|(\d{1,2})\s*\+)/i.exec(ageLimit ?? "");
  return match ? Number(match[1] ?? match[2]) : null;
}

export type TagInput = Pick<EventFacts, "title" | "keywords"> & { startAt?: string | null; details?: EventFacts["details"]; categorySlug?: string | null };

/**
 * Tag slugs for an event, in display order, at most ENGINE_MAX_TAGS. Only slugs in `available`
 * (the tags table) are returned. Audience never comes from the venue or source alone.
 */
export function suggestTags(input: TagInput, available: ReadonlySet<string>): string[] {
  if (!available.size) return [];
  const details = input.details;
  const ageLimit = details?.ageLimit ?? null;
  const labelled = `${matchText([input.title, ...(input.keywords ?? [])])}${normalizeText(ageLimit ?? "")} `;
  // Sources label audiences: "dla dorosłych" next to "dla dzieci" means everyone, not adults only — the label is dropped.
  const mixedAudience = /\bdla dzieci\b/.test(labelled) && /\bdla doroslych\b/.test(labelled) && !/\b(tylko|wylacznie) dla doros/.test(labelled);
  const text = mixedAudience ? labelled.replace(/\bdla doroslych\b/g, " ") : labelled;
  // Access tags also read the organiser's description: "obowiązują zapisy", "tłumaczenie na PJM".
  const fullText = `${text}${matchText([details?.sourceText])}`;
  const category = input.categorySlug ?? null;
  const start = input.startAt ? Date.parse(input.startAt) : Number.NaN;
  const month = Number.isFinite(start) ? Number(WARSAW_MONTH.format(start)) : null;
  const minAge = minimalAge(ageLimit) ?? 0;
  const range = ageRange(ageLimit);
  const adult = ADULT_ONLY.test(text) || minAge >= 16 || (range?.lower ?? 0) >= 18;
  const picked = new Set<string>();
  for (const rule of RULES) {
    if (rule.categories && !(category && rule.categories.includes(category))) continue;
    if (rule.excludeCategories && category && rule.excludeCategories.includes(category)) continue;
    if (rule.months && !(month && rule.months.includes(month))) continue;
    const subject = rule.fullText ? fullText : text;
    if (rule.exclude?.test(subject)) continue;
    if (rule.re.test(subject)) picked.add(rule.slug);
  }
  // Facts from the event page.
  if (range && !adult) {
    if (range.upper <= 3) picked.add("dla-maluchow");
    if (range.upper <= 12) picked.add("dla-dzieci");
    else if (range.lower >= 12 && range.upper <= 19) picked.add("dla-mlodziezy");
  }
  if (minAge >= 18 || (range?.lower ?? 0) >= 18) picked.add("dla-doroslych");
  if (details?.registrationRequired) picked.add("zapisy");
  if (details?.signLanguage) picked.add("bez-barier");
  if (adult) for (const slug of ["dla-dzieci", "dla-maluchow", "rodzinne"]) picked.delete(slug);
  // A WOŚP event is a charity event.
  if (picked.has("wosp")) picked.add("charytatywne");
  // Contradictory place signals: keep neither.
  if (picked.has("plener") && picked.has("pod-dachem")) { picked.delete("plener"); picked.delete("pod-dachem"); }
  const ordered = RULES.map(rule => rule.slug).filter((slug, index, all) => all.indexOf(slug) === index && picked.has(slug) && available.has(slug));
  return ordered.slice(0, ENGINE_MAX_TAGS);
}
