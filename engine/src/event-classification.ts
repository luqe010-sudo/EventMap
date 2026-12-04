// Shared discovery rules used by the importer and by public event queries.
import { FAMILY_TAG_SLUG } from "./category-taxonomy.ts";
export type DiscoveryAudience = "solo" | "couple" | "children" | "friends" | "family" | "seniors" | "youth";
export type DiscoveryMood = "romantic" | "active" | "music" | "culture" | "party" | "educational" | "calm" | "outdoor" | "indoor";
export type DiscoveryFeature = "with-dog" | "accessible" | "day-trip" | "social" | "dance";

type DiscoveryEvidence = {
  title: string;
  categorySlug?: string | null;
  tags?: readonly string[];
  keywords?: readonly string[];
};

export type EventDiscoveryClassification = {
  audiences: ReadonlySet<DiscoveryAudience>;
  moods: ReadonlySet<DiscoveryMood>;
  features: ReadonlySet<DiscoveryFeature>;
};

type Rule<T> = { value: T; labels?: readonly string[]; title?: RegExp; exclude?: RegExp };

const ADULT_ONLY = /\b(bez dzieci|nie dla dzieci|(tylko|wylacznie) dla doroslych|wstep od 18 lat|18 plus)\b/;
const OUTSIDE = /\b(w plenerze|na swiezym powietrzu|przeniesion\w+ w plener|(koncert|kino|seans|spektakl|pokaz|warsztaty|zajecia|impreza|wystawa|festiwal) plenerow\w*|^plenerow\w+ (koncert|kino|seans|spektakl|pokaz|warsztaty|zajecia|impreza|wystawa|festiwal))\b/;
const INSIDE = /\b(pod dachem|w hali|w sali|w zamknietym pomieszczeniu|przeniesion\w+ (do sali|pod dach))\b/;

const AUDIENCE_RULES: readonly Rule<DiscoveryAudience>[] = [
  { value: "solo", labels: ["solo", "samemu", "dla singli"], title: /\b(dla singli|bez osoby towarzyszacej|nie trzeba miec pary)\b/ },
  { value: "couple", labels: ["couple", "dla par", "we dwoje", "na randke"], title: /\b(dla par|we dwoje|randka w ciemno)\b/, exclude: /\b(nie dla par|bez par)\b/ },
  { value: "children", labels: ["children", "dzieci", "dla dzieci", "z dziecmi", "dla maluchow"], title: /\b(dla dzieci|dla maluchow|dla przedszkolakow|teatrzyk dla najmlodszych)\b/, exclude: ADULT_ONLY },
  { value: "family", labels: ["family", "rodzinne", "dla rodzin", "z rodzina", "familijne"], title: /\b(dla (calych )?rodzin|rodzinne (warsztaty|zajecia)|rodzinny (piknik|festyn|spacer|koncert)|familijn\w+ (seans|spektakl))\b/, exclude: ADULT_ONLY },
  { value: "friends", labels: ["friends", "ze znajomymi", "dla grup"], title: /\b(ze znajomymi|dla grup znajomych)\b/ },
  { value: "seniors", labels: ["seniors", "seniorzy", "dla seniorow"], title: /\b(dla seniorow|klub seniora|dzien seniora)\b/, exclude: /\b(nie dla seniorow|znizka dla seniorow)\b/ },
  { value: "youth", labels: ["youth", "mlodziez", "dla mlodziezy", "dla nastolatkow"], title: /\b(dla mlodziezy|dla nastolatkow|dla dzieci i mlodziezy)\b/, exclude: ADULT_ONLY }
];

const MOOD_RULES: readonly Rule<DiscoveryMood>[] = [
  { value: "romantic", labels: ["romantic", "romantyczne", "romantycznie", "na randke", "walentynki"], title: /\b((koncert|kolacja|wieczor|bal) (walentynkow\w+|przy swiecach|dla par)|walentynkow\w+ (koncert|kolacja|wieczor|bal)|romantyczna kolacja|randka w ciemno)\b/ },
  { value: "active", labels: ["active", "aktywnie", "aktywnosc fizyczna"], title: /\b(parkrun|joga|pilates|bieg uliczny|nordic walking|wycieczka rowerowa|trening otwarty)\b/ },
  { value: "music", labels: ["music", "muzyka", "muzycznie", "koncerty"], title: /\b(koncert|recital)\b/ },
  { value: "culture", labels: ["culture", "kultura", "kulturalnie"], title: /\b(spektakl|wernisaz|seans filmowy|koncert|recital)\b/ },
  { value: "party", labels: ["party", "imprezy", "imprezowo", "klubowe"], title: /\b(dyskoteka|silent disco|impreza klubowa|potancowka)\b/ },
  { value: "educational", labels: ["educational", "edukacja", "edukacyjne", "edukacyjnie"], title: /\b(wyklad|prelekcja|warsztaty|zwiedzanie z przewodnikiem|oprowadzanie kuratorskie)\b/ },
  { value: "calm", labels: ["calm", "na spokojnie", "relaks"], title: /\b(medytacja|sesja relaksacyjna|kapiel w dzwiekach)\b/ },
  { value: "outdoor", labels: ["outdoor", "plener", "plenerowe", "na swiezym powietrzu"], title: OUTSIDE, exclude: /\b(nie w plenerze|przeniesion\w+ do sali|przeniesion\w+ pod dach)\b/ },
  { value: "indoor", labels: ["indoor", "pod dachem", "wewnatrz", "w hali"], title: INSIDE, exclude: /\b(nie pod dachem|przeniesion\w+ w plener)\b/ }
];

