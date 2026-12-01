// HTTP AI providers: a local Ollama server (default, free, nothing leaves the computer)
// and any OpenAI-compatible chat API (Groq, OpenRouter, Gemini, LM Studio, llama.cpp).
// Same safety rules as the Codex backend:
// - untrusted page text is fenced with a random boundary (buildPrompt);
// - the model gets no tools, no files and no network — it only returns JSON;
// - the answer must match a JSON Schema, and callers verify every value again;
// - requests carry no identifying headers; a remote endpoint is used only while the
//   VPN guard (ENGINE_REQUIRE_VPN_INTERFACE) is up, a loopback endpoint always.
// Calls are serialised per process: one model run at a time (one GPU).

import type { EngineConfig } from "../config.ts";
import { egressGuard, VPN_DOWN_MESSAGE } from "../net/egress.ts";
import { AiCallError, type AiProvider, type AiRequest, type AiResult, buildPrompt, parseJsonAnswer, serialised } from "./provider.ts";

/** Instructions and safety rules added to every prompt (~600 tokens); the fenced data comes on top. */
export const HTTP_CALL_OVERHEAD_TOKENS = 800;
/** After a refused connection the provider reports itself unavailable for this long (no quota burnt on a dead server). */
const DOWN_FOR_MS = 60_000;

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host === "localhost" || host === "::1" || /^127\./.test(host);
  } catch {
    return false;
  }
}

