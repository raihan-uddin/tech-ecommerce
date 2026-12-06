import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { CATALOGUE_ATTRIBUTES } from "../catalogue-attributes";
import { parseCategoryFacets } from "../category-facets";

const known = { categories: ["ip-camera", "nvr"], attributes: ["resolution_mp", "channels"] };

describe("parseCategoryFacets (#759)", () => {
  it("parses rows; display defaults to checkbox", () => {
    expect(
      parseCategoryFacets(
        [
          { category: "ip-camera", attribute: "resolution_mp", rank: "1", display: "" },
          { category: " nvr ", attribute: "channels", rank: "2", display: "range" },
        ],
        known,
      ),
    ).toEqual([
      { category: "ip-camera", attribute: "resolution_mp", rank: 1, display: "checkbox" },
      { category: "nvr", attribute: "channels", rank: 2, display: "range" },
    ]);
  });

  it("accepts chip", () => {
    expect(
      parseCategoryFacets(
        [{ category: "ip-camera", attribute: "resolution_mp", rank: "1", display: "chip" }],
        known,
      ),
    ).toEqual([{ category: "ip-camera", attribute: "resolution_mp", rank: 1, display: "chip" }]);
  });

  it("collects every problem and throws once", () => {
    expect(() =>
      parseCategoryFacets(
        [
          { category: "ip-cam", attribute: "resolution_mp", rank: "1", display: "checkbox" },
          { category: "nvr", attribute: "megapixels", rank: "x", display: "slider" },
          { category: "nvr", attribute: "channels", rank: "1", display: "checkbox" },
          { category: "nvr", attribute: "channels", rank: "2", display: "checkbox" },
        ],
        known,
      ),
    ).toThrow(
      [
        "Invalid category facets:",
        '  category-facets.csv row 2: unknown category "ip-cam"',
        '  category-facets.csv row 3: unknown attribute "megapixels"',
        "  category-facets.csv row 3: rank must be a whole number",
        "  category-facets.csv row 3: display must be checkbox, range or chip",
        "  category-facets.csv row 5: duplicate nvr/channels",
      ].join("\n"),
    );
  });
});

// Every client's config must be valid against its own category tree and the attribute set.
describe("clients/*/import/category-facets.csv", () => {
  const clientsDir = path.resolve(__dirname, "../../../../../clients");
  const parse = (text: string) => {
    const [head, ...lines] = text.trim().split(/\r?\n/);
    const cols = head!.split(",");
    return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i]!, v])));
  };
  const configured = readdirSync(clientsDir).filter((id) =>
    existsSync(path.join(clientsDir, id, "import", "category-facets.csv")),
  );

  it("at least one client has a facet config", () => {
    expect(configured.length).toBeGreaterThan(0);
  });

  it.each(configured)("%s: valid, and every facet attribute has a Bangla label", (id) => {
    const dir = path.join(clientsDir, id, "import");
    const facets = parseCategoryFacets(
      parse(readFileSync(path.join(dir, "category-facets.csv"), "utf8")),
      {
        categories: parse(readFileSync(path.join(dir, "categories.csv"), "utf8")).map(
          (r) => r.handle!,
        ),
        attributes: CATALOGUE_ATTRIBUTES.map((a) => a.key),
      },
    );
    for (const f of facets) {
      const attr = CATALOGUE_ATTRIBUTES.find((a) => a.key === f.attribute)!;
      expect([f.attribute, attr.label.bn]).toEqual([f.attribute, expect.stringMatching(/\S/)]);
      if (f.attribute === "lens") expect(f.display).toBe("chip");
    }
  });
});
