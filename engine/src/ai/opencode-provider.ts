// OpenCode CLI backend: the free models of OpenCode's hosted gateway ("opencode/<model>").
// Free-tier models are served only to a standard opencode session (its own agent prompt and
// tool list; a replaced prompt or removed tools get "Free usage limit reached"), so the engine
// runs `opencode run` as a child process — the same way the Codex backend works:
// - the prompt goes through stdin with the data fenced by a random boundary (buildPrompt);
// - every permission is "ask": tools stay in the request, but `opencode run` has nobody to
//   ask, so every tool call (shell, file write/read, web fetch) is rejected — verified
//   2026-12-01 with an injected "run bash / write a file / fetch a URL" prompt: all rejected;
// - it runs in an empty, neutral directory (the path is sent in opencode's prompt, so it
//   must not contain the Windows user name or project name) and an isolated opencode home:
//   no owner config, plugins, logins, AGENTS.md/CLAUDE.md rules or session history; each
//   call gets a fresh data dir that is deleted afterwards;
// - a minimal environment (no Supabase/control secrets), sharing and autoupdate off,
//   no title-generation call (the data is sent once);
// - remote service: used only while the VPN guard (ENGINE_REQUIRE_VPN_INTERFACE) is up.
// The answer must be JSON matching the schema; callers verify every value again.
// Usage limit (2026-12-01): when the free tier is used up, the gateway answers "Free usage limit
// reached" and opencode keeps retrying silently until our timeout (180 s per call, a worker slot
// each). Error logs go to stderr (--print-logs --log-level ERROR); the first limit error stops the
// child at once and the provider pauses for OPENCODE_LIMIT_PAUSE_MS (calls go to the fallback).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineConfig } from "../config.ts";
import { egressGuard, VPN_DOWN_MESSAGE } from "../net/egress.ts";
import { AiCallError, AiLimitError, type AiProvider, type AiRequest, type AiResult, buildPrompt, parseJsonAnswer, safeChildEnv, serialised } from "./provider.ts";

/** opencode's own agent prompt and tool definitions (~8 tys. tokenów, zmierzone) + fenced-data rules. */
export const OPENCODE_CALL_OVERHEAD_TOKENS = 9_000;
/** Free models have large windows; this keeps decide batches and page text at the Codex sizes. */
export const OPENCODE_CONTEXT_TOKENS = 40_000;
/** After a usage-limit answer the provider reports itself unavailable for this long (then one quick probe). */
export const OPENCODE_LIMIT_PAUSE_MS = 30 * 60_000;

/** Usage-limit errors of the OpenCode gateway (free tier) and of the upstream model providers. */
export const OPENCODE_LIMIT_ERROR = /free usage limit|usage limit reached|rate.?limit|too many requests|quota exceeded|insufficient_quota/i;

/** Config passed via OPENCODE_CONFIG_CONTENT: standard agent, every tool call rejected, nothing shared. */
export function opencodeConfig(): string {
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    share: "disabled",
    autoupdate: false,
    snapshot: false,
    instructions: [],
    plugin: [],
    mcp: {},
    lsp: false,
    formatter: false,
    permission: { "*": "ask" }
  });
}

/** Neutral parent for the per-call work dir: drive root, not the user profile (whose path names the user). */
export function opencodeWorkRoot(): string {
  const root = path.join(path.parse(os.tmpdir()).root, "ai-work");
  try { mkdirSync(root, { recursive: true }); return root; } catch { return os.tmpdir(); }
}

/** "deepseek-v4.1-flash-free" → "opencode/deepseek-v4.1-flash-free"; "provider/model" is kept. */
export function opencodeModelId(model: string): string {
  if (!/^[\w.:/-]+$/.test(model)) throw new AiCallError(`Niepoprawna nazwa modelu opencode: ${model.slice(0, 80)}`);
  return model.includes("/") ? model : `opencode/${model}`;
}

