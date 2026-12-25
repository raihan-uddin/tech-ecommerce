import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stockOf } from "../../stock-state";
import { stripQuantity, withStock } from "../../store-stock";
import {
  attrValue,
  banglaTitle,
  compactModel,
  cardPrice,
  hasOptions,
  needsPhoto,
  isDiscontinued,
  keySpecs,
  soleVariantId,
  warrantyMonths,
} from "../documents";
import { BANGLA_NUMBER_SYNONYMS, banglaQuery } from "../bangla";
import { BANGLA_BRAND_NAMES, BANGLA_PRODUCT_WORDS, banglaSynonyms } from "../bangla-terms";
import { meiliConfig } from "../meili";
import {
  DEFAULT_SYNONYMS,
  indexSettings,
  loadSynonyms,
  rankingRules,
  withoutBanglaForLatin,
} from "../settings";

describe("stock state (#182)", () => {
  it("in ≥ min, low 1 … min−1 with the count, out at 0; untracked is in stock", () => {
    expect(stockOf(10)).toEqual({ stock_state: "in" });
    expect(stockOf(4)).toEqual({ stock_state: "in" });
    expect(stockOf(3)).toEqual({ stock_state: "low", low_stock_qty: 3 });
    expect(stockOf(1)).toEqual({ stock_state: "low", low_stock_qty: 1 });
    expect(stockOf(0)).toEqual({ stock_state: "out" });
    expect(stockOf(-2)).toEqual({ stock_state: "out" });
    expect(stockOf(null)).toEqual({ stock_state: "in" });
    expect(stockOf(5, 6)).toEqual({ stock_state: "low", low_stock_qty: 5 });
  });

  it("store responses: inventory_quantity removed at any depth; state added to product and variants", () => {
    const body = { product: { id: "p", variants: [{ id: "v", inventory_quantity: 7 }] } };
    expect(JSON.stringify(stripQuantity(body))).not.toContain("inventory_quantity");
    const [p] = withStock([{ id: "p", variants: [{ id: "v" }] }], {
      p: {
        stock_state: "low",
        low_stock_qty: 2,
        variants: { v: { stock_state: "low", low_stock_qty: 2 } },
      },
    });
    expect(p).toEqual({
      id: "p",
      stock_state: "low",
      low_stock_qty: 2,
      variants: [{ id: "v", stock_state: "low", low_stock_qty: 2 }],
    });
  });
});

