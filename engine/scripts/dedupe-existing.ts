// One-off cleanup of duplicates already in Supabase, using the same rule as the Publisher
// (quality.ts isSameEvent). Dry run by default: prints what it would do and changes nothing.
//
//   node engine/scripts/dedupe-existing.ts            # report only
//   node engine/scripts/dedupe-existing.ts --apply    # archive engine-owned duplicates
//
// Only upcoming published / pending_review records are compared. In every group the record kept is:
// curated/manual before engine, published before pending_review, with an hour before date-only,
// then the oldest. Only engine-owned records (review_note marker) are ever archived — never deleted,
// so an admin can restore them. Curated/manual duplicates are only listed for a human to decide.
// With --apply, the engine's local candidate is marked "duplicate" so it is not promoted again.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../../database.types.ts";
import { localDay } from "../src/facts.ts";
import { type EventRef, isDateOnly, isSameEvent } from "../src/quality.ts";
import { ENGINE_MARKER_PREFIX, engineSourceOf } from "../src/supabase.ts";

type Row = {
  id: string; title: string; start_at: string; is_all_day: boolean | null; status: string; created_at: string; review_note: string | null;
  locations: { city_id: string | null; cities: { name: string } | null } | null;
  event_sources: Array<{ source_url: string | null }>;
};

const apply = process.argv.includes("--apply");
for (const file of [".env.local", "engine/deploy/env/local-pilot.env"]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) process.env[match[1]] ??= match[2].replace(/^["']|["']$/g, "");
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key = process.env.EVENTMAP_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Brak NEXT_PUBLIC_SUPABASE_URL lub klucza serwisowego.");
const client = createClient<Database>(new URL(url).origin, key, { auth: { persistSession: false, autoRefreshToken: false } });

const rows: Row[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await client.from("events")
    .select("id,title,start_at,is_all_day,status,created_at,review_note,locations(city_id,cities(name)),event_sources(source_url)")
    .in("status", ["published", "pending_review"]).gte("start_at", new Date().toISOString())
    .order("id").range(from, from + 999).returns<Row[]>();
  if (error) throw new Error(error.message);
  rows.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}

const isEngine = (row: Row) => Boolean(row.review_note?.startsWith(ENGINE_MARKER_PREFIX));
const refs = (row: Row): EventRef[] => {
  const base = { title: row.title, startAt: row.start_at, isAllDay: row.is_all_day, city: row.locations?.cities?.name ?? "", sourceId: engineSourceOf(row.review_note) };
  const urls = row.event_sources.map(source => source.source_url).filter(Boolean);
  return urls.length ? urls.map(source => ({ ...base, url: source })) : [base];
};
const same = (a: Row, b: Row) => refs(a).some(left => refs(b).some(right => isSameEvent(left, right)));
const rank = (row: Row) => [isEngine(row) ? 1 : 0, row.status === "published" ? 0 : 1, isDateOnly({ startAt: row.start_at, isAllDay: row.is_all_day }) ? 1 : 0, Date.parse(row.created_at)];
const better = (a: Row, b: Row) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

const buckets = new Map<string, Row[]>();
for (const row of rows) {
  const cityId = row.locations?.city_id;
  if (!cityId) continue;
  const bucket = `${cityId}|${localDay(row.start_at)}`;
  (buckets.get(bucket) ?? buckets.set(bucket, []).get(bucket)!).push(row);
}

const toArchive: Array<{ row: Row; keep: Row }> = [];
const manual: Array<{ row: Row; keep: Row }> = [];
for (const bucket of buckets.values()) {
  const done = new Set<string>();
  for (const keep of [...bucket].sort(better)) {
    if (done.has(keep.id)) continue;
    done.add(keep.id);
    for (const row of bucket) {
      if (done.has(row.id) || !same(keep, row)) continue;
      done.add(row.id);
      (isEngine(row) ? toArchive : manual).push({ row, keep });
    }
  }
}

const line = (row: Row) => `${row.status.padEnd(14)} ${row.start_at.slice(0, 16)} ${row.title.slice(0, 70)} (${row.locations?.cities?.name ?? "?"}) [${row.id}]`;
console.log(`Porównano ${rows.length} nadchodzących wydarzeń.`);
console.log(`\nDuplikaty z silnika do archiwizacji: ${toArchive.length}`);
for (const { row, keep } of toArchive) console.log(`  - ${line(row)}\n    zostaje: ${line(keep)}`);
console.log(`\nDuplikaty kuratorskie/ręczne (do decyzji admina, nic nie zmieniam): ${manual.length}`);
for (const { row, keep } of manual) console.log(`  - ${line(row)}\n    zostaje: ${line(keep)}`);

if (!apply) {
  console.log("\nTryb podglądu. Uruchom z --apply, aby zarchiwizować duplikaty z silnika.");
  process.exit(0);
}

const sqlitePath = path.resolve("engine/.data/engine.sqlite");
const db = fs.existsSync(sqlitePath) ? new DatabaseSync(sqlitePath) : null;
db?.exec("PRAGMA busy_timeout = 10000");
let archived = 0;
for (const { row, keep } of toArchive) {
  const { data, error } = await client.from("events").update({ status: "archived" })
    .eq("id", row.id).in("status", ["published", "pending_review"]).like("review_note", `${ENGINE_MARKER_PREFIX}%`)
    .select("id").maybeSingle();
  if (error) { console.error(`Błąd archiwizacji ${row.id}: ${error.message}`); continue; }
  if (!data) continue;
  archived += 1;
  db?.prepare(`UPDATE candidates SET status = 'duplicate', quality_issues = ?, updated_at = ? WHERE supabase_event_id = ?`)
    .run(JSON.stringify([{ code: "duplicate_supabase", blocking: true, message: `Istnieje wydarzenie ${keep.id} (porządki 2026-12)` }]), new Date().toISOString(), row.id);
}
console.log(`\nZarchiwizowano ${archived} z ${toArchive.length}.`);