/**
 * Explicit path (ENGINE_AI_OPENCODE_BIN), else on Windows the real opencode.exe of a global npm install
 * (started without a shell, so a timeout can stop it), else `opencode` from PATH.
 */
export function resolveOpencodeBinary(config: Pick<EngineConfig, "aiOpencodeBin">, env: Record<string, string | undefined> = process.env): string | null {
  if (config.aiOpencodeBin) return existsSync(config.aiOpencodeBin) ? config.aiOpencodeBin : null;
  if (process.platform === "win32") {
    const exe = env.APPDATA ? path.join(env.APPDATA, "npm", "node_modules", "opencode-ai", "bin", "opencode.exe") : null;
    return exe && existsSync(exe) ? exe : null;
  }
  return "opencode";
}

/** Stops the child and everything it started (Windows: the whole process tree). */
function stopTree(child: { pid?: number; kill(): boolean }): void {
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
  } else {
    child.kill();
  }
}

type OpencodeEvent = {
  type?: string;
  part?: { type?: string; text?: string; tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } } };
  error?: { name?: string; message?: string; data?: { message?: string } };
};

/** Reads `opencode run --format json` events: answer text, token usage and the first error. */
export function parseOpencodeEvents(jsonl: string): { text: string; input: number; output: number; error: string | null } {
  let text = "";
  let input = 0;
  let output = 0;
  let error: string | null = null;
  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let event: OpencodeEvent;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "text" && typeof event.part?.text === "string") text += event.part.text;
    const tokens = event.part?.tokens;
    if (tokens) {
      input += (tokens.input ?? 0) + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0);
      output += (tokens.output ?? 0) + (tokens.reasoning ?? 0);
    }
    if (event.type === "error" && !error) error = (event.error?.data?.message ?? event.error?.message ?? event.error?.name ?? "błąd opencode").slice(0, 400);
  }
  return { text, input, output, error };
}

/** Environment for the opencode child: the safe base plus an isolated opencode home. */
export function opencodeChildEnv(home: string, dataDir: string, source: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  return {
    ...safeChildEnv(source),
    XDG_CONFIG_HOME: path.join(home, "config"),
    XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_STATE_HOME: path.join(home, "state"),
    XDG_DATA_HOME: dataDir,
    OPENCODE_CONFIG_CONTENT: opencodeConfig(),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
    OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
    OPENCODE_DISABLE_SHARE: "1"
  } as NodeJS.ProcessEnv;
}

type Spawner = typeof spawn;
type Deps = { spawnImpl?: Spawner; vpnUp?: (() => boolean) | null; now?: () => number };

function clock(ms: number): string {
  return new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" }).format(ms);
}

export function createOpencodeProvider(config: EngineConfig, deps: Deps = {}): AiProvider {
  const spawnImpl = deps.spawnImpl ?? spawn;
  const now = deps.now ?? Date.now;
  const vpnUp = deps.vpnUp !== undefined ? deps.vpnUp : egressGuard(config.requireVpnInterface);
  const home = path.resolve(config.dataDir, "opencode");
  let limitedUntil = 0;
  return {
    name: "opencode",
    callOverheadTokens: OPENCODE_CALL_OVERHEAD_TOKENS,
    contextTokens: OPENCODE_CONTEXT_TOKENS,
    supportsWorkspace: false,
    available() {
      if (vpnUp && !vpnUp()) return { ok: false, reason: VPN_DOWN_MESSAGE };
      if (now() < limitedUntil) return { ok: false, reason: `Darmowy limit OpenCode wyczerpany — przerwa do ${clock(limitedUntil)}.` };
      return resolveOpencodeBinary(config) ? { ok: true, reason: null } : { ok: false, reason: "Nie znaleziono opencode CLI (ENGINE_AI_OPENCODE_BIN)." };
    },
    run(request) {
      return serialised(async (): Promise<AiResult> => {
        if ((request.mode ?? "answer") !== "answer") throw new AiCallError("Dostawca opencode nie edytuje plików (naprawy kodu tylko z ENGINE_AI_PROVIDER=codex).");
        if (vpnUp && !vpnUp()) throw new AiCallError(VPN_DOWN_MESSAGE);
        const bin = resolveOpencodeBinary(config);
        if (!bin) throw new AiCallError("Nie znaleziono opencode CLI.");
        if (now() < limitedUntil) throw new AiLimitError(`Darmowy limit OpenCode wyczerpany — przerwa do ${clock(limitedUntil)}.`);
        try {
          return await runOpencode(bin, home, request, spawnImpl, now);
        } catch (error) {
          if (error instanceof AiLimitError) limitedUntil = now() + OPENCODE_LIMIT_PAUSE_MS;
          throw error;
        }
      });
    }
  };
}

