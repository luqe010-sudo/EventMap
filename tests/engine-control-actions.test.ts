import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((target: string) => { throw new Error(`REDIRECT ${target}`); });
vi.mock("next/navigation", () => ({ redirect: (target: string) => redirect(target) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/engine-control", async importOriginal => {
  const actual = await importOriginal<typeof import("../lib/engine-control")>();
  return { ...actual, engineCommand: vi.fn(async () => ({})) };
});

import { engineAgentAction, engineSourceAction } from "../lib/engine-control-actions";
import { engineCommand, EngineUnavailableError } from "../lib/engine-control";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function target(action: (data: FormData) => Promise<void>, values: Record<string, string>) {
  await expect(action(form(values))).rejects.toThrow(/^REDIRECT /);
  return new URL(String(redirect.mock.calls.at(-1)?.[0]), "http://x");
}

beforeEach(() => vi.clearAllMocks());

describe("Event Engine panel actions", () => {
  it("return to the tab (and source filter) the form was submitted from", async () => {
    let url = await target(engineSourceAction, { id: "5", action: "recheck", tab: "sources", sources: "failing" });
    expect(url.pathname).toBe("/admin/engine");
    expect(url.searchParams.get("tab")).toBe("sources");
    expect(url.searchParams.get("sources")).toBe("failing");
    expect(url.searchParams.get("notice")).toContain("Źródło #5");

    url = await target(engineAgentAction, { agent: "crawler", action: "pause", tab: "agents" });
    expect(url.searchParams.get("tab")).toBe("agents");
    expect(engineCommand).toHaveBeenCalledWith("/api/agents/crawler/pause", expect.anything());
  });

  it("ignores unknown tabs and keeps the tab on errors", async () => {
    let url = await target(engineSourceAction, { id: "5", action: "recheck", tab: "<script>", sources: "x&y" });
    expect(url.searchParams.has("tab")).toBe(false);
    expect(url.searchParams.has("sources")).toBe(false);

    url = await target(engineAgentAction, { agent: "BAD!", action: "pause", tab: "agents" });
    expect(url.searchParams.get("error")).toBe("Nieprawidłowy agent.");
    expect(url.searchParams.get("tab")).toBe("agents");

    vi.mocked(engineCommand).mockRejectedValueOnce(new EngineUnavailableError("Silnik niedostępny"));
    url = await target(engineSourceAction, { id: "5", action: "pause", tab: "sources" });
    expect(url.searchParams.get("error")).toBe("Silnik niedostępny");
    expect(url.searchParams.get("tab")).toBe("sources");
  });
});
