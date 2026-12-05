import type { Database } from "@/database.types";
import { unstable_rethrow } from "next/navigation";
import { createSupabaseUserClient } from "@/lib/supabase-user";
import {
  createSlug,
  formBoolean,
  formNumber,
  formSlug,
  formString,
  eventPublicationTimestamp
} from "@/lib/event-editor";
import { EventValidationError, eventValidationState, validateEventForm, type EventEditorState } from "@/lib/event-editor-validation";
import { uploadEventImage, uploadEventImageToCloudinary } from "@/lib/cloudinary";
import { EVENT_IMAGE_MARKER, serializeEventImages, type ImageFormat, type ImageInput } from "@/lib/event-image";
import { resolveCityIdFromForm } from "@/lib/cities";
import { TAG_DEFINITIONS, TAG_GROUP_LABELS } from "@/lib/event-tags";
import type { EventTagGroup, EventTagOption } from "@/lib/tag-editor";

type Tables = Database["public"]["Tables"];
type EventInsert = Tables["events"]["Insert"];
type EventUpdate = Tables["events"]["Update"];

type EventWriteOptions = {
  organizerId: string;
  status: string;
} & ({ mode: "create"; createdBy: string | null } | {
  mode: "update";
  existing: Pick<Tables["events"]["Row"], "visibility" | "submitted_by_organizer_id" | "published_at">;
});

/** Only use before writing the event; a later source failure is a partial write. */
export function eventPreparationFailure(error: unknown): EventEditorState {
  unstable_rethrow(error);
  if (error instanceof EventValidationError) return eventValidationState(error);
  console.error("[event-editor] Failed to prepare event", error);
  return { fieldErrors: {}, error: "Nie udało się przygotować wydarzenia do zapisu. Spróbuj ponownie." };
}

export async function buildEventWritePayload(
  formData: FormData,
  options: EventWriteOptions
): Promise<EventInsert | EventUpdate> {
  const values = validateEventForm(formData, options.organizerId);
  const title = formString(formData, "title")!;
  const categoryId = formString(formData, "category_id")!;

  const mainImageUrl = await resolveEventImageValue(formData);

  return {
    title,
    slug: formSlug(formData, "slug") ?? createSlug(title),
    description: formString(formData, "description"),
    short_description: formString(formData, "short_description"),
    start_at: values.startAt,
    end_at: values.endAt,
    is_all_day: formBoolean(formData, "is_all_day"),
    category_id: categoryId,
    location_id: await resolveEventLocationId(formData),
    organizer_id: options.organizerId,
    submitted_by_organizer_id: options.mode === "update" ? options.existing.submitted_by_organizer_id : options.organizerId,
    price_type: values.priceType,
    price_min: values.priceMin,
    price_max: values.priceMax,
    currency: values.currency,
    main_image_url: mainImageUrl,
    status: options.status,
    visibility: options.mode === "update" ? options.existing.visibility : "public",
    published_at: eventPublicationTimestamp(options.status, options.mode === "update" ? options.existing.published_at : null),
    ...(options.mode === "create" ? { created_by: options.createdBy } : {})
  };
}

function getEventImageFile(formData: FormData, field = "main_image_file") {
  const value = formData.get(field);
  return typeof value === "string" ? null : value;
}

/**
 * events.main_image_url from the form. The current form sends a landscape and a portrait slot
 * (components/EventImageField.tsx, lib/event-image.ts); a form without them sends one image.
 */
async function resolveEventImageValue(formData: FormData): Promise<string | null> {
  if (formData.get(EVENT_IMAGE_MARKER) === null) {
    return (await uploadEventImageToCloudinary(getEventImageFile(formData))) ?? formString(formData, "main_image_url");
  }
  const landscape = await readEventImageSlot(formData, "landscape");
  const portrait = await readEventImageSlot(formData, "portrait");
  const value = serializeEventImages({ landscape, portrait }, formString(formData, "image_previous"));
  if (value && value.length > 2048) {
    throw new EventValidationError({ image_portrait_url: "Adresy obu grafik są za długie. Wgraj pliki zamiast linków." });
  }
  return value;
}

