import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createOpencodeProvider, OPENCODE_LIMIT_PAUSE_MS } from "../src/ai/opencode-provider.ts";
import { AiCallError, AiLimitError, type AiProvider, type AiRequest } from "../src/ai/provider.ts";
import { createAiProvider, promptFits, withFallback } from "../src/ai/providers.ts";
import { loadConfig } from "../src/config.ts";

const request: AiRequest = {
  label: "rewrite", instructions: "Napisz opis.", data: "1. Koncert",
  schema: { type: "object" }, model: "deepseek-v4.1-flash-free", effort: "low", timeoutMs: 60_000
};

const config = loadConfig({ ENGINE_ENV: "development", ENGINE_AI_PROVIDER: "opencode", ENGINE_DATA_DIR: path.join(os.tmpdir(), "mapaimprez-oc-test"), ENGINE_AI_OPENCODE_BIN: process.execPath });

/** opencode that logs a limit error and then keeps retrying until it is killed. */
function retryingSpawn(stderr: string, spawned: { n: number; killed: number }) {
  return (() => {
    spawned.n += 1;
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      kill: () => { spawned.killed += 1; setImmediate(() => child.emit("close", null)); return true; }
    });
    child.stdin.on("finish", () => { setImmediate(() => child.stderr.write(stderr)); });
    child.stdin.resume();
    return child;
  }) as never;
}

const LIMIT_LOG = "timestamp=2026-12-01T15:41:11.631Z level=ERROR run=x message=\"stream error\" providerID=opencode error.error=\"AI_APICallError: Free usage limit reached\"\n";

function fake(name: string, opts: { ok?: () => boolean; run?: (r: AiRequest) => Promise<unknown>; context?: number | null } = {}): AiProvider & { calls: AiRequest[] } {
  const calls: AiRequest[] = [];
  return {
    name, calls, callOverheadTokens: 100, contextTokens: opts.context ?? null, supportsWorkspace: false,
    available: () => (opts.ok ?? (() => true))() ? { ok: true, reason: null } : { ok: false, reason: `${name} niedostępny` },
    run: async r => { calls.push(r); const output = opts.run ? await opts.run(r) : { by: name }; return { output, inputTokens: 1, outputTokens: 1, model: r.model, durationMs: 1 }; }
  };
}

describe("OpenCode usage limit", () => {
  it("stops opencode at the first limit error instead of waiting for the timeout, then pauses", async () => {
    let clock = Date.parse("2026-12-01T16:00:00Z");
    const spawned = { n: 0, killed: 0 };
    const provider = createOpencodeProvider(config, { spawnImpl: retryingSpawn(LIMIT_LOG, spawned), vpnUp: () => true, now: () => clock });
    const started = Date.now();
    const error = await provider.run(request).catch(e => e);
    expect(error).toBeInstanceOf(AiLimitError);
    expect(String(error.message)).toMatch(/limit/i);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(spawned.killed).toBe(1);
    expect(provider.available()).toMatchObject({ ok: false, reason: expect.stringMatching(/Darmowy limit OpenCode/) });
    await expect(provider.run(request)).rejects.toBeInstanceOf(AiLimitError);
    expect(spawned.n).toBe(1);
    clock += OPENCODE_LIMIT_PAUSE_MS + 1;
    expect(provider.available().ok).toBe(true);
  });

  it("does not treat other error logs as a limit", async () => {
    const spawned = { n: 0, killed: 0 };
    const provider = createOpencodeProvider(config, { spawnImpl: retryingSpawn("level=ERROR message=\"Failed to fetch models.dev\" TimeoutError\n", spawned), vpnUp: () => true });
    const error = await provider.run({ ...request, timeoutMs: 300 }).catch(e => e);
    expect(error).not.toBeInstanceOf(AiLimitError);
    expect(String(error.message)).toMatch(/limit czasu/);
  });
});

describe("AI fallback", () => {
  it("is built from ENGINE_AI_FALLBACK_PROVIDER=ollama around the main backend", () => {
    const withOllama = loadConfig({ ENGINE_ENV: "development", ENGINE_AI_PROVIDER: "opencode", ENGINE_AI_FALLBACK_PROVIDER: "ollama" });
    expect(withOllama.aiFallbackModel).toBe("qwen3:4b");
    expect(createAiProvider(withOllama)?.name).toBe("opencode");
    expect(loadConfig({ ENGINE_ENV: "development" }).aiFallbackProvider).toBe("off");
  });

  it("retries a limit-refused call on the fallback with the fallback's model", async () => {
    const primary = fake("opencode", { run: async () => { throw new AiLimitError("limit"); } });
    const spare = fake("ollama", { context: 12_288 });
    const result = await withFallback(primary, spare, "qwen3:4b").run(request);
    expect(result).toMatchObject({ output: { by: "ollama" }, model: "qwen3:4b", provider: "ollama" });
  });

  it("does not retry other failures, and does not retry a prompt too big for the fallback", async () => {
    const broken = fake("opencode", { run: async () => { throw new AiCallError("zły JSON"); } });
    const spare = fake("ollama", { context: 12_288 });
    await expect(withFallback(broken, spare, "qwen3:4b").run(request)).rejects.toThrow(/zły JSON/);
    const limited = fake("opencode", { run: async () => { throw new AiLimitError("limit"); } });
    await expect(withFallback(limited, spare, "qwen3:4b").run({ ...request, data: "x".repeat(40_000) })).rejects.toBeInstanceOf(AiLimitError);
    expect(spare.calls).toHaveLength(0);
  });

  it("routes everything to the fallback while the main backend is paused, with the fallback's batch sizes", async () => {
    let paused = true;
    const primary = fake("opencode", { ok: () => !paused, context: 40_000 });
    const spare = fake("ollama", { context: 12_288 });
    const provider = withFallback(primary, spare, "qwen3:4b");
    expect(provider.available().ok).toBe(true);
    expect(provider.contextTokens).toBe(12_288);
    await provider.run(request);
    expect(primary.calls).toHaveLength(0);
    paused = false;
    expect(provider.contextTokens).toBe(40_000);
    await provider.run(request);
    expect(primary.calls).toHaveLength(1);
  });

  it("is unavailable only when both are, and never moves file-editing repairs", async () => {
    const primary = fake("opencode", { ok: () => false });
    const spare = fake("ollama", { ok: () => false });
    const provider = withFallback(primary, spare, "qwen3:4b");
    expect(provider.available()).toMatchObject({ ok: false, reason: expect.stringMatching(/Rezerwa \(ollama\)/) });
    await provider.run({ ...request, mode: "workspace", cwd: "." });
    expect(primary.calls).toHaveLength(1);
    expect(spare.calls).toHaveLength(0);
  });

  it("estimates whether a prompt fits a context window", () => {
    expect(promptFits(request, { contextTokens: 12_288, callOverheadTokens: 800 })).toBe(true);
    expect(promptFits({ ...request, data: "x".repeat(30_000) }, { contextTokens: 12_288, callOverheadTokens: 800 })).toBe(false);
    expect(promptFits({ ...request, data: "x".repeat(300_000) }, { contextTokens: null, callOverheadTokens: 0 })).toBe(true);
  });
});
