// Category taxonomy (docs/category-taxonomy-plan.md, approved by the owner 2026-12-04).
// A category says what kind of event it is (exactly one per event); audience, cause, season,
// place and genre are tags shown as hashtags. Shared by the engine and the website
// (lib/category-taxonomy.ts re-exports it), so this file has no imports.
//
// Every rule here works before and after the stage 1 migration: the target taxonomy is
// recognised by its new categories being present in the database catalogue.

export type CategoryDefinition = { slug: string; name: string; covers: string };

/** Target categories in display order. Kept categories keep their slugs (and URLs). */
export const TARGET_CATEGORIES: readonly CategoryDefinition[] = [
  { slug: "koncerty", name: "Koncerty", covers: "muzyka na żywo, recitale, filharmonie" },
  { slug: "festiwale", name: "Festiwale", covers: "wielodniowe, wielu wykonawców, dowolny temat" },
  { slug: "imprezy", name: "Imprezy klubowe", covers: "kluby, DJ, dyskoteki, potańcówki, bale, sylwester" },
  { slug: "teatr", name: "Teatr i spektakle", covers: "teatr, opera, balet, musical, teatrzyki dla dzieci" },
  { slug: "stand-up", name: "Stand-up i kabaret", covers: "stand-up, kabaret, impro" },
  { slug: "wystawy", name: "Wystawy i sztuka", covers: "wystawy, wernisaże, muzea, oprowadzania" },
  { slug: "kino", name: "Kino i film", covers: "seanse, kino plenerowe, przeglądy, maratony" },
  { slug: "warsztaty", name: "Warsztaty i edukacja", covers: "warsztaty, wykłady, spotkania autorskie, konkursy" },
  { slug: "sport", name: "Sport", covers: "mecze, biegi, turnieje, zawody (z wynikami)" },
  { slug: "turystyka", name: "Turystyka i rekreacja", covers: "wycieczki, spacery z przewodnikiem, rajdy, spływy (bez rywalizacji)" },
  { slug: "festyny", name: "Festyny i pikniki", covers: "dni miasta, dożynki, pikniki, odpusty, mikołajki plenerowe" },
  { slug: "targi", name: "Targi i jarmarki", covers: "targi, jarmarki, kiermasze, giełdy" },
  { slug: "kulinaria", name: "Kulinaria", covers: "food trucki, degustacje, festiwale smaków" },
  { slug: "gry", name: "Gry i konwenty", covers: "planszówki, e-sport, konwenty fantastyki" },
  { slug: "motoryzacja", name: "Motoryzacja", covers: "zloty, pokazy, rajdy samochodowe" },
  { slug: "inne", name: "Inne", covers: "tylko gdy nic nie pasuje" }
];

/** Categories added by the stage 1 migration. */
export const NEW_CATEGORY_SLUGS: readonly string[] = ["teatr", "wystawy", "kino", "warsztaty", "turystyka", "kulinaria", "gry"];

/** Parent categories: no events of their own, their page lists the children (categories.parent_id). */
export const PARENT_CATEGORIES: Readonly<Record<string, readonly string[]>> = {
  kultura: ["teatr", "wystawy", "kino", "warsztaty"]
};

/** Old slugs merged into another category by stage 1, including the old plural URL form. */
export const MERGED_CATEGORY_SLUGS: Readonly<Record<string, string>> = {
  kabaret: "stand-up",
  kabarety: "stand-up",
  mecze: "sport",
  dozynki: "festyny"
};

/** Old categories that become tags (removed by stage 4, their events tagged by stage 1). */
export const CATEGORY_TAG_SLUGS: Readonly<Record<string, string>> = {
  rodzinne: "dla-dzieci",
  charytatywne: "charytatywne"
};

/** Tag that replaces the "rodzinne" category ("Dla dzieci" in the UI). */
export const FAMILY_TAG_SLUG = "dla-dzieci";

/** Singular or variant slugs and their public (plural) URL form. */
export const CATEGORY_URL_SLUGS: Readonly<Record<string, string>> = {
  koncert: "koncerty",
  festyn: "festyny",
  "dożynki": "dozynki",
  rodzina: "rodzinne",
  festiwal: "festiwale",
  kabaret: "kabarety"
};

/** Public URL slug of a category slug (same rule on the website and in the engine). */
export function pluralCategorySlug(slug: string): string {
  const s = slug.trim().toLowerCase();
  return CATEGORY_URL_SLUGS[s] ?? s;
}

/**
 * The catalogue already holds the target taxonomy (stage 1 ran): every child of "kultura" exists.
 * A partial set (a category added by hand) keeps the old rules.
 */
export function hasTargetTaxonomy(available: ReadonlySet<string>): boolean {
  return PARENT_CATEGORIES.kultura.every(slug => available.has(slug));
}

/**
 * Categories an event may be given. Before stage 1 that is the whole catalogue. After it, parent
 * categories and the old categories that become tags are left out, even while they still exist.
 */
export function assignableCategorySlugs(available: ReadonlySet<string>): Set<string> {
  const assignable = new Set(available);
  if (!hasTargetTaxonomy(available)) return assignable;
  for (const parent of Object.keys(PARENT_CATEGORIES)) assignable.delete(parent);
  for (const old of Object.keys(CATEGORY_TAG_SLUGS)) assignable.delete(old);
  for (const old of Object.keys(MERGED_CATEGORY_SLUGS)) assignable.delete(old);
  return assignable;
}

/**
 * A remembered slug (source default, cached AI answer) as an assignable category: merged slugs
 * follow their merge, anything not assignable gives null.
 */
export function resolveAssignableCategory(slug: string | null | undefined, assignable: ReadonlySet<string>): string | null {
  if (!slug) return null;
  if (assignable.has(slug)) return slug;
  const merged = MERGED_CATEGORY_SLUGS[slug];
  return merged && assignable.has(merged) ? merged : null;
}
