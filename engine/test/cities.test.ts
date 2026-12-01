import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "../../database.types.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { citySlug, type NominatimPlace, pickCity, plausibleCityName } from "../src/cities.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";

const place = (patch: Partial<NominatimPlace> & { state?: string; county?: string }): NominatimPlace => ({
  name: "Świdnica", lat: "50.8437", lon: "16.4897", addresstype: "town",
  address: { state: patch.state ?? "województwo dolnośląskie", county: patch.county ?? "powiat świdnicki", country_code: "pl" }, ...patch
});

describe("missing city verification", () => {
  it("accepts only plausible place names", () => {
    expect(plausibleCityName("Świdnica")).toBe(true);
    expect(plausibleCityName("Kąty Wrocławskie")).toBe(true);
    expect(plausibleCityName("Bielsko-Biała")).toBe(true);
    expect(plausibleCityName("ul. Franciszkańska 18")).toBe(false);
    expect(plausibleCityName("Klub Akcent, Grudziądz")).toBe(false);
    expect(plausibleCityName("00-950 Warszawa")).toBe(false);
  });

  it("picks one unambiguous town in the expected voivodeship", () => {
    const village = place({ addresstype: "village", state: "województwo lubuskie", county: "powiat zielonogórski", lat: "51.9", lon: "15.4" });
    expect(pickCity([village, place({})], "Świdnica", "dolnośląskie")).toMatchObject({ name: "Świdnica", voivodeship: "dolnośląskie", county: "powiat świdnicki", latitude: 50.8437, placeType: "town" });
    // Without a voivodeship the town still outranks the village of the same name.
    expect(pickCity([village, place({})], "Świdnica", null)).toMatchObject({ voivodeship: "dolnośląskie" });
    expect(pickCity([village], "Świdnica", "dolnośląskie")).toBeNull();
    expect(pickCity([place({ name: "Świdnik" })], "Świdnica", null)).toBeNull();
    expect(pickCity([place({ addresstype: "road" })], "Świdnica", null)).toBeNull();
    const twoVillages = [place({ name: "Nowa Wieś", addresstype: "village", county: "powiat a" }), place({ name: "Nowa Wieś", addresstype: "village", county: "powiat b" })];
    expect(pickCity(twoVillages, "Nowa Wieś", "dolnośląskie")).toBeNull();
  });

  it("builds admin-style slugs and disambiguates homonyms", () => {
    expect(citySlug("Kąty Wrocławskie", "dolnośląskie", new Set())).toBe("katy-wroclawskie");
    expect(citySlug("Świdnica", "dolnośląskie", new Set(["swidnica"]))).toBe("swidnica-dolnoslaskie");
  });
});

describe("missing city flow", () => {
  it("verifies a city once an event waits, adds it through the publisher and re-runs the waiting events", async () => {
    const db = openDb(":memory:");
    // Real clock: jobs enqueued by handlers get the current time as run_after.
    const now = new Date();
    const cities: Array<Record<string, unknown>> = [{ id: "waw", name: "Warszawa", slug: "warszawa", voivodeship: "mazowieckie", county: null, latitude: 52.23, longitude: 21.01 }];
    const inserts: Array<Record<string, unknown>> = [];
    const client = createClient<Database>("https://supabase.example", "fixture-key", {
      auth: { persistSession: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        const single = String(new Headers(init?.headers).get("accept")).includes("vnd.pgrst.object");
        if (init?.method === "POST") {
          const row = { id: "swd", ...(JSON.parse(String(init.body)) as Record<string, unknown>) };
          inserts.push(row); cities.push(row);
          return Response.json(single ? row : [row], { status: 201 });
        }
        if (url.searchParams.has("name")) return Response.json(cities.filter(city => String(city.name).toLowerCase() === url.searchParams.get("name")!.replace(/^ilike\./, "").toLowerCase()));
        if (url.searchParams.has("slug")) return Response.json(cities.map(city => ({ slug: city.slug })));
        return Response.json(cities);
      } }
    });
    try {
      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "pending_review" });
      const lookups: string[] = [];
      const services: Services = {
        publicDb: null, serviceDb: client, notify: async () => undefined, geocode: async () => null,
        catalog: async () => ({ categories: new Map([["kultura", "c"]]), cities: cities as never, loadedAt: 0 }),
        lookupCity: async name => { lookups.push(name); return [place({})]; }
      };
      const { id: sourceId } = registerSource(db, { url: "https://mbp.swidnica.example.pl", discoveredVia: "test", city: "Świdnica", voivodeship: "dolnośląskie" })!;
      updateSource(db, sourceId, { status: "active" });
      const base: EventFacts = {
        externalId: "e:0", title: "Klub książki", startAt: new Date(now.getTime() + 10 * 86_400_000).toISOString(), endAt: null, isAllDay: false, venueName: "Biblioteka", address: "ul. Franciszkańska 18",
        city: "Świdnica", postalCode: null, latitude: 50.84, longitude: 16.49, priceType: "free", priceMin: 0, priceMax: 0, currency: "PLN",
        url: "https://mbp.swidnica.example.pl/e", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
      };
      const ids = [1, 2, 3].map(n => upsertCandidate(db, getSource(db, sourceId)!, { ...base, externalId: `e:${n}`, title: `Klub książki ${n}` }, null, now).id);
      const runtime = createRuntime(db, config, { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      const runNext = async (agent: string) => { const job = claim(db, [agent], "test", 1000, new Date(Date.now() + 1000))!; await runtime.runJob(job); return { type: job.type, result: JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(job.id) as { result: string }).result) }; };
      for (const id of ids) {
        // Waiting events are resolved first; one is enough to queue the verification (Event Engine 2.0).
        enqueue(db, "geo", "geo.resolve", { candidateId: id }, { runAfter: now, priority: 10 });
        expect(await runNext("geo")).toMatchObject({ type: "geo.resolve", result: { needsCity: "Świdnica" } });
      }
      expect(await runNext("geo")).toMatchObject({ type: "geo.verify_city", result: { verified: { name: "Świdnica", voivodeship: "dolnośląskie" } } });
      expect(lookups).toEqual(["Świdnica"]);
      expect(await runNext("publisher")).toMatchObject({ type: "publish.create_city", result: { created: true, slug: "swidnica", released: 3 } });
      expect(inserts).toEqual([expect.objectContaining({ name: "Świdnica", slug: "swidnica", voivodeship: "dolnośląskie", county: "powiat świdnicki", is_active: true })]);
      expect(db.prepare("SELECT action FROM audit WHERE action = 'city.created'").all()).toHaveLength(1);
      for (let i = 0; i < 3; i++) expect(await runNext("geo")).toMatchObject({ type: "geo.resolve", result: { cityId: "swd" } });
    } finally {
      db.close();
    }
  });
});

describe("street normalisation for geocoding", () => {
  it("drops Polish street prefixes and flat numbers that Nominatim does not understand", async () => {
    const { streetForGeocoding } = await import("../src/services.ts");
    expect(streetForGeocoding("ul. Franciszkańska 18")).toBe("Franciszkańska 18");
    expect(streetForGeocoding("ul. Mieczysława Kozara-Słobódzkiego 19/01")).toBe("Mieczysława Kozara-Słobódzkiego 19");
    expect(streetForGeocoding("al. Jana Pawła II 7")).toBe("Aleja Jana Pawła II 7");
    expect(streetForGeocoding("pl. Wolności 1")).toBe("Plac Wolności 1");
    expect(streetForGeocoding("Morelowa 2A")).toBe("Morelowa 2A");
  });
});
