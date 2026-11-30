import { describe, expect, it } from "vitest";
import { classifyEventForDiscovery } from "@/lib/event-classification";

describe("discovery evidence", () => {
  it("recognizes independent intents without treating every concert as a date", () => {
    const concert = classifyEventForDiscovery({ title: "Koncert plenerowy", categorySlug: "koncerty" });
    expect(concert.moods).toEqual(new Set(["music", "culture", "outdoor"]));
    expect(concert.audiences.size).toBe(0);
    expect(classifyEventForDiscovery({ title: "Koncert przy świecach" }).moods.has("romantic")).toBe(true);
  });

  it("honors explicit restrictions over categories and tags", () => {
    const restricted = classifyEventForDiscovery({
      title: "Warsztaty 18+ – nie można przyjść z psem", categorySlug: "rodzinne", tags: ["dla-dzieci", "z-psem"]
    });
    expect(restricted.audiences.size).toBe(0);
    expect(restricted.features.has("with-dog")).toBe(false);
    expect(classifyEventForDiscovery({ title: "Wystawa o psach", categorySlug: "kultura" }).features.size).toBe(0);
  });

  it("leaves conflicting venue tags unknown and accepts explicit indoor evidence", () => {
    expect(classifyEventForDiscovery({ title: "Targi", tags: ["plenerowe", "pod-dachem"] }).moods.size).toBe(0);
    expect(classifyEventForDiscovery({ title: "Targi w hali", tags: ["plenerowe"] }).moods).toEqual(new Set(["indoor"]));
  });
});
