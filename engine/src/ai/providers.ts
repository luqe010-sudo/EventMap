// Picks the AI backend from ENGINE_AI_PROVIDER, with an optional local fallback
// (ENGINE_AI_FALLBACK_PROVIDER=ollama) used while the main backend is unavailable or out of quota.

import type { AiTask } from "./settings.ts";
import type { EngineConfig } from "../config.ts";
import { createOllamaProvider, createOpenAiCompatibleProvider } from "./http-provider.ts";
import { createOpencodeProvider } from "./opencode-provider.ts";
import { type AiProvider, type AiRequest, AiLimitError, createCodexProvider } from "./provider.ts";

function createPrimary(config: EngineConfig): AiProvider | null {
  switch (config.aiProvider) {
    case "codex": return createCodexProvider(config);
    case "ollama": return createOllamaProvider(config);
    case "openai": return createOpenAiCompatibleProvider(config);
    case "opencode": return createOpencodeProvider(config);
    default: return null;
  }
}

export function createAiProvider(config: EngineConfig): AiProvider | null {
  const primary = createPrimary(config);
  if (!primary || config.aiFallbackProvider !== "ollama" || config.aiProvider === "ollama") return primary;
  const fallback = createOllamaProvider({ ...config, aiProvider: "ollama", aiBaseUrl: config.aiFallbackBaseUrl });
  return withFallback(primary, fallback, config.aiFallbackModel);
}

/** Rough prompt size in tokens (Polish text ≈ 2.5 characters per token) plus room for the answer. */
export function promptFits(request: Pick<AiRequest, "instructions" | "data" | "schema">, provider: Pick<AiProvider, "contextTokens" | "callOverheadTokens">): boolean {
  if (!provider.contextTokens) return true;
  const chars = request.instructions.length + request.data.length + JSON.stringify(request.schema).length;
  return Math.ceil(chars / 2.5) + provider.callOverheadTokens + 1_500 <= provider.contextTokens;
}

/**
 * Main backend first; while it is unavailable (paused after a usage limit, VPN down) every call goes
 * to the fallback with the fallback's model, and batch sizes follow the fallback's context window.
 * A call refused for a usage limit is retried once on the fallback when its prompt fits there.
 * File-editing repairs never move to the fallback.
 */
export function withFallback(primary: AiProvider, fallback: AiProvider, fallbackModel: string): AiProvider {
  const active = () => primary.available().ok ? primary : fallback.available().ok ? fallback : primary;
  return {
    name: primary.name,
    get callOverheadTokens() { return active().callOverheadTokens; },
    get contextTokens() { return active().contextTokens; },
    supportsWorkspace: primary.supportsWorkspace,
    available() {
      const main = primary.available();
      if (main.ok) return main;
      const spare = fallback.available();
      return spare.ok ? spare : { ok: false, reason: `${main.reason ?? "niedostępny"} Rezerwa (${fallback.name}): ${spare.reason ?? "niedostępna"}` };
    },
    async run(request) {
      if ((request.mode ?? "answer") !== "answer") return primary.run(request);
      if (primary.available().ok) {
        try {
          return await primary.run(request);
        } catch (error) {
          if (!(error instanceof AiLimitError) || !fallback.available().ok || !promptFits(request, fallback)) throw error;
        }
      } else if (!fallback.available().ok) {
        return primary.run(request);
      }
      const result = await fallback.run({ ...request, model: fallbackModel });
      return { ...result, provider: fallback.name };
    }
  };
}

/** Model for one AI task: ENGINE_AI_TASK_MODELS entry, else ENGINE_AI_MODEL (repairs: ENGINE_AI_REPAIR_MODEL). */
export function modelForTask(config: Pick<EngineConfig, "aiModel" | "aiRepairModel" | "aiTaskModels">, task: AiTask): string {
  return config.aiTaskModels[task] ?? (task === "repair" ? config.aiRepairModel : config.aiModel);
}