describe("search documents (#161)", () => {
  it("model_compact drops separators and case", () => {
    expect(compactModel("IPC3612LB-AF28K-DL")).toBe("ipc3612lbaf28kdl");
    expect(compactModel("DS-2CD1023G0E-I / 2.8mm")).toBe("ds2cd1023g0ei28mm");
    expect(compactModel(null)).toBeNull();
    expect(compactModel(" - ")).toBeNull();
  });

  it("discontinued: only the flag set to true (the card then offers no Notify me)", () => {
    expect(isDiscontinued({ manufacturer_discontinued: true })).toBe(true);
    expect(isDiscontinued({ manufacturer_discontinued: false })).toBe(false);
    expect(isDiscontinued({})).toBe(false);
    expect(isDiscontinued(null)).toBe(false);
  });

  it("key specs: the first 3 text or number entries, in order, as the card's lines (issue 939)", () => {
    expect(
      keySpecs({
        key_specs: { Resolution: "4MP", Lens: "2.8 mm", Bad: { a: 1 }, IR: 30, Audio: "Yes" },
      }),
    ).toEqual(["Resolution: 4MP", "Lens: 2.8 mm", "IR: 30"]);
    expect(keySpecs({ key_specs: "4MP" })).toEqual([]);
    expect(keySpecs({})).toEqual([]);
    expect(keySpecs(null)).toEqual([]);
  });

  it("Bangla name: composed Unicode, trimmed; nothing when there is none (issue 1714)", () => {
    // Typed as separate vowel signs (e + aa), saved as one letter (o).
    expect(banglaTitle({ title_bn: " \u0995\u09c7\u09be\u09a1 " })).toBe("\u0995\u09cb\u09a1");
    for (const none of [{ title_bn: "" }, { title_bn: "  " }, { title_bn: 5 }, {}, null]) {
      expect(banglaTitle(none)).toBeUndefined();
    }
  });

  it("warranty months: a number above 0, else null", () => {
    expect(warrantyMonths({ warranty: 12 })).toBe(12);
    expect(warrantyMonths({ warranty: "24" })).toBe(24);
    expect(warrantyMonths({ warranty: 0 })).toBeNull();
    expect(warrantyMonths({ warranty: "lifetime" })).toBeNull();
    expect(warrantyMonths({})).toBeNull();
    expect(warrantyMonths(null)).toBeNull();
  });

  it("variant id: only when the product has exactly one variant", () => {
    expect(soleVariantId([{ id: "variant_1" }])).toBe("variant_1");
    expect(soleVariantId([{ id: "variant_1" }, { id: "variant_2" }])).toBeUndefined();
    expect(soleVariantId([])).toBeUndefined();
    expect(soleVariantId(undefined)).toBeUndefined();
  });

  it("needs photo: only the flag set to true", () => {
    expect(needsPhoto({ needs_photo: true })).toBe(true);
    expect(needsPhoto({ needs_photo: "true" })).toBe(false);
    expect(needsPhoto({})).toBe(false);
    expect(needsPhoto(undefined)).toBe(false);
  });

  it("card price: the lowest calculated price, with that variant's original amount above it", () => {
    const calc = (calculated_amount: unknown, original_amount: unknown = calculated_amount) => ({
      calculated_price: { calculated_amount, original_amount },
    });
    expect(cardPrice([calc(5000)])).toEqual({ price: 5000 });
    expect(cardPrice([calc(4200, 5000)])).toEqual({ price: 4200, compareAt: 5000 });
    // The cheapest variant decides, with its own original amount.
    expect(cardPrice([calc(4200, 5000), calc(3000)])).toEqual({ price: 3000 });
    expect(cardPrice([calc(4000), calc(3500, 4500)])).toEqual({ price: 3500, compareAt: 4500 });
    // Unpriced variants are skipped; nothing priced gives no price.
    expect(cardPrice([calc(null), { calculated_price: null }, calc(2000)])).toEqual({
      price: 2000,
    });
    expect(cardPrice([calc(null), {}])).toEqual({ price: null });
    expect(cardPrice(undefined)).toEqual({ price: null });
  });

  it("has options: only with more than one variant (the card then never picks one)", () => {
    expect(hasOptions([{ id: "variant_1" }, { id: "variant_2" }])).toBe(true);
    expect(hasOptions([{ id: "variant_1" }])).toBe(false);
    expect(hasOptions([])).toBe(false);
    expect(hasOptions(undefined)).toBe(false);
  });

  it("typed attribute values", () => {
    const a = (type: string) => ({ key: "k", type });
    expect(attrValue({ attribute: a("enum"), value_text: "4MP" })).toBe("4MP");
    expect(attrValue({ attribute: a("enum_multi"), value_list: ["PoE", "12V"] })).toEqual([
      "PoE",
      "12V",
    ]);
    expect(attrValue({ attribute: a("enum_multi"), value_list: [] })).toBeNull();
    expect(attrValue({ attribute: a("number"), value_number: "2.8" })).toBe(2.8);
    expect(attrValue({ attribute: a("boolean"), value_bool: false })).toBe(false);
    expect(attrValue({ attribute: a("boolean"), value_bool: null })).toBeNull();
  });

  it("settings never make cost or quantity fields searchable, filterable or sortable", () => {
    const s = indexSettings({});
    const all = [...s.searchableAttributes, ...s.filterableAttributes, ...s.sortableAttributes];
    expect(all.join(" ")).not.toMatch(/cost|margin|quantity|qty/);
    expect(s.rankingRules.slice(-2)).toEqual(["stock_rank:asc", "quality_rank:asc"]);
    // The category before the model and title (owner report: "cc" showed CCA cables first).
    expect(s.searchableAttributes.slice(0, 2)).toEqual(["category_names_en", "category_names_bn"]);
    // The storefront's price and newest sorts start with `in_stock:desc` (§2.1).
    expect(s.sortableAttributes).toContain("in_stock");
  });

  it("the Bangla name is searched last; an English term has no Bangla synonym (issue 1714)", () => {
    const s = indexSettings();
    expect(s.searchableAttributes.slice(-2)).toEqual(["title", "title_bn_words"]);
    for (const [term, words] of Object.entries(s.synonyms)) {
      if (/[ঀ-৿]/.test(term))
        expect(words).toEqual(
          DEFAULT_SYNONYMS[term] ?? BANGLA_NUMBER_SYNONYMS[term] ?? banglaSynonyms()[term],
        );
      else expect([term, words.join()]).toEqual([term, expect.not.stringMatching(/[ঀ-৿]/)]);
    }
    expect(s.synonyms.camera).toEqual(["cam"]);
    expect(s.synonyms).toMatchObject({ "৪": ["4"], "১০৮০": ["1080"] });
    expect(s.synonyms).not.toHaveProperty("4");
    // A client's own list as well; a term left with nothing goes.
    expect(withoutBanglaForLatin({ kvm: ["কেভিএম"], কেভিএম: ["kvm"] })).toEqual({
      কেভিএম: ["kvm"],
    });
  });

  it("the SKU is searched after the model and before the brand, without typos (issue 2103)", () => {
    const s = indexSettings({});
    expect(s.searchableAttributes.slice(2, 7)).toEqual([
      "model_number",
      "model_compact",
      "skus",
      "skus_compact",
      "brand",
    ]);
    expect(s.typoTolerance.disableOnAttributes).toEqual(
      expect.arrayContaining(["skus", "skus_compact"]),
    );
  });

  describe("Bangla spellings of English words and brands (issue 2104)", () => {
    const synonyms = indexSettings().synonyms;
    const lists = { ...BANGLA_PRODUCT_WORDS, ...BANGLA_BRAND_NAMES };

    it("the searches of the customer test: every word is known", () => {
      for (const q of [
        "ওয়াইফাই",
        "ওয়াই-ফাই",
        "ওয়াই ফাই",
        "ওয়াইফাই ক্যামেরা",
        "হিকভিশন",
        "হিকভিশন ক্যামেরা",
        "দাহুয়া",
        "ডাহুয়া",
        "আইপি ক্যামেরা",
        "পিওই সুইচ",
        "ইউপিএস",
        "টিপি লিংক",
        "টিপি-লিংক",
        "ডোরবেল",
      ]) {
        // As the storefront asks it: composed, a hyphen is a space to the index.
        const asked = banglaQuery(q.normalize("NFC")).replace(/-/g, " ");
        const words = asked.split(" ");
        const known = (w: string) => w in synonyms;
        expect([q, known(asked) || words.every(known)]).toEqual([q, true]);
      }
      // A size with its unit, as the query has it: names say "5MP", "8CH" and "64GB".
      expect(banglaQuery("5 মেগাপিক্সেল ক্যামেরা")).toBe("৫ মেগাপিক্সেল ক্যামেরা");
      expect(synonyms).toMatchObject({
        "৫ মেগাপিক্সেল": ["5mp", "5 mp", "5 megapixel"],
        "৮ চ্যানেল": ["8ch", "8 ch", "8 channel"],
        "৬৪ গিগাবাইট": ["64gb", "64 gb"],
        হিকভিশন: ["hikvision"],
        "টিপি লিংক": ["tp-link", "tplink"],
        ওয়াইফাই: ["wifi", "wi-fi"],
      });
    });

    it("the rules of the list: Bangla to English only, at most 3 words, composed, no joiner or hyphen", () => {
      const spellings = Object.values(lists).flat();
      expect(spellings.length).toBeGreaterThan(200);
      expect(new Set(spellings).size).toBe(spellings.length); // one meaning a spelling
      for (const spelling of spellings) {
        expect([spelling, /^[\u0980-\u09ff]+( [\u0980-\u09ff]+){0,2}$/.test(spelling)]).toEqual([
          spelling,
          true,
        ]);
        expect(spelling.normalize("NFC")).toBe(spelling);
        // Not a word the shared defaults or the numbers already explain.
        expect(DEFAULT_SYNONYMS[spelling] ?? BANGLA_NUMBER_SYNONYMS[spelling]).toBeUndefined();
        expect(synonyms[spelling]!.length).toBeLessThanOrEqual(50);
      }
      for (const english of Object.keys(lists)) expect(english).toMatch(/^[a-z0-9 ,-]+$/);
      // No English word gains a Bangla synonym: English searches stay as they were.
      for (const english of Object.keys(lists).flatMap((k) => k.split(", "))) {
        expect(synonyms[english] ?? []).toEqual(
          DEFAULT_SYNONYMS[english]?.filter((w) => !/[ঀ-৿]/.test(w)) ?? [],
        );
      }
    });
  });

  it("ranking: the stock step goes only with the natural listing order (issue 817)", () => {
    expect(rankingRules()).toContain("stock_rank:asc");
    expect(rankingRules("hide")).toContain("stock_rank:asc");
    expect(rankingRules("natural")).not.toContain("stock_rank:asc");
    expect(rankingRules("natural").at(-1)).toBe("quality_rank:asc");
    expect(indexSettings({}, "natural").rankingRules).toEqual(rankingRules("natural"));
  });

  it("synonyms: defaults plus the client's file, merged", () => {
    const root = mkdtempSync(path.join(tmpdir(), "syn-"));
    mkdirSync(path.join(root, "acme", "search"), { recursive: true });
    writeFileSync(
      path.join(root, "acme", "search", "synonyms.json"),
      JSON.stringify({ cctv: ["cc cam"], kvm: ["kvm switch"] }),
    );
    const merged = loadSynonyms("acme", root);
    expect(merged.cctv).toEqual([...DEFAULT_SYNONYMS.cctv!, "cc cam"]);
    expect(merged.kvm).toEqual(["kvm switch"]);
    expect(loadSynonyms("none", root)).toBe(DEFAULT_SYNONYMS);
  });

  it("config: off without a host; index defaults to products", () => {
    expect(meiliConfig({})).toBeNull();
    expect(meiliConfig({ MEILISEARCH_HOST: "http://m:7700/", MEILISEARCH_API_KEY: "k" })).toEqual({
      host: "http://m:7700",
      key: "k",
      index: "products",
    });
    expect(
      meiliConfig({ MEILISEARCH_HOST: "http://m:7700", MEILISEARCH_INDEX: "demo_demo_store" }),
    ).toMatchObject({ index: "demo_demo_store" });
  });
});
