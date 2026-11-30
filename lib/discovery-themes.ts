import type { DiscoveryAudience, DiscoveryFeature, DiscoveryMood } from "./event-classification";
import { slugify } from "./slugify";

export const DISCOVERY_NEARBY_RADIUS_KM = 30;
export const DISCOVERY_THEME_DAYS = 30;

export type ThemePeriod = "today" | "tomorrow" | "weekend" | "next-weekend" | "rolling";

export type ThemeRule =
  | { kind: "dates" }
  | { kind: "budget"; max: number }
  | { kind: "audience"; audiences: readonly DiscoveryAudience[] }
  | { kind: "mood"; mood: DiscoveryMood }
  | { kind: "feature"; feature: DiscoveryFeature }
  | { kind: "nearby" };

type ThemeDefinition = {
  slug: string;
  label: string;
  heading: (place: string) => string;
  description: string;
  period: ThemePeriod;
  rule: ThemeRule;
  prominent?: boolean;
};

export const DISCOVERY_THEMES: readonly ThemeDefinition[] = [
  {
    slug: "dzis", label: "Dzisiaj", heading: (place) => `Co robić dziś ${place}?`,
    description: "Zobacz, co jeszcze dziś się zacznie i które wydarzenia już trwają. Sprawdź godzinę i miejsce przed wyjściem.",
    period: "today", rule: { kind: "dates" }, prominent: true,
  },
  {
    slug: "jutro", label: "Jutro", heading: (place) => `Co robić jutro ${place}?`,
    description: "Wybierz się na wydarzenie z jutrzejszego programu. Porównaj godziny rozpoczęcia i ceny przed zakupem biletów.",
    period: "tomorrow", rule: { kind: "dates" }, prominent: true,
  },
  {
    slug: "weekend", label: "W weekend", heading: (place) => `Co robić ${place} w weekend?`,
    description: "Porównaj propozycje na sobotę i niedzielę. Wydarzenia trwające przez kilka dni mają podaną datę zakończenia, jeśli jest dostępna.",
    period: "weekend", rule: { kind: "dates" }, prominent: true,
  },
  {
    slug: "za-darmo", label: "Za darmo", heading: (place) => `Darmowe wydarzenia ${place}`,
    description: "Tu znajdziesz wydarzenia z podanym bezpłatnym wstępem. Przed wyjściem sprawdź, czy trzeba się zapisać lub odebrać wejściówkę.",
    period: "rolling", rule: { kind: "budget", max: 0 }, prominent: true,
  },
  {
    slug: "z-dziecmi", label: "Z dziećmi", heading: (place) => `Gdzie wybrać się z dziećmi ${place}?`,
    description: "Wybierz spośród wydarzeń kierowanych do dzieci i rodzin. W opisie organizatora sprawdź zalecany wiek i zasady udziału opiekunów.",
    period: "rolling", rule: { kind: "audience", audiences: ["children", "family"] }, prominent: true,
  },
  {
    slug: "na-randke", label: "Na randkę", heading: (place) => `Gdzie na randkę ${place}?`,
    description: "Sprawdź wydarzenia o romantycznym charakterze. Porównaj terminy i wybierz propozycję dla dwojga.",
    period: "rolling", rule: { kind: "mood", mood: "romantic" }, prominent: true,
  },
  {
    slug: "w-okolicy", label: "W okolicy", heading: (place) => `Co się dzieje ${place} i w okolicy?`,
    description: `Zobacz wydarzenia w odległości do ${DISCOVERY_NEARBY_RADIUS_KM} km w linii prostej od centrum miasta. Na mapie łatwo porównasz miejsca przed wyjazdem.`,
    period: "rolling", rule: { kind: "nearby" }, prominent: true,
  },
  {
    slug: "nastepny-weekend", label: "W następny weekend", heading: (place) => `Co robić ${place} w następny weekend?`,
    description: "Zaplanuj kolejny weekend z wyprzedzeniem. Sprawdź, na które wydarzenia potrzebna jest rezerwacja lub bilet.",
    period: "next-weekend", rule: { kind: "dates" },
  },
  {
    slug: "gdy-pada", label: "Gdy pada", heading: (place) => `Co robić ${place}, gdy pada?`,
    description: "Wybieraj spośród wydarzeń, których opis, rodzaj lub oznaczenie wskazuje na miejsce pod dachem. Sprawdź u organizatora, czy część programu odbywa się na zewnątrz.",
    period: "rolling", rule: { kind: "mood", mood: "indoor" },
  },
  {
    slug: "w-plenerze", label: "W plenerze", heading: (place) => `Co robić na świeżym powietrzu ${place}?`,
    description: "Zobacz wydarzenia plenerowe i sprawdź u organizatora, jak pogoda wpływa na program.",
    period: "rolling", rule: { kind: "mood", mood: "outdoor" },
  },
  {
    slug: "do-50-zl", label: "Do 50 zł", heading: (place) => `Co robić ${place} do 50 zł?`,
    description: "Porównaj wydarzenia bezpłatne i z podaną ceną wstępu do 50 zł. Dostępność biletów i opłaty rezerwacyjne sprawdzisz u organizatora.",
    period: "rolling", rule: { kind: "budget", max: 50 },
  },
  {
    slug: "do-100-zl", label: "Do 100 zł", heading: (place) => `Co robić ${place} do 100 zł?`,
    description: "Porównaj wydarzenia bezpłatne i z podaną ceną wstępu do 100 zł. Dostępność biletów i opłaty rezerwacyjne sprawdzisz u organizatora.",
    period: "rolling", rule: { kind: "budget", max: 100 },
  },
  {
    slug: "z-psem", label: "Z psem", heading: (place) => `Gdzie wybrać się z psem ${place}?`,
    description: "Sprawdź wydarzenia z informacją, że możesz przyjść z psem. Organizator może wymagać smyczy lub określać dodatkowe zasady.",
    period: "rolling", rule: { kind: "feature", feature: "with-dog" },
  },
];

