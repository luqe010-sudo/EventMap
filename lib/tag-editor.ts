// Hashtag picker of the admin and organizer event forms, and the admin tag list
// (docs/category-taxonomy-plan.md, stage 3 item 7). Pure helpers: no Supabase, safe in tests
// and in client components.
import { EventValidationError } from "@/lib/event-editor-validation";
import { slugify } from "@/lib/slugify";

/** An organizer picks at most this many tags per event (the admin has no limit). */
export const MAX_ORGANIZER_EVENT_TAGS = 5;

/** Checkbox name of the picker; one value per selected tag id. */
export const EVENT_TAG_FIELD = "tag_ids";

/**
 * Sent only when the picker was rendered with the tag list. Without it the save leaves the
 * event's tags alone, so a form that could not load tags never wipes them.
 */
export const EVENT_TAG_MARKER = "tags_submitted";

export const TAG_NAME_MAX_LENGTH = 60;
export const TAG_SLUG_MAX_LENGTH = 60;

export type EventTagOption = { id: string; name: string; slug: string };
export type EventTagGroup = { key: string; label: string; tags: EventTagOption[] };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The slug pattern tag pages and filters accept (lib/event-tags.ts parseTagFilterSlug). */
const TAG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Tag ids picked in an event form. Null when the picker was not submitted (keep saved tags).
 * Throws EventValidationError for a malformed id or more than `max` tags, before anything is
 * written. The limit is checked again where the tags are saved.
 */
export function readEventTagSelection(formData: FormData, { max = null }: { max?: number | null } = {}): string[] | null {
  if (formData.get(EVENT_TAG_MARKER) === null) return null;
  const ids: string[] = [];
  for (const value of formData.getAll(EVENT_TAG_FIELD)) {
    if (typeof value !== "string" || !UUID_PATTERN.test(value.trim())) {
      throw new EventValidationError({ [EVENT_TAG_FIELD]: "Wybierz tagi z listy." });
    }
    const id = value.trim().toLowerCase();
    if (!ids.includes(id)) ids.push(id);
  }
  assertEventTagLimit(ids, max);
  return ids;
}

export function assertEventTagLimit(tagIds: readonly string[], max: number | null) {
  if (max !== null && tagIds.length > max) {
    throw new EventValidationError({ [EVENT_TAG_FIELD]: `Możesz wybrać najwyżej ${max} tagów.` });
  }
}

export type TagFormErrorCode = "name-required" | "name-too-long" | "slug-invalid";

export class TagFormError extends Error {
  constructor(readonly code: TagFormErrorCode) {
    super(code);
    this.name = "TagFormError";
  }
}

/** Name and slug of a new tag: the slug comes from the form or from the name (slugified either way). */
export function validateNewTagForm(formData: FormData): { name: string; slug: string } {
  const name = validateTagName(formData);
  const rawSlug = typeof formData.get("slug") === "string" ? String(formData.get("slug")).trim() : "";
  const slug = slugify(rawSlug || name);
  if (!slug || slug.length > TAG_SLUG_MAX_LENGTH || !TAG_SLUG_PATTERN.test(slug)) {
    throw new TagFormError("slug-invalid");
  }
  return { name, slug };
}

/** A rename changes the name only: the slug is in /tag/<slug> addresses and in lib/event-tags.ts. */
export function validateTagName(formData: FormData): string {
  const value = formData.get("name");
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name) throw new TagFormError("name-required");
  if (name.length > TAG_NAME_MAX_LENGTH) throw new TagFormError("name-too-long");
  return name;
}

export const TAG_FORM_MESSAGES: Readonly<Record<string, string>> = {
  "name-required": "Podaj nazwę tagu.",
  "name-too-long": `Nazwa tagu może mieć najwyżej ${TAG_NAME_MAX_LENGTH} znaków.`,
  "slug-invalid": `Slug musi zawierać litery lub cyfry i mieć najwyżej ${TAG_SLUG_MAX_LENGTH} znaków.`,
  "slug-taken": "Tag z tym slugiem już istnieje.",
  "not-found": "Nie znaleziono tagu.",
  "permission": "Baza nie pozwoliła zapisać tagu. Sprawdź, czy wykonano docs/category-taxonomy-tag-write-policies.sql.",
  "unconfirmed": "Nie udało się potwierdzić zapisu tagu. Odśwież listę przed kolejną próbą."
};
