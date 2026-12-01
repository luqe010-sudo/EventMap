// Local memory of verified venues (theatres, halls, cultural centres, squares…) per city.
// Every event at a known venue reuses its coordinates, so the public geocoder is asked once per
// venue, not once per event. Origins: "supabase" (locations already on the site, curated or
// admin-verified), "geocode" (a Nominatim hit within the city radius), "seed" (curated history).
// A venue without a verified pin is published without coordinates — never at the city centre.

import { type Db, nowIso } from "./db.ts";
import { normalizeText } from "./facts.ts";
import { inPoland } from "./quality.ts";
import { recall, remember } from "./store.ts";
import type { Client } from "./supabase.ts";

export type KnownVenue = { name: string; address: string | null; latitude: number; longitude: number; origin: string };

const ROOM_SUFFIX = /\s*(?:[-–—,(]\s*)?(?:sala|scena|hol|foyer|patio|piętro|pietro|parter|ii piętro|i piętro|s\.\s*\d+|pok\.|pokój|aula|galeria na)\b.*$/i;

/** Keys a venue string is known under: full name, name without room details, first segment. */
export function venueKeys(name: string | null, address: string | null): string[] {
  const keys = new Set<string>();
  const add = (value: string | null | undefined) => { const key = normalizeText(value ?? ""); if (key.length >= 3) keys.add(key); };
  if (name) {
    add(name);
    add(name.replace(ROOM_SUFFIX, ""));
    add(name.split(/\s*[,;]\s*|\s+[-–—]\s+/)[0]);
  }
  if (address) add(`adres ${streetKey(address)}`);
  const street = streetFromVenue(name);
  if (street) add(`adres ${streetKey(street)}`);
  return [...keys];
}

function streetKey(street: string): string {
  return street.replace(/^(ul\.|ulica|al\.|aleja|pl\.|plac|os\.|osiedle)\s*/i, "").replace(/(\d+[a-z]?)\s*\/\s*\d+[a-z]?/i, "$1").trim();
}

/** A street hidden in a venue string: "Warsztaty Kultury, ul. Grodzka 5a - sala" → "ul. Grodzka 5a". */
export function streetFromVenue(name: string | null): string | null {
  if (!name) return null;
  const match = /\b((?:ul\.|al\.|pl\.|ulica|aleja|plac)\s*[\p{L}][\p{L}.\- ]{1,40}?\s\d+[a-z]?(?:\/\d+[a-z]?)?)\b/iu.exec(name)
    ?? /,\s*([\p{Lu}][\p{L}.\- ]{2,40}\s\d+[a-z]?)\b/u.exec(name);
  return match ? match[1].trim() : null;
}

export function findVenue(db: Db, cityId: string, name: string | null, address: string | null): KnownVenue | null {
  for (const key of venueKeys(name, address)) {
    const row = db.prepare("SELECT name, address, latitude, longitude, origin FROM venues WHERE city_id = ? AND name_norm = ? AND latitude IS NOT NULL").get(cityId, key) as KnownVenue | undefined;
    if (row) {
      db.prepare("UPDATE venues SET uses = uses + 1 WHERE city_id = ? AND name_norm = ?").run(cityId, key);
      return row;
    }
  }
  return null;
}

export function rememberVenue(db: Db, input: { cityId: string; name: string | null; address: string | null; latitude: number; longitude: number; origin: string }): void {
  if (!inPoland(input.latitude, input.longitude)) return;
  const display = input.name ?? input.address ?? "";
  for (const key of venueKeys(input.name, input.address)) {
    db.prepare(`INSERT INTO venues (city_id, name_norm, name, address, latitude, longitude, origin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(city_id, name_norm) DO UPDATE SET latitude = COALESCE(venues.latitude, excluded.latitude), longitude = COALESCE(venues.longitude, excluded.longitude),
        address = COALESCE(venues.address, excluded.address), updated_at = excluded.updated_at`)
      .run(input.cityId, key, display, input.address, input.latitude, input.longitude, input.origin, nowIso());
  }
}

/**
 * Loads the site's existing locations of a city (public read) into the venue memory, at most
 * once a day per city. These pins were set by curated imports or admins.
 */
export async function syncCityLocations(db: Db, client: Client | null, cityId: string, now: Date = new Date()): Promise<number> {
  if (!client) return 0;
  const last = recall<string | null>(db, "venue_sync", cityId, null);
  if (last && now.getTime() - Date.parse(last) < 86400_000) return 0;
  remember(db, "venue_sync", cityId, now.toISOString());
  const { data, error } = await client.from("locations").select("name,address,latitude,longitude").eq("city_id", cityId).not("latitude", "is", null).limit(2000);
  if (error || !data) return 0;
  let added = 0;
  for (const row of data) {
    if (row.latitude == null || row.longitude == null || (!row.name && !row.address)) continue;
    rememberVenue(db, { cityId, name: row.name, address: row.address, latitude: row.latitude, longitude: row.longitude, origin: "supabase" });
    added += 1;
  }
  return added;
}