/** Thinking models answer in a separate channel; for short JSON answers thinking only burns time. */
function thinkingModel(model: string): boolean {
  return /^(qwen3|deepseek-r1|magistral)/i.test(model.replace(/^.*\//, ""));
}

type FetchLike = typeof fetch;

type Deps = { fetchImpl?: FetchLike; now?: () => number; vpnUp?: (() => boolean) | null };

type Transport = (request: AiRequest, prompt: string, signal: AbortSignal) => Promise<{ text: string; input: number; output: number; truncated: boolean }>;

function connectionRefused(error: unknown): boolean {
  const text = `${error instanceof Error ? error.message : String(error)} ${String((error as { cause?: { code?: string } })?.cause?.code ?? "")}`;
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|fetch failed|connect/i.test(text);
}

function createHttpProvider(name: string, config: EngineConfig, baseUrl: string, transport: (fetchImpl: FetchLike) => Transport, deps: Deps): AiProvider {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const vpnUp = isLoopbackUrl(baseUrl) ? null : deps.vpnUp !== undefined ? deps.vpnUp : egressGuard(config.requireVpnInterface);
  const send = transport(fetchImpl);
  let downUntil = 0;
  return {
    name,
    callOverheadTokens: HTTP_CALL_OVERHEAD_TOKENS,
    contextTokens: config.aiContextTokens,
    supportsWorkspace: false,
    available() {
      if (vpnUp && !vpnUp()) return { ok: false, reason: VPN_DOWN_MESSAGE };
      if (now() < downUntil) return { ok: false, reason: `Serwer AI (${new URL(baseUrl).host}) nie odpowiada — ponowna próba za chwilę.` };
      return { ok: true, reason: null };
    },
    run(request) {
      return serialised(async (): Promise<AiResult> => {
        if ((request.mode ?? "answer") !== "answer") throw new AiCallError(`Dostawca ${name} nie edytuje plików (naprawy kodu tylko z ENGINE_AI_PROVIDER=codex).`);
        if (vpnUp && !vpnUp()) throw new AiCallError(VPN_DOWN_MESSAGE);
        const started = now();
        let reply;
        try {
          reply = await send(request, buildPrompt(request.instructions, request.data), AbortSignal.timeout(request.timeoutMs));
        } catch (error) {
          // Model not pulled yet (404) or the model server crashed (5xx, e.g. a CUDA driver too old for
          // this Ollama build): no point asking again for a while.
          if (error instanceof AiCallError && /HTTP (404|5\d\d)/.test(error.message)) downUntil = now() + 10 * DOWN_FOR_MS;
          if (error instanceof AiCallError) throw error;
          if ((error as Error)?.name === "TimeoutError") throw new AiCallError(`${name} przekroczył limit czasu (${Math.round(request.timeoutMs / 1000)} s).`);
          if (connectionRefused(error)) downUntil = now() + DOWN_FOR_MS;
          throw new AiCallError(`${name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
        }
        const tokens = reply.input + reply.output;
        if (reply.truncated) throw new AiCallError(`${name}: odpowiedź ucięta (za mały kontekst ENGINE_AI_CONTEXT_TOKENS albo za duża paczka).`, tokens);
        let output: unknown;
        try { output = parseJsonAnswer(reply.text); } catch { throw new AiCallError(`Odpowiedź ${name} nie jest poprawnym JSON.`, tokens); }
        return { output, inputTokens: reply.input, outputTokens: reply.output, model: request.model, durationMs: now() - started };
      });
    }
  };
}

const SYSTEM_MESSAGE = "Jesteś modułem ekstrakcji danych. Odpowiadasz wyłącznie jednym obiektem JSON zgodnym z podanym schematem, bez komentarzy.";

async function readError(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  return `HTTP ${response.status} ${body.replace(/\s+/g, " ").slice(0, 300)}`;
}

/** Ollama native API: structured output (`format`), context size (`num_ctx`) and thinking off. */
export function createOllamaProvider(config: EngineConfig, deps: Deps = {}): AiProvider {
  const baseUrl = (config.aiBaseUrl ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, "").replace(/\/v1$/, "");
  return createHttpProvider("ollama", config, baseUrl, fetchImpl => async (request, prompt, signal) => {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: [{ role: "system", content: SYSTEM_MESSAGE }, { role: "user", content: prompt }],
      stream: false,
      format: request.schema,
      keep_alive: "30m",
      options: { num_ctx: config.aiContextTokens, temperature: 0 }
    };
    if (thinkingModel(request.model)) body.think = false;
    const response = await fetchImpl(`${baseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    if (!response.ok) throw new AiCallError(`ollama: ${await readError(response)}`);
    const data = await response.json() as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number; done_reason?: string };
    return { text: data.message?.content ?? "", input: data.prompt_eval_count ?? 0, output: data.eval_count ?? 0, truncated: data.done_reason === "length" };
  }, deps);
}

/** Any OpenAI-compatible /chat/completions endpoint. Falls back to plain JSON mode when json_schema is not supported. */
export function createOpenAiCompatibleProvider(config: EngineConfig, deps: Deps = {}): AiProvider {
  const baseUrl = (config.aiBaseUrl ?? "").replace(/\/+$/, "");
  let schemaSupported = true;
  return createHttpProvider("openai", config, baseUrl || "http://invalid", fetchImpl => async (request, prompt, signal) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (config.aiApiKey) headers.authorization = `Bearer ${config.aiApiKey}`;
    const call = (withSchema: boolean) => fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST", headers, signal,
      body: JSON.stringify({
        model: request.model,
        temperature: 0,
        messages: [
          { role: "system", content: withSchema ? SYSTEM_MESSAGE : `${SYSTEM_MESSAGE}\nSchemat JSON odpowiedzi:\n${JSON.stringify(request.schema)}` },
          { role: "user", content: prompt }
        ],
        response_format: withSchema ? { type: "json_schema", json_schema: { name: "answer", schema: request.schema } } : { type: "json_object" }
      })
    });
    let response = await call(schemaSupported);
    if (!response.ok && schemaSupported && response.status === 400) {
      const detail = await response.text().catch(() => "");
      if (/response_format|json_schema|schema/i.test(detail)) { schemaSupported = false; response = await call(false); }
      else throw new AiCallError(`openai: HTTP 400 ${detail.replace(/\s+/g, " ").slice(0, 300)}`);
    }
    if (!response.ok) throw new AiCallError(`openai: ${await readError(response)}`);
    const data = await response.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const choice = data.choices?.[0];
    return { text: choice?.message?.content ?? "", input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0, truncated: choice?.finish_reason === "length" };
  }, deps);
}
