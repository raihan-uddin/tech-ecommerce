import { describe, expect, it } from "vitest";
import { addResearch, researchProblems } from "../src/research.ts";
import { research } from "./fixtures.ts";

describe("research batches", () => {
  const ok = { ...research({ id: 7 }) } as Record<string, unknown>;
  delete ok.erp_sell_price;

  it("accepts a row that follows RESEARCH_BRIEF.md", () => {
    expect(researchProblems(ok, ["shop.example"])).toEqual([]);
  });

  it("rejects price fields, unknown categories and the client's own website", () => {
    expect(researchProblems({ ...ok, sell_price: "100" }, [])).toContain("has a price field");
    expect(researchProblems({ ...ok, category: "Cameras" }, [])).toContain(
      'unknown category "Cameras"',
    );
    expect(
      researchProblems({ ...ok, source_url: "https://www.shop.example/p/1" }, ["shop.example"]),
    ).toContain("source_url is the client's own website");
    expect(researchProblems({ ...ok, image_url: "http://x.example/a.png" }, [])).toContain(
      "image_url is not null or an https URL",
    );
  });

  it("replaces same-id rows, appends new ones, and never lowers confidence", () => {
    const existing = [
      research({ id: 1, confidence: "low" }),
      research({ id: 2, confidence: "high" }),
    ];
    const result = addResearch(existing, [
      research({ id: 1, confidence: "high", name: "Better" }),
      research({ id: 2, confidence: "low", name: "Worse" }),
      research({ id: 3 }),
    ]);
    expect(result).toMatchObject({ replaced: 1, added: 1, kept: 1 });
    expect(result.rows.map((r) => [r.id, r.name])).toEqual([
      [1, "Better"],
      [2, existing[1]!.name],
      [3, existing[1]!.name],
    ]);
  });
});
