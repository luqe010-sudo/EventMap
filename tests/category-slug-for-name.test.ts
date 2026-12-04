import { describe, expect, it } from "vitest";
import { categorySlugForName } from "../lib/slugs";

const options = [
  { name: "Teatr i spektakle", slug: "teatr" },
  { name: "Stand-up i kabaret", slug: "stand-up" },
  { name: "Festyny i pikniki", slug: "festyny" },
  { name: "Koncerty", slug: "koncerty" }
];

describe("categorySlugForName", () => {
  it("uses the database slug, not the slugified name", () => {
    expect(categorySlugForName("Teatr i spektakle", options)).toBe("teatr");
    expect(categorySlugForName("Stand-up i kabaret", options)).toBe("stand-up");
    expect(categorySlugForName("festyny i pikniki ", options)).toBe("festyny");
  });

  it("falls back to the slugified name for a name missing from the list", () => {
    expect(categorySlugForName("Koncerty")).toBe("koncerty");
    expect(categorySlugForName("Motoryzacja", options)).toBe("motoryzacja");
  });
});