async function readEventImageSlot(formData: FormData, format: ImageFormat): Promise<ImageInput | null> {
  const prefix = `image_${format}`;
  const uploaded = await uploadEventImage(getEventImageFile(formData, `${prefix}_file`));
  const src = uploaded?.url ?? formString(formData, `${prefix}_url`);
  if (!src) return null;
  const side = (field: string) => {
    const value = Number(formString(formData, `${prefix}_${field}`));
    return Number.isInteger(value) && value > 0 && value <= 20_000 ? value : null;
  };
  const percent = (field: string) => {
    const value = Number(formString(formData, `${prefix}_${field}`) ?? 50);
    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 50;
  };
  return {
    src,
    width: uploaded?.width ?? side("width"),
    height: uploaded?.height ?? side("height"),
    focus: { x: percent("fx"), y: percent("fy") },
    whole: formString(formData, `${prefix}_whole`) === "1"
  };
}

export async function saveEventSource(
  eventId: string,
  formData: FormData,
  defaultSourceType: string,
  { clearWhenBlank = false }: { clearWhenBlank?: boolean } = {}
) {
  const sourceUrl = formString(formData, "source_url");
  const sourceName = formString(formData, "source_name");
  const hasSource = Boolean(sourceUrl || sourceName);
  const submittedSourceFields = typeof formData.get("source_name") === "string" && typeof formData.get("source_url") === "string";
  if (!hasSource && !(clearWhenBlank && submittedSourceFields)) return;

  const supabase = await createSupabaseUserClient();
  const { data: existing, error: existingError } = await supabase
    .from("event_sources")
    .select("id")
    .eq("event_id", eventId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingError) throw new Error(`Nie udalo sie sprawdzic zrodla: ${existingError.message}`);
  const existingId = existing?.id;
  if (!existingId && !hasSource) return;

  const sourceType = formString(formData, "source_type");
  const payload = {
    source_url: sourceUrl,
    source_name: sourceName,
    ...(hasSource ? { last_seen_at: new Date().toISOString(), is_active: true } : {})
  };

  const response = existingId
    ? await supabase.from("event_sources")
        .update({ ...payload, ...(hasSource && sourceType ? { source_type: sourceType } : {}) })
        .eq("id", existingId).eq("event_id", eventId).select("id").maybeSingle()
    : await supabase.from("event_sources")
        .insert({ ...payload, source_type: sourceType ?? defaultSourceType, event_id: eventId }).select("id").single();

  if (response.error) throw new Error(`Nie udalo sie zapisac zrodla: ${response.error.message}`);
  if (!response.data) throw new Error("Nie udało się potwierdzić zapisu źródła wydarzenia.");
}

/**
 * Tags for the event form picker, grouped like lib/event-tags.ts (tags added later by the admin
 * go to "Inne"). Null when the list cannot be read: the form then leaves saved tags alone.
 */
export async function listEventTagGroups(): Promise<EventTagGroup[] | null> {
  const supabase = await createSupabaseUserClient();
  const { data, error } = await supabase.from("tags").select("id, name, slug").order("name", { ascending: true });
  if (error) {
    console.error("[event-editor] Tag list unavailable; the form keeps saved tags", error);
    return null;
  }
  return groupEventTagOptions(data ?? []);
}

export function groupEventTagOptions(tags: readonly EventTagOption[]): EventTagGroup[] {
  const definitionIndex = new Map(TAG_DEFINITIONS.map((definition, index) => [definition.slug, index]));
  const groupOf = new Map(TAG_DEFINITIONS.map((definition) => [definition.slug, definition.group as string]));
  const keys = [...Object.keys(TAG_GROUP_LABELS), "other"];
  const labels: Record<string, string> = { ...TAG_GROUP_LABELS, other: "Inne" };
  return keys
    .map((key) => ({
      key,
      label: labels[key],
      tags: tags
        .filter((tag) => (groupOf.get(tag.slug) ?? "other") === key)
        .sort((first, second) => (definitionIndex.get(first.slug) ?? Number.MAX_SAFE_INTEGER) - (definitionIndex.get(second.slug) ?? Number.MAX_SAFE_INTEGER)
          || first.name.localeCompare(second.name, "pl"))
        .map(({ id, name, slug }) => ({ id, name, slug }))
    }))
    .filter((group) => group.tags.length > 0);
}

/** Saved tag ids of an event, or null when they cannot be read (the form then keeps them). */
export async function readEventTagIds(eventId: string): Promise<string[] | null> {
  const supabase = await createSupabaseUserClient();
  const { data, error } = await supabase.from("event_tags").select("tag_id").eq("event_id", eventId);
  if (error) {
    console.error("[event-editor] Event tags unavailable; the form keeps saved tags", error);
    return null;
  }
  return (data ?? []).map((row) => row.tag_id);
}

/**
 * Makes the event's tags exactly `tagIds`: deletes the removed ones, inserts the added ones.
 * Every tag must exist. Callers check the role, the owner and the limit before calling.
 */
