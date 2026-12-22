import { describe, expect, it } from "vitest";
import { facetGroups } from "../src/lib/catalog/facet-groups.ts";
import { NO_FILTERS } from "../src/lib/catalog/meili.ts";

describe("facetGroups option labels (issue 765)", () => {
  const labels = { brand: "Brand", yes: "Yes", no: "No" };
  const def = (options: { value: string; label?: { en: string } }[]) =>
    [
      { key: "signal", label: { en: "Signal" }, type: "enum", options, display: "checkbox" },
    ] as const;

  it("an option without a label shows in display case, never the raw key", () => {
    const groups = facetGroups({
      facets: { "attrs.signal": { ip: 5, hd_analog: 3, hybrid: 1 } },
      definitions: def([{ value: "hybrid", label: { en: "Hybrid" } }]),
      brands: [],
      filters: NO_FILTERS,
      locale: "en",
      labels,
    });
    const signal = groups.find((g) => g.param === "attr_signal")!;
    expect(signal.options.map((o) => o.label)).toEqual(["IP", "HD analog", "Hybrid"]);
  });
});