async function runOpencode(bin: string, home: string, request: AiRequest, spawnImpl: Spawner, now: () => number): Promise<AiResult> {
  mkdirSync(home, { recursive: true });
  const work = mkdtempSync(path.join(opencodeWorkRoot(), "w"));
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "mapaimprez-oc-data-"));
  const prompt = `${buildPrompt(request.instructions, request.data)}\n\nSchemat JSON odpowiedzi:\n${JSON.stringify(request.schema)}`;
  const args = ["run", "--pure", "--format", "json", "--print-logs", "--log-level", "ERROR", "--title", "ai", "-m", opencodeModelId(request.model), "--dir", work];
  const started = now();
  try {
    const { stdout, stderr, code, timedOut, limited } = await new Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean; limited: string | null }>((resolve, reject) => {
      const child = spawnImpl(bin, args, { cwd: work, env: opencodeChildEnv(home, dataDir), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let out = "";
      let err = "";
      let timedOut = false;
      let limited: string | null = null;
      const timer = setTimeout(() => { timedOut = true; stopTree(child); }, request.timeoutMs);
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (chunk: string) => { if (out.length < 5_000_000) out += chunk; });
      child.stderr!.setEncoding("utf8");
      child.stderr!.on("data", (chunk: string) => {
        if (err.length < 20_000) err += chunk;
        // opencode retries a refused call on its own; the first limit error is the answer.
        const hit = limited ? null : OPENCODE_LIMIT_ERROR.exec(err);
        if (hit) { limited = hit[0]; stopTree(child); }
      });
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); resolve({ stdout: out, stderr: err, code, timedOut, limited }); });
      child.stdin!.on("error", () => undefined);
      child.stdin!.end(prompt, "utf8");
    });
    const parsed = parseOpencodeEvents(stdout);
    const tokens = parsed.input + parsed.output;
    const limit = limited ?? (parsed.error && OPENCODE_LIMIT_ERROR.test(parsed.error) ? parsed.error : null);
    if (limit) throw new AiLimitError(`opencode: limit użycia (${limit.slice(0, 80)}).`, tokens);
    if (timedOut) throw new AiCallError(`opencode przekroczył limit czasu (${Math.round(request.timeoutMs / 1000)} s).`, tokens);
    if (parsed.error) throw new AiCallError(`opencode: ${parsed.error}`, tokens);
    if (code !== 0) throw new AiCallError(`opencode zakończył się kodem ${code}: ${stderr.replace(/\s+/g, " ").slice(-300)}`, tokens);
    if (!parsed.text.trim()) throw new AiCallError("opencode nie zwrócił odpowiedzi.", tokens);
    let output: unknown;
    try { output = parseJsonAnswer(extractJson(parsed.text)); } catch { throw new AiCallError("Odpowiedź opencode nie jest poprawnym JSON.", tokens); }
    return { output, inputTokens: parsed.input, outputTokens: parsed.output, model: request.model, durationMs: now() - started };
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
}

/** Free models sometimes wrap the object in prose or a code fence: keep the outermost {...}. */
export function extractJson(text: string): string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}