const FEATURE_RULES: readonly Rule<DiscoveryFeature>[] = [
  { value: "with-dog", labels: ["with dog", "dog friendly", "mozna z psem", "z psem", "psy mile widziane"], title: /\b(psy mile widziane|mozna (przyjsc )?z psem|wstep z psem dozwolony)\b/, exclude: /\b(bez psow|zakaz (wstepu z )?(psem|psami)|nie mozna (przyjsc )?z psem)\b/ },
  { value: "accessible", labels: ["wheelchair accessible", "dostepne dla wozkow"], title: /\b(dostepn\w+ dla osob na wozkach|dostosowan\w+ do osob na wozkach)\b/, exclude: /\b(niedostepn\w+|brak dostepu|bez dostepu|nieprzystosowan\w+|bez podjazdu)\b/ },
  { value: "day-trip", labels: ["day trip", "wycieczka jednodniowa", "jednodniowy wyjazd"], title: /\b(wycieczka jednodniowa|jednodniowa wycieczka|jednodniowy wyjazd)\b/ },
  { value: "social", labels: ["social", "integracja", "networking", "poznaj nowych ludzi"], title: /\b(speed dating|randka w ciemno|spotkanie integracyjne|spotkanie networkingowe|poznaj nowych ludzi)\b/ },
  { value: "dance", labels: ["dance", "potancowka", "dyskoteka", "dancing"], title: /\b(potancowka|dyskoteka|silent disco|warsztaty tanca|bal taneczny)\b/ }
];

function normalizeEvidence(value: string) {
  return value.toLowerCase().replaceAll("ł", "l").normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

const FAMILY_TAG = normalizeEvidence(FAMILY_TAG_SLUG);

function applyRules<T>(rules: readonly Rule<T>[], title: string, labels: ReadonlySet<string>, values: Set<T>) {
  for (const rule of rules) {
    if (rule.exclude?.test(title)) {
      values.delete(rule.value);
    } else if (rule.labels?.some(label => labels.has(label)) || rule.title?.test(title)) {
      values.add(rule.value);
    }
  }
}

/** Classifies published evidence. Missing evidence leaves the corresponding attribute unknown. */
export function classifyEventForDiscovery(input: DiscoveryEvidence): EventDiscoveryClassification {
  const title = normalizeEvidence(input.title.replace(/\b18\s*\+/g, "18 plus"));
  const category = normalizeEvidence(input.categorySlug ?? "");
  const labels = new Set([...(input.tags ?? []), ...(input.keywords ?? [])].map(normalizeEvidence));
  const audiences = new Set<DiscoveryAudience>();
  const moods = new Set<DiscoveryMood>();
  const features = new Set<DiscoveryFeature>();

  // The "rodzinne" category becomes the #DlaDzieci tag (docs/category-taxonomy-plan.md): both mean family.
  if (category === "rodzinne" || category === "rodzina" || labels.has(FAMILY_TAG)) audiences.add("family");
  if (category === "koncerty" || category === "koncert") moods.add("music");
  if (["kultura", "koncerty", "koncert", "teatr", "kabaret", "kabarety", "stand up", "wystawy", "kino"].includes(category)) moods.add("culture");
  if (category === "warsztaty") moods.add("educational");
  if (category === "imprezy") moods.add("party");

  applyRules(AUDIENCE_RULES, title, labels, audiences);
  applyRules(MOOD_RULES, title, labels, moods);
  applyRules(FEATURE_RULES, title, labels, features);

  if (moods.has("outdoor") && moods.has("indoor")) {
    const explicitOutdoor = OUTSIDE.test(title);
    const explicitIndoor = INSIDE.test(title);
    if (explicitOutdoor === explicitIndoor || explicitOutdoor) moods.delete("indoor");
    if (explicitOutdoor === explicitIndoor || explicitIndoor) moods.delete("outdoor");
  }
  if (moods.has("romantic")) audiences.add("couple");
  if (features.has("dance")) moods.add("active");
  if (features.has("social")) audiences.add("solo");
  return { audiences, moods, features };
}
