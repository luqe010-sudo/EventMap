import { afterEach, describe, expect, it } from "vitest";
import { supervisorAgent } from "../src/agents/ops.ts";
import { PermanentError, type Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { CONSOLE_KEEP_ROWS, consoleEmit, readConsole, shortUrl, summarizeResult, withJobScope } from "../src/console.ts";
import { consolePayload, handleControl } from "../src/control.ts";
import { openDb } from "../src/db.ts";
import { createFetcher } from "../src/net/fetcher.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { registerSource } from "../src/sources.ts";
import { log } from "../src/store.ts";

const services: Services = { publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined, catalog: async () => null };
const offline = { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true };
const handlers = supervisorAgent.handlers as Record<string, unknown>;

afterEach(() => {
  delete handlers["test.boom"];
  delete handlers["test.ok"];
});

describe("live console", () => {
  it("records job start, finish with a result summary, and failures — tagged with job, agent and subject", async () => {
    const db = openDb(":memory:");
    const source = registerSource(db, { url: "https://gok.example.pl", discoveredVia: "test" })!;
    handlers["test.ok"] = async (_job: unknown, ctx: { log: (level: string, message: string) => void }) => {
      ctx.log("info", "Znaleziono kalendarz");
      return { found: 12, published: 3, nested: { skip: true }, items: [1, 2] };
    };
    handlers["test.boom"] = async () => { throw new PermanentError("strona zwróciła 500"); };
    const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "development" }), offline, services);

    const okId = enqueue(db, "supervisor", "test.ok", { sourceId: source.id });
    await runtime.runJob(claim(db, ["supervisor"], "w", 60_000)!);
    const boomId = enqueue(db, "supervisor", "test.boom", {});
    await runtime.runJob(claim(db, ["supervisor"], "w", 60_000)!);

    const { entries } = readConsole(db, 0, 100);
    expect(entries.map(entry => [entry.kind, entry.job_type])).toEqual([
      ["start", "test.ok"], ["log", "test.ok"], ["done", "test.ok"], ["start", "test.boom"], ["fail", "test.boom"]
    ]);
    const done = entries.find(entry => entry.kind === "done")!;
    expect(done).toMatchObject({ job_id: okId, agent: "supervisor", subject: "gok.example.pl", level: "ok", text: "found: 12 · published: 3 · items: 2" });
    expect(done.ms).toBeGreaterThanOrEqual(0);
    expect(entries.find(entry => entry.kind === "log")).toMatchObject({ job_id: okId, text: "Znaleziono kalendarz" });
    expect(entries.find(entry => entry.kind === "fail")).toMatchObject({ job_id: boomId, level: "error", text: "strona zwróciła 500" });
    // The failure is also in the 30-day activity log, but only once in the console.
    expect(db.prepare("SELECT COUNT(*) AS n FROM activity WHERE message LIKE '%strona zwróciła 500%'").get()).toEqual({ n: 1 });
  });

  it("logs every request with status, size and time, tagged with the job that made it", async () => {
    const db = openDb(":memory:");
    const config = { ...loadConfig({}), hostMinIntervalMs: 0 };
    const fetchImpl = (async (input: URL | string | Request) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /tajne", { status: 200 });
      return new Response("x".repeat(4096), { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const fetcher = createFetcher(db, config, { fetchImpl, resolve: async () => ["51.83.1.1"], sleep: async () => undefined, vpnUp: null });
    await withJobScope({ jobId: 7, jobType: "crawl.source", agent: "crawler" }, async () => {
      await fetcher.get("https://gok.example.pl/wydarzenia?page=2");
      await expect(fetcher.get("https://gok.example.pl/tajne")).rejects.toMatchObject({ code: "robots" });
    });
    const fetches = readConsole(db, 0, 100).entries.filter(entry => entry.kind === "fetch");
    expect(fetches).toHaveLength(2);
    expect(fetches[0]).toMatchObject({ job_id: 7, agent: "crawler", level: "debug", text: "GET gok.example.pl/wydarzenia?page=2 → 200 · 4 KB" });
    expect(fetches[1]).toMatchObject({ job_id: 7, level: "warn" });
    expect(fetches[1].text).toContain("robots.txt");
  });

  it("serves entries after a cursor with a pulse, and keeps the table bounded", () => {
    const db = openDb(":memory:");
    const config = loadConfig({ ENGINE_ENV: "development" });
    log(db, "info", "supervisor", "pierwszy");
    log(db, "warn", "legal", "drugi");
    const first = consolePayload(db, config, null);
    expect(first.entries.map(entry => entry.text)).toEqual(["pierwszy", "drugi"]);
    expect(first.kill.active).toBe(false);
    expect(first.queued).toEqual({ total: 0, due: 0 });

    log(db, "info", null, "trzeci");
    const response = handleControl(db, config, { method: "GET", path: "/api/console", query: new URLSearchParams({ after: String(first.cursor) }), body: {}, actor: "test" });
    expect(response.status).toBe(200);
    const next = response.body as ReturnType<typeof consolePayload>;
    expect(next.entries.map(entry => entry.text)).toEqual(["trzeci"]);
    expect(next.cursor).toBeGreaterThan(first.cursor);
    const idle = handleControl(db, config, { method: "GET", path: "/api/console", query: new URLSearchParams({ after: String(next.cursor) }), body: {}, actor: "test" }).body as ReturnType<typeof consolePayload>;
    expect(idle.entries).toEqual([]);
    expect(idle.cursor).toBe(next.cursor);

    for (let index = 0; index < CONSOLE_KEEP_ROWS + 400; index += 1) consoleEmit(db, { kind: "log", level: "debug", text: `x${index}` });
    const rows = (db.prepare("SELECT COUNT(*) AS n FROM console").get() as { n: number }).n;
    expect(rows).toBeLessThanOrEqual(CONSOLE_KEEP_ROWS + 200);
  });

  it("summarizes results and shortens URLs", () => {
    expect(summarizeResult(undefined)).toBe("");
    expect(summarizeResult({ enabled: ["a", "b"], ok: true, skipped: false, score: 0.876 })).toBe("enabled: 2 · ok · skipped: nie · score: 0.88");
    expect(shortUrl("https://example.pl/")).toBe("example.pl");
    expect(shortUrl("https://example.pl/a/b?c=1")).toBe("example.pl/a/b?c=1");
  });
});
