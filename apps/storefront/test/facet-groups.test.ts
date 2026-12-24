import { describe, expect, it } from "vitest";
import { facetGroups } from "../src/lib/catalog/facet-groups.ts";
import { NO_FILTERS } from "../src/lib/catalog/meili.ts";
import { specRows } from "../src/lib/catalog/product-detail.ts";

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

  // Issue 1818: staff cleared the Bangla label (stored as ""), or it was never typed.
  it.each([
    ["Signal", "", "সিগন্যাল"],
    ["Signal", undefined, "সিগন্যাল"],
    ["Zoom", "", "Zoom"],
    ["Signal", "সংকেত", "সংকেত"],
  ])(
    "the name %s with Bangla %j is the same word in the filter and the spec table",
    (en, bn, word) => {
      const attribute = { key: "signal", label: { en, bn }, type: "enum", options: [] };
      const [group] = facetGroups({
        facets: { "attrs.signal": { ip: 5 } },
        definitions: [{ ...attribute, display: "checkbox" }] as never,
        brands: [],
        filters: NO_FILTERS,
        locale: "bn",
        labels,
      });
      const [row] = specRows(
        { attribute_values: [{ value_text: "ip", attribute }] } as never,
        "bn",
      );
      expect([group!.label, row!.label]).toEqual([word, word]);
    },
  );
});