export async function replaceEventTags(eventId: string, tagIds: readonly string[]) {
  const supabase = await createSupabaseUserClient();
  const wanted = [...new Set(tagIds)];
  if (wanted.length) {
    const { data: known, error: knownError } = await supabase.from("tags").select("id").in("id", wanted);
    if (knownError) throw new Error(`Nie udalo sie sprawdzic tagow: ${knownError.message}`);
    if ((known ?? []).length !== wanted.length) throw new Error("Wybrano tag, którego nie ma na liście.");
  }

  const { data: current, error: currentError } = await supabase.from("event_tags").select("tag_id").eq("event_id", eventId);
  if (currentError) throw new Error(`Nie udalo sie pobrac tagow wydarzenia: ${currentError.message}`);
  const saved = new Set((current ?? []).map((row) => row.tag_id));
  const removed = [...saved].filter((id) => !wanted.includes(id));
  const added = wanted.filter((id) => !saved.has(id));

  if (removed.length) {
    const { data, error } = await supabase.from("event_tags").delete().eq("event_id", eventId).in("tag_id", removed).select("tag_id");
    if (error) throw new Error(`Nie udalo sie usunac tagow wydarzenia: ${error.message}`);
    if ((data ?? []).length !== removed.length) throw new Error("Nie udało się potwierdzić usunięcia tagów wydarzenia.");
  }
  if (added.length) {
    const { data, error } = await supabase.from("event_tags").insert(added.map((tagId) => ({ event_id: eventId, tag_id: tagId }))).select("tag_id");
    if (error) throw new Error(`Nie udalo sie zapisac tagow wydarzenia: ${error.message}`);
    if ((data ?? []).length !== added.length) throw new Error("Nie udało się potwierdzić zapisu tagów wydarzenia.");
  }
}

export async function deleteEventRelations(eventId: string) {
  const supabase = await createSupabaseUserClient();
  const deletions = [
    await supabase.from("event_sources").delete().eq("event_id", eventId),
    await supabase.from("event_tags").delete().eq("event_id", eventId),
    await supabase.from("saved_events").delete().eq("event_id", eventId)
  ];

  const failed = deletions.find((response) => response.error);
  if (failed?.error) {
    throw new Error(`Nie udalo sie usunac powiazanych danych wydarzenia: ${failed.error.message}`);
  }
}

async function resolveEventLocationId(formData: FormData) {
  const existingLocationId = formString(formData, "location_id");
  if (existingLocationId) return existingLocationId;

  const name = formString(formData, "location_name");
  const city = formString(formData, "location_city");
  const address = formString(formData, "location_address");
  const latitude = formNumber(formData, "location_latitude");
  const longitude = formNumber(formData, "location_longitude");

  if (!name && !city && !address) return null;

  const supabase = await createSupabaseUserClient();
  const cityId = await resolveCityIdFromForm(supabase, formData, {
    nameKey: "location_city",
    countyKey: "location_county",
    voivodeshipKey: "location_voivodeship",
    latitudeKey: "location_latitude",
    longitudeKey: "location_longitude",
    defaultActive: true
  });

  // Try to find a matching existing location by coordinates first (very precise match)
  if (latitude !== null && longitude !== null) {
    const { data: matchedCoords, error: coordsError } = await supabase
      .from("locations")
      .select("id")
      .eq("latitude", latitude)
      .eq("longitude", longitude)
      .limit(1);

    if (!coordsError && matchedCoords && matchedCoords.length > 0) {
      return matchedCoords[0].id;
    }
  }

  // Or try by name, city id, and address
  if (cityId && address) {
    const { data: matchedFields, error: fieldsError } = await supabase
      .from("locations")
      .select("id")
      .eq("city_id", cityId)
      .eq("address", address)
      .eq("name", name ?? "")
      .limit(1);

    if (!fieldsError && matchedFields && matchedFields.length > 0) {
      return matchedFields[0].id;
    }
  }

  // Otherwise, create a new location record
  const { data, error } = await supabase
    .from("locations")
    .insert({
      name,
      city_id: cityId,
      address,
      latitude,
      longitude,
      postal_code: formString(formData, "location_postal_code"),
      voivodeship: formString(formData, "location_voivodeship"),
      county: formString(formData, "location_county"),
      municipality: formString(formData, "location_municipality")
    })
    .select("id")
    .single();

  if (error) throw new Error(`Nie udalo sie utworzyc lokalizacji: ${error.message}`);
  return data.id;
}
