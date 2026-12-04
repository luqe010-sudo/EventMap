import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", async importOriginal => ({ ...await importOriginal<typeof import("next/navigation")>(), redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn(), requireOrganizerAccess: vi.fn(), getCurrentUserContext: vi.fn(), getPrimaryOrganizerId: vi.fn() }));
vi.mock("@/lib/supabase-user", () => ({ createSupabaseUserClient: vi.fn() }));
vi.mock("@/lib/cloudinary", () => ({ uploadEventImageToCloudinary: vi.fn() }));
vi.mock("@/lib/cities", () => ({ resolveCityIdFromForm: vi.fn() }));

import { redirect } from "next/navigation";
import { requireAdmin, requireOrganizerAccess } from "../lib/auth";
import { createSupabaseUserClient } from "../lib/supabase-user";
import { uploadEventImageToCloudinary } from "../lib/cloudinary";
import { adminCreateEventAction, adminUpdateEventAction } from "../lib/admin-events";
import { organizerCreateEventAction, organizerDuplicateEventAction, organizerUpdateEventAction } from "../lib/organizer-events";
import { adminCreateTagAction, adminRenameTagAction } from "../lib/admin-tags";
import { groupEventTagOptions } from "../lib/event-editor-server";
import { EventValidationError } from "../lib/event-editor-validation";
import {
  EVENT_TAG_FIELD, EVENT_TAG_MARKER, MAX_ORGANIZER_EVENT_TAGS, TagFormError,
  readEventTagSelection, validateNewTagForm, validateTagName
} from "../lib/tag-editor";

type Filter = [string, ...unknown[]];
type Call = { table: string; op: "select" | "insert" | "update" | "delete"; payload?: unknown; filters: Filter[] };
type Result = { data: unknown; error: unknown };

const tag = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const emptyState = { fieldErrors: {}, error: null };

let calls: Call[];
let eventReads: unknown[];
let currentEvent: Record<string, unknown> | null;
let knownTags: string[];
let savedTags: string[];
let override: ((call: Call) => Result | undefined) | null;

function filterValue(call: Call, method: string, column: string) {
  return call.filters.find(([name, col]) => name === method && col === column)?.[2];
}

function resolve(call: Call): Result {
  const custom = override?.(call);
  if (custom) return custom;
  const { table, op } = call;
  if (table === "events") {
    if (op === "insert") return { data: { id: (call.payload as { id: string }).id }, error: null };
    if (op === "update") return { data: { id: "event-a" }, error: null };
    return { data: eventReads.length ? eventReads.shift() : currentEvent, error: null };
  }
  if (table === "tags" && op === "select") {
    if (filterValue(call, "eq", "slug")) return { data: null, error: null };
    const ids = (filterValue(call, "in", "id") as string[] | undefined) ?? knownTags;
    return { data: ids.filter(id => knownTags.includes(id)).map(id => ({ id })), error: null };
  }
  if (table === "tags" && op === "insert") return { data: { id: tag(50) }, error: null };
  if (table === "event_tags") {
    // Only event-a has saved tags; a new event or copy starts without any.
    if (op === "select") return { data: (filterValue(call, "eq", "event_id") === "event-a" ? savedTags : []).map(tag_id => ({ tag_id })), error: null };
    if (op === "delete") return { data: (filterValue(call, "in", "tag_id") as string[]).map(tag_id => ({ tag_id })), error: null };
    if (op === "insert") return { data: call.payload, error: null };
  }
  return { data: null, error: null };
}

function makeClient() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      let opSet = false;
      const setOp = (op: Call["op"], payload?: unknown) => {
        if (!opSet) { call.op = op; call.payload = payload; opSet = true; calls.push(call); }
        return query;
      };
      const record = (name: string) => (...args: unknown[]) => { call.filters.push([name, ...args]); return query; };
      const query: Record<string, unknown> = {
        select: () => (opSet ? query : setOp("select")),
        insert: (payload: unknown) => setOp("insert", payload),
        update: (payload: unknown) => setOp("update", payload),
        delete: () => setOp("delete"),
        eq: record("eq"), in: record("in"), is: record("is"), filter: record("filter"), order: record("order"),
        limit: () => query, maybeSingle: () => query, single: () => query, returns: () => query,
        then: (onResolve: (value: Result) => unknown, onReject: (reason: unknown) => unknown) =>
          Promise.resolve().then(() => resolve(call)).then(onResolve, onReject)
      };
      return query;
    }
  };
}

