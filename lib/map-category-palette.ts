/**
 * Map pin colours by category slug ("Mapa — zasady"): light tones that keep a dark icon
 * readable on the dark map. The database colour stays in use everywhere else on the site.
 */
const MAP_CATEGORY_COLORS: Record<string, string> = {
  koncerty: "#b79cff",
  festiwale: "#b79cff",
  kultura: "#3dd9c1",
  teatr: "#f5a3ff",
  wystawy: "#3dd9c1",
  kino: "#ff9f9f",
  warsztaty: "#8fe3ff",
  turystyka: "#8bdc6a",
  kulinaria: "#f7c873",
  gry: "#a8b5ff",
  rodzinne: "#ff9ecf",
  dzieci: "#ff9ecf",
  targi: "#ffd24a",
  sport: "#6cb4ff",
  mecze: "#6cb4ff",
  "stand-up": "#b5e655",
  standup: "#b5e655",
  kabaret: "#b5e655",
  kabarety: "#b5e655",
  imprezy: "#ff7eb8",
  festyny: "#ffb86b",
  charytatywne: "#5fe08e",
  motoryzacja: "#9db8d6",
  dozynki: "#e8c27a",
  inne: "#b3becb"
};

const FALLBACK_PIN_COLOR = "#b3becb";

/** Pin colour for a category: the map palette, or the database colour lightened for a dark icon. */
export function mapPinColor(categorySlug: string | null | undefined, databaseColor?: string | null) {
  const known = categorySlug ? MAP_CATEGORY_COLORS[categorySlug.trim().toLowerCase()] : undefined;
  if (known) return known;
  const color = databaseColor?.trim();
  if (!color || !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(color)) return FALLBACK_PIN_COLOR;
  return mixHex(color.toLowerCase(), "#ffffff", 0.45);
}

export function mixHex(color: string, target: string, amount: number) {
  const parse = (value: string) => {
    const hex = value.slice(1);
    const full = hex.length === 3 ? hex.split("").map((char) => char + char).join("") : hex;
    return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16));
  };
  const from = parse(color);
  const to = parse(target);
  return `#${from.map((value, index) => Math.round(value + (to[index] - value) * amount).toString(16).padStart(2, "0")).join("")}`;
}
