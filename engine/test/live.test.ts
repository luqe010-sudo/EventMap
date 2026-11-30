import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { handleControl, jobSubject, livePayload } from "../src/control.ts";
import { openDb } from "../src/db.ts";
import { claim, complete, enqueue, fail } from "../src/queue.ts";
import { registerSource } from "../src/sources.ts";

function seed() {
  const db = openDb(":memory:");
  const source = registerSource(db, { url: "https://gok.example.pl", name: "GOK", kind: "institution", discoveredVia: "owner:test" })!;
  const now = new Date().toISOString();
  const candidateId = Number(db.prepare(`INSERT INTO candidates (source_id, external_id, fingerprint, facts, source_hash, status, city_name, first_seen_at, last_seen_at, updated_at)
    VALUES (?, 'x1', 'fp', ?, 'h', 'ready', 'Tarnów', ?, ?, ?)`).run(source.id, JSON.stringify({ title: "Koncert kolęd" }), now, now, now).lastInsertRowid);
  const rawId = Number(db.prepare("INSERT INTO raw_items (source_id, url, content_type, content_hash, bytes, body, fetched_at) VALUES (?, 'https://gok.example.pl/k', 'text/html', 'h', 1, 'b', ?)").run(source.id, now).lastInsertRowid);
  return { db, source, candidateId, rawId };
}

describe("live job view", () => {
  it("labels jobs by domain, event title or city without exposing payloads", () => {
    const { db, source, candidateId, rawId } = seed();
    expect(jobSubject(db, JSON.stringify({ sourceId: source.id }))).toBe("gok.example.pl");
    expect(jobSubject(db, JSON.stringify({ sourceId: source.id, url: "https://gok.example.pl/wydarzenia/1?x=secret" }))).toBe("gok.example.pl · /wydarzenia/1");
    expect(jobSubject(db, JSON.stringify({ candidateId }))).toBe("Koncert kolęd · Tarnów · gok.example.pl");
    expect(jobSubject(db, JSON.stringify({ rawItemId: rawId, listing: true }))).toBe("gok.example.pl");
    expect(jobSubject(db, JSON.stringify({ name: "Buk", voivodeship: "wielkopolskie" }))).toBe("Buk, wielkopolskie");
    expect(jobSubject(db, JSON.stringify({ set: "municipalities", offset: 3500 }))).toBe("Wikidata: municipalities od 3500");
    expect(jobSubject(db, JSON.stringify({ sourceId: 99999 }))).toBe("źródło #99999");
    expect(jobSubject(db, "{}")).toBeNull();
    expect(jobSubject(db, "not json")).toBeNull();
  });

  it("returns running, recently finished and queued jobs through the control API", () => {
    const { db, source, candidateId } = seed();
    enqueue(db, "integration", "integration.activate", { sourceId: source.id });
    enqueue(db, "quality", "quality.check", { candidateId });
    enqueue(db, "geo", "geo.resolve", { candidateId }, { maxAttempts: 1 });
    enqueue(db, "crawler", "crawl.due", {}, { runAfter: new Date(Date.now() + 3600_000) });
    claim(db, ["integration"], "w1", 60_000);
    complete(db, claim(db, ["quality"], "w1", 60_000)!.id);
    fail(db, claim(db, ["geo"], "w1", 60_000)!, "geokoder niedostępny");

    const live = livePayload(db);
    expect(live.running).toEqual([expect.objectContaining({ type: "integration.activate", agent: "integration", subject: "gok.example.pl", attempts: 1 })]);
    expect(live.running[0].startedAt).toBeTruthy();
    expect(live.recent.map(job => [job.type, job.status])).toEqual(expect.arrayContaining([["quality.check", "done"], ["geo.resolve", "dead"]]));
    expect(live.recent.find(job => job.status === "dead")?.error).toBe("geokoder niedostępny");
    expect(live.recent.find(job => job.status === "done")?.error).toBeNull();
    expect(live.doneLastHour).toBe(1);
    expect(live.queued).toEqual({ total: 1, due: 0 });
    expect(JSON.stringify(live)).not.toContain("payload");

    const config = loadConfig({ ENGINE_ENV: "development" });
    const response = handleControl(db, config, { method: "GET", path: "/api/live", query: new URLSearchParams(), body: {}, actor: "test" });
    expect(response.status).toBe(200);
    expect((response.body as { running: unknown[] }).running).toHaveLength(1);
  });
});