function eventForm(tagIds: string[] | null, overrides: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ title: "Koncert", start_at: "2027-05-01T20:00", category_id: "category-a", organizer_id: "organizer-a", ...overrides })) data.set(key, value);
  if (tagIds) {
    data.set(EVENT_TAG_MARKER, "1");
    for (const id of tagIds) data.append(EVENT_TAG_FIELD, id);
  }
  return data;
}

const tagWrites = () => calls.filter(call => call.table === "event_tags" && call.op !== "select");
const eventWrites = () => calls.filter(call => call.table === "events" && call.op !== "select");

beforeEach(() => {
  vi.resetAllMocks();
  calls = [];
  eventReads = [];
  override = null;
  knownTags = Array.from({ length: 10 }, (_, index) => tag(index + 1));
  savedTags = [];
  currentEvent = {
    id: "event-a", title: "Koncert", slug: "koncert", status: "pending_review", visibility: "public", organizer_id: "organizer-a",
    submitted_by_organizer_id: "organizer-a", published_at: null, is_cancelled: false, updated_at: "2026-12-01T10:00:00Z", sources: []
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(requireAdmin).mockResolvedValue({ userId: "admin", profile: null });
  vi.mocked(requireOrganizerAccess).mockResolvedValue({
    userId: "organizer-user", profile: null, isAdmin: false,
    memberships: [{ id: "membership-a", organizer_id: "organizer-a", user_id: "organizer-user", role: "owner", created_at: null, organizer: null }]
  });
  vi.mocked(redirect).mockImplementation(path => { throw new Error(`Redirect: ${path}`); });
  vi.mocked(uploadEventImageToCloudinary).mockResolvedValue(null);
  vi.mocked(createSupabaseUserClient).mockImplementation(async () => makeClient() as unknown as Awaited<ReturnType<typeof createSupabaseUserClient>>);
});

afterEach(() => vi.restoreAllMocks());

describe("readEventTagSelection", () => {
  it("returns null without the picker marker, so saved tags are kept", () => {
    const data = new FormData();
    data.append(EVENT_TAG_FIELD, tag(1));
    expect(readEventTagSelection(data)).toBeNull();
  });

  it("returns an empty list when the picker was sent with nothing checked (clears tags)", () => {
    expect(readEventTagSelection(eventForm([]))).toEqual([]);
  });

  it("removes duplicates and normalizes case", () => {
    expect(readEventTagSelection(eventForm([tag(1), tag(1).toUpperCase(), tag(2)]))).toEqual([tag(1), tag(2)]);
  });

  it("refuses more tags than the limit and malformed ids", () => {
    const six = Array.from({ length: 6 }, (_, index) => tag(index + 1));
    expect(() => readEventTagSelection(eventForm(six), { max: MAX_ORGANIZER_EVENT_TAGS })).toThrow(EventValidationError);
    expect(readEventTagSelection(eventForm(six.slice(0, 5)), { max: MAX_ORGANIZER_EVENT_TAGS })).toHaveLength(5);
    expect(readEventTagSelection(eventForm(six))).toHaveLength(6);
    expect(() => readEventTagSelection(eventForm(["dla-dzieci"]))).toThrow(EventValidationError);
  });
});

describe("organizer tag saving", () => {
  it("rejects 6 tags before writing the event", async () => {
    const result = await organizerCreateEventAction(emptyState, eventForm(Array.from({ length: 6 }, (_, index) => tag(index + 1))));
    expect(result.fieldErrors[EVENT_TAG_FIELD]).toContain("5");
    expect(eventWrites()).toHaveLength(0);
    expect(tagWrites()).toHaveLength(0);
  });

  it("saves the picked tags of a new event after confirming the event is the organizer's own", async () => {
    override = call => call.table === "events" && call.op === "select" && filterValue(call, "in", "submitted_by_organizer_id")
      ? { data: { id: filterValue(call, "eq", "id"), status: "pending_review", submitted_by_organizer_id: "organizer-a" }, error: null }
      : undefined;
    await expect(organizerCreateEventAction(emptyState, eventForm([tag(1), tag(2)]))).rejects.toThrow(/^Redirect: \/organizer\/events\/.+\/edit$/);
    const inserted = eventWrites().find(call => call.op === "insert")!.payload as { id: string; status: string };
    expect(inserted.status).toBe("pending_review");
    const ownership = calls.find(call => call.table === "events" && call.op === "select" && filterValue(call, "in", "submitted_by_organizer_id"))!;
    expect(filterValue(ownership, "eq", "id")).toBe(inserted.id);
    expect(filterValue(ownership, "in", "submitted_by_organizer_id")).toEqual(["organizer-a"]);
    expect(tagWrites()).toEqual([expect.objectContaining({
      op: "insert", payload: [{ event_id: inserted.id, tag_id: tag(1) }, { event_id: inserted.id, tag_id: tag(2) }]
    })]);
  });

  it("moves an edited published event back to review before replacing its tags", async () => {
    currentEvent = { ...currentEvent, status: "published", published_at: "2026-11-01T10:00:00Z" };
    savedTags = [tag(1), tag(2)];
    // getOrganizerEventForEdit sees the published row; the tag ownership check runs after the update.
    eventReads = [currentEvent, { id: "event-a", status: "pending_review", submitted_by_organizer_id: "organizer-a" }];
    await expect(organizerUpdateEventAction("event-a", emptyState, eventForm([tag(2), tag(3)]))).rejects.toThrow("Redirect: /organizer");
    const update = eventWrites().find(call => call.op === "update")!;
    expect(update.payload).toEqual(expect.objectContaining({ status: "pending_review" }));
    expect(filterValue(update, "eq", "submitted_by_organizer_id")).toBe("organizer-a");
    const writes = tagWrites();
    expect(writes.map(call => call.op)).toEqual(["delete", "insert"]);
    expect(filterValue(writes[0], "eq", "event_id")).toBe("event-a");
    expect(filterValue(writes[0], "in", "tag_id")).toEqual([tag(1)]);
    expect(writes[1].payload).toEqual([{ event_id: "event-a", tag_id: tag(3) }]);
    expect(calls.indexOf(update)).toBeLessThan(calls.indexOf(writes[0]));
  });

  it("never touches tags of another organizer's event", async () => {
    currentEvent = null; // RLS and the submitted_by_organizer_id filter hide foreign events
    await expect(organizerUpdateEventAction("event-b", emptyState, eventForm([tag(1)]))).rejects.toThrow("Redirect: /organizer");
    expect(eventWrites()).toHaveLength(0);
    expect(tagWrites()).toHaveLength(0);
  });

  it("does not write tags when the ownership check at save time fails", async () => {
    eventReads = [currentEvent, null];
    const result = await organizerUpdateEventAction("event-a", emptyState, eventForm([tag(1)]));
    expect(result.error).toContain("tagów");
    expect(tagWrites()).toHaveLength(0);
  });

  it("does not write tags while the event is still published", async () => {
    eventReads = [currentEvent, { id: "event-a", status: "published", submitted_by_organizer_id: "organizer-a" }];
    const result = await organizerUpdateEventAction("event-a", emptyState, eventForm([tag(1)]));
    expect(result.error).toContain("tagów");
    expect(tagWrites()).toHaveLength(0);
  });

  it("leaves tags alone when the form had no tag picker", async () => {
    savedTags = [tag(1)];
    await expect(organizerUpdateEventAction("event-a", emptyState, eventForm(null))).rejects.toThrow("Redirect: /organizer");
    expect(calls.some(call => call.table === "event_tags")).toBe(false);
  });

  it("refuses a tag that is not on the list", async () => {
    eventReads = [currentEvent, { id: "event-a", status: "pending_review", submitted_by_organizer_id: "organizer-a" }];
    const result = await organizerUpdateEventAction("event-a", emptyState, eventForm([tag(99)]));
    expect(result.error).toContain("tagów");
    expect(tagWrites()).toHaveLength(0);
  });
});

describe("admin tag saving", () => {
  it("saves any number of tags", async () => {
    const eight = Array.from({ length: 8 }, (_, index) => tag(index + 1));
    await expect(adminUpdateEventAction("event-a", emptyState, eventForm(eight, { status: "published" }))).rejects.toThrow("Redirect: /admin/events");
    expect(tagWrites()).toEqual([expect.objectContaining({ op: "insert", payload: eight.map(tag_id => ({ event_id: "event-a", tag_id })) })]);
  });

  it("clears tags when nothing is checked", async () => {
    savedTags = [tag(1), tag(2)];
    await expect(adminUpdateEventAction("event-a", emptyState, eventForm([], { status: "published" }))).rejects.toThrow("Redirect: /admin/events");
    const writes = tagWrites();
    expect(writes.map(call => call.op)).toEqual(["delete"]);
    expect(filterValue(writes[0], "in", "tag_id")).toEqual([tag(1), tag(2)]);
  });

  it("writes nothing for a user who is not an admin", async () => {
    const signal = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" });
    vi.mocked(requireAdmin).mockRejectedValue(signal);
    await expect(adminCreateEventAction(emptyState, eventForm([tag(1)]))).rejects.toThrow(signal);
    await expect(adminUpdateEventAction("event-a", emptyState, eventForm([tag(1)]))).rejects.toThrow(signal);
    expect(calls.filter(call => call.op !== "select")).toHaveLength(0);
  });
});

describe("admin tag list", () => {
  function tagForm(values: Record<string, string>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
  }

  it("validates names and builds slugs without Polish letters", () => {
    expect(validateNewTagForm(tagForm({ name: "  Dla   studentów " }))).toEqual({ name: "Dla studentów", slug: "dla-studentow" });
    expect(validateNewTagForm(tagForm({ name: "Żeglarstwo", slug: "Żagle Mazury" }))).toEqual({ name: "Żeglarstwo", slug: "zagle-mazury" });
    expect(() => validateNewTagForm(tagForm({ name: "" }))).toThrow(TagFormError);
    expect(() => validateNewTagForm(tagForm({ name: "!!!" }))).toThrow(TagFormError);
    expect(() => validateTagName(tagForm({ name: "x".repeat(61) }))).toThrow(TagFormError);
  });

  it("adds a tag with a free slug", async () => {
    await expect(adminCreateTagAction(tagForm({ name: "Dla studentów" }))).rejects.toThrow("Redirect: /admin/tags?status=created");
    expect(calls.find(call => call.table === "tags" && call.op === "insert")?.payload).toEqual({ name: "Dla studentów", slug: "dla-studentow" });
  });

  it("refuses a slug that is taken, checked before and by the unique key", async () => {
    override = call => call.table === "tags" && call.op === "select" ? { data: { id: tag(1) }, error: null } : undefined;
    await expect(adminCreateTagAction(tagForm({ name: "Jazz" }))).rejects.toThrow("Redirect: /admin/tags?error=slug-taken");
    expect(calls.some(call => call.op === "insert")).toBe(false);

    override = call => call.table === "tags" && call.op === "insert"
      ? { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "tags_slug_key"' } }
      : call.table === "tags" ? { data: null, error: null } : undefined;
    await expect(adminCreateTagAction(tagForm({ name: "Jazz" }))).rejects.toThrow("Redirect: /admin/tags?error=slug-taken");
  });

  it("reports a missing write policy instead of claiming success", async () => {
    override = call => call.table === "tags" && call.op === "insert"
      ? { data: null, error: { code: "42501", message: "new row violates row-level security policy" } }
      : call.table === "tags" ? { data: null, error: null } : undefined;
    await expect(adminCreateTagAction(tagForm({ name: "Nowy" }))).rejects.toThrow("Redirect: /admin/tags?error=permission");

    override = call => call.table === "tags" && call.op === "update" ? { data: null, error: null } : undefined;
    await expect(adminRenameTagAction(tag(1), tagForm({ name: "Nowa nazwa" }))).rejects.toThrow("Redirect: /admin/tags?error=unconfirmed");
  });

  it("renames by name only", async () => {
    override = call => call.table === "tags" && call.op === "update" ? { data: { id: tag(1) }, error: null } : undefined;
    await expect(adminRenameTagAction(tag(1), tagForm({ name: "Jazz i blues", slug: "inny" }))).rejects.toThrow("Redirect: /admin/tags?status=renamed");
    const update = calls.find(call => call.table === "tags" && call.op === "update")!;
    expect(update.payload).toEqual({ name: "Jazz i blues" });
    expect(filterValue(update, "eq", "id")).toBe(tag(1));
  });

  it("writes nothing for a user who is not an admin", async () => {
    const signal = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" });
    vi.mocked(requireAdmin).mockRejectedValue(signal);
    await expect(adminCreateTagAction(tagForm({ name: "Nowy" }))).rejects.toThrow(signal);
    await expect(adminRenameTagAction(tag(1), tagForm({ name: "Nowy" }))).rejects.toThrow(signal);
    expect(calls).toHaveLength(0);
  });
});

describe("groupEventTagOptions", () => {
  it("orders groups and tags like lib/event-tags.ts and puts new tags under Inne", () => {
    const groups = groupEventTagOptions([
      { id: "1", name: "Jazz", slug: "jazz" },
      { id: "2", name: "Rodzinne", slug: "rodzinne" },
      { id: "3", name: "Dla dzieci", slug: "dla-dzieci" },
      { id: "4", name: "Klocki LEGO", slug: "klocki-lego" },
      { id: "5", name: "Ferie zimowe", slug: "ferie-zimowe" }
    ]);
    expect(groups.map(group => [group.label, group.tags.map(item => item.slug)])).toEqual([
      ["Dla kogo", ["dla-dzieci", "rodzinne"]],
      ["Okazje i cel", ["ferie-zimowe"]],
      ["Muzyka", ["jazz"]],
      ["Inne", ["klocki-lego"]]
    ]);
  });
});

describe("organizer duplicate", () => {
  it("copies the original's tags to the copy, owned by the same organizer", async () => {
    savedTags = [tag(1), tag(2)];
    override = call => call.table === "events" && call.op === "select" && filterValue(call, "in", "submitted_by_organizer_id") && filterValue(call, "eq", "id") !== "event-a"
      ? { data: { id: filterValue(call, "eq", "id"), status: "pending_review", submitted_by_organizer_id: "organizer-a" }, error: null }
      : undefined;
    await expect(organizerDuplicateEventAction("event-a")).rejects.toThrow(/^Redirect: \/organizer\/events\/[^?]+\/edit$/);
    const copyId = (eventWrites().find(call => call.op === "insert")!.payload as { id: string }).id;
    expect(tagWrites()).toEqual([expect.objectContaining({ op: "insert", payload: [{ event_id: copyId, tag_id: tag(1) }, { event_id: copyId, tag_id: tag(2) }] })]);
  });

  it("reports tags apart from the source when copying them fails", async () => {
    savedTags = [tag(1)];
    override = call => call.table === "event_tags" && call.op === "insert"
      ? { data: null, error: { code: "42501", message: "new row violates row-level security policy" } }
      : call.table === "events" && call.op === "select" && filterValue(call, "in", "submitted_by_organizer_id") && filterValue(call, "eq", "id") !== "event-a"
        ? { data: { id: filterValue(call, "eq", "id"), status: "pending_review", submitted_by_organizer_id: "organizer-a" }, error: null }
        : undefined;
    await expect(organizerDuplicateEventAction("event-a")).rejects.toThrow("?save=tags-unconfirmed");
  });
});