export type DiscoveryTheme = (typeof DISCOVERY_THEMES)[number];
export const DISCOVERY_THEME_SLUGS = DISCOVERY_THEMES.map((theme) => theme.slug);

const THEME_ALIASES = new Map([["dzisiaj", "dzis"], ["w-weekend", "weekend"], ["pod-dachem", "gdy-pada"]]);

export function findDiscoveryTheme(slug: string) {
  const canonical = THEME_ALIASES.get(slug) ?? slug;
  return DISCOVERY_THEMES.find((theme) => theme.slug === canonical);
}

export function cityDiscoveryLinks(citySlug: string) {
  return DISCOVERY_THEMES.filter((theme) => theme.prominent).map((theme) => ({
    href: `/${citySlug}/${theme.slug}`, label: theme.label, intent: theme.slug,
  }));
}

const REGION_NAMES = [
  ["dolnośląskie", "dolnośląskim"], ["kujawsko-pomorskie", "kujawsko-pomorskim"],
  ["lubelskie", "lubelskim"], ["lubuskie", "lubuskim"], ["łódzkie", "łódzkim"],
  ["małopolskie", "małopolskim"], ["mazowieckie", "mazowieckim"], ["opolskie", "opolskim"],
  ["podkarpackie", "podkarpackim"], ["podlaskie", "podlaskim"], ["pomorskie", "pomorskim"],
  ["śląskie", "śląskim"], ["świętokrzyskie", "świętokrzyskim"],
  ["warmińsko-mazurskie", "warmińsko-mazurskim"], ["wielkopolskie", "wielkopolskim"],
  ["zachodniopomorskie", "zachodniopomorskim"],
] as const;

export const DISCOVERY_REGIONS = REGION_NAMES.map(([name, locative]) => ({
  kind: "region" as const,
  slug: slugify(name),
  label: `Województwo ${name}`,
  inPlace: `w województwie ${locative}`,
  name,
}));
