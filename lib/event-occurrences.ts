// Phase 0 of docs/event-series-plan.md: without a series table, the same title at the same
// database location is treated as several dates of one event. Lists, the map and category
// counts show one card per group; the remaining dates travel with the card.

/** Another date of the same event, enough to render a link. */
export type EventOccurrence = {
  id: string;
  path: string;
  startDate: string;
  isAllDay: boolean;
};

/** Dates carried by a card; the list is capped, the count is not. */
export const LISTED_OCCURRENCES_LIMIT = 8;

type GroupableRecord = {
  id: string;
  title: string;
  location?: { id?: string | null } | null;
};

export function normalizeOccurrenceTitle(title: string): string {
  return title.toLocaleLowerCase("pl-PL").replaceAll("ł", "l")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

/** Group only records that share a database location and a title; never guessed names or places. */
export function occurrenceGroupKey(record: GroupableRecord): string {
  const locationId = record.location?.id;
  const title = normalizeOccurrenceTitle(record.title ?? "");
  return locationId && title ? `occurrences:${locationId}|${title}` : `event:${record.id}`;
}

export type OccurrenceGroup<T> = { representative: T; others: T[] };

/**
 * Keeps the input order of groups (the first record of a group represents it, so the caller's
 * sort decides which date is shown) and orders the remaining dates chronologically.
 */
export function groupOccurrences<T extends GroupableRecord>(records: readonly T[], startOf: (record: T) => string): OccurrenceGroup<T>[] {
  const groups = new Map<string, OccurrenceGroup<T>>();
  for (const record of records) {
    const key = occurrenceGroupKey(record);
    const group = groups.get(key);
    if (group) group.others.push(record);
    else groups.set(key, { representative: record, others: [] });
  }
  for (const group of groups.values()) {
    if (group.others.length > 1) group.others.sort((first, second) => Date.parse(startOf(first)) - Date.parse(startOf(second)));
  }
  return [...groups.values()];
}

/** "jeszcze 1 termin", "jeszcze 3 terminy", "jeszcze 12 terminów". */
export function formatMoreOccurrences(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const noun = count === 1 ? "termin" : last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? "terminy" : "terminów";
  return `jeszcze ${count} ${noun}`;
}
