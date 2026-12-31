import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { getLibraryItem } from "../media";
import {
  brandMedia,
  categoryMedia,
  OTHER_PLACES,
  PRODUCT_ADDRESS_KEYS,
  type MediaHit,
  productMedia,
  SETTING_MEDIA,
  usageKey,
} from "../media-places";

const IMAGE = "https://media.example.test/media-a.webp";
const PDF = "https://media.example.test/media-a.pdf";

/** The part of a zod 4 schema this test walks. */
type Schema = {
  safeParse(value: unknown): { success: boolean };
  _zod: {
    def: {
      type: string;
      shape?: Record<string, Schema>;
      element?: Schema;
      valueType?: Schema;
      innerType?: Schema;
      in?: Schema;
      options?: Schema[];
      left?: Schema;
      right?: Schema;
      getter?: () => Schema;
    };
  };
};

/**
 * The fields of a schema that hold a file's address, as paths (`methods.*.logo.url`): a text that
 * takes a library file's address but not plain words, or that is named like a picture. A text
 * field for words also takes an address, so what it takes alone says nothing.
 */
function addressFields(schema: Schema, at: string[] = []): { path: string; url: string }[] {
  const d = schema._zod.def;
  if (d.shape) {
    return Object.entries(d.shape).flatMap(([key, s]) => addressFields(s, [...at, key]));
  }
  if (d.element) return addressFields(d.element, [...at, "*"]);
  if (d.valueType) return addressFields(d.valueType, [...at, "*"]);
  if (d.innerType) return addressFields(d.innerType, at);
  if (d.type === "lazy") return addressFields(d.getter!(), at);
  if (d.options || d.left) {
    const found = [...(d.options ?? []), d.left, d.right]
      .filter((s) => s !== undefined)
      .flatMap((s) => addressFields(s, at));
    return [...new Map(found.map((f) => [f.path, f])).values()];
  }
  const takes = (value: string) => schema.safeParse(value).success;
  const url = [IMAGE, PDF].find(takes);
  if (!url) return [];
  const name = at.filter((k) => k !== "*").at(-1) ?? "";
  const picture = /image|logo|photo|picture|thumbnail|icon|banner/i.test(name);
  return picture || !takes("Plain words") ? [{ path: at.join("."), url }] : [];
}

/** The smallest value with `url` at `path`. */
const valueAt = (fieldPath: string, url: string): unknown =>
  fieldPath.split(".").reduceRight<unknown>((v, key) => (key === "*" ? [v] : { [key]: v }), url);

// eslint-disable-next-line @typescript-eslint/no-require-imports
const load = (name: string) => require(`@technova/clients/${name}`) as Record<string, unknown>;

/** Fields the walk finds that never hold a library file's address. */
const NOT_FILES: Record<string, string> = {
  "business.address.maps_url": "a link to a map",
  "business.social.facebook": "a page of the shop elsewhere",
  "business.social.youtube": "a page of the shop elsewhere",
  "business.social.instagram": "a page of the shop elsewhere",
  "business.social.tiktok": "a page of the shop elsewhere",
  "business.social.linkedin": "a page of the shop elsewhere",
  "shop_by_need.tiles.*.icon": "the name of a drawn icon",
};

const unread = (
  of: string,
  schema: Schema,
  read: ((value: unknown) => MediaHit[]) | undefined,
): string[] =>
  addressFields(schema)
    .filter(({ path: p }) => !NOT_FILES[`${of}.${p}`])
    .filter(({ path: p, url }) => !read?.(valueAt(p, url)).some((hit) => hit.url === url))
    .map(({ path: p }) => `${of}.${p}`);

describe("every place that stores a file's address is read (issue 1970)", () => {
  it("settings: each address field of each setting", () => {
    const schemas = load("settings").SETTINGS_SCHEMAS as Record<string, Schema>;
    const fields = Object.entries(schemas).flatMap(([key, s]) =>
      addressFields(s).map((f) => `${key}.${f.path}`),
    );
    // The walk sees the fields at all.
    expect(fields).toEqual(
      expect.arrayContaining([
        "theme.logos.light.url",
        "theme.logos.mark.url",
        "payments.methods.*.logo.url",
        "home_banners.heroSlides.*.image",
      ]),
    );
    expect(Object.entries(schemas).flatMap(([k, s]) => unread(k, s, SETTING_MEDIA[k]))).toEqual([]);
  });

  it("page texts: each address field of products, categories, brands and filter pages", () => {
    const content = load("content") as Record<string, Schema>;
    // Only what the database is asked for (PRODUCT_ADDRESS_KEYS).
    const product = (value: unknown) => {
      const all = value as Record<string, unknown>;
      const metadata = Object.fromEntries(PRODUCT_ADDRESS_KEYS.map((k) => [k, all[k]]));
      return productMedia({ id: "p", metadata });
    };
    const readers: Record<string, ((value: unknown) => MediaHit[]) | undefined> = {
      productSeoSchema: product,
      productContentSchema: product,
      productDetailsSchema: product,
      categoryContentSchema: (metadata) =>
        categoryMedia({ id: "c", name: "C", metadata: metadata as Record<string, unknown> }),
      brandContentSchema: (value) =>
        brandMedia({ id: "b", name: "B", handle: "b", content: value as Record<string, unknown> }),
      filterPageSchema: undefined,
    };
    // A new page text schema needs a reader here.
    expect(
      Object.keys(content)
        .filter((k) => k.endsWith("Schema"))
        .sort(),
    ).toEqual(Object.keys(readers).sort());
    expect(addressFields(content.productContentSchema!).map((f) => f.path)).toEqual(
      expect.arrayContaining(["spec_pdf", "view_360.*"]),
    );
    expect(
      Object.entries(readers).flatMap(([name, read]) => unread(name, content[name]!, read)),
    ).toEqual([]);
  });

  it("models: each column named like an address", () => {
    const named = /(url|image|logo|photo|picture|thumbnail)s?$/i;
    const columns: string[] = [];
    const modules = path.join(__dirname, "../../modules");
    for (const file of readdirSync(modules, { recursive: true, encoding: "utf8" })) {
      if (!/[\\/]models[\\/][^\\/]+\.ts$/.test(file)) continue;
      let model = "";
      for (const line of readFileSync(path.join(modules, file), "utf8").split("\n")) {
        model = /(?:define\(|^\s*)"([a-z_]+)",/.exec(line)?.[1] ?? model;
        const column = /^\s*(\w+): model\.(?:text|json)\(/.exec(line)?.[1];
        if (column && named.test(column)) columns.push(`${model}.${column}`);
      }
    }
    expect(columns.sort()).toEqual([
      "brand.logo_url", // brands
      "comparison.author_url", // the author's own page, not a file
      "media_item.thumbnail_url", // the library itself
      "media_item.url",
    ]);
    // Medusa's own product tables, read by `products` (`image` and `images` are relations).
    const medusa = createRequire(createRequire(__filename).resolve("@medusajs/medusa/product"));
    const models = medusa("@medusajs/product/dist/models") as Record<
      string,
      { name: string; schema: Record<string, unknown> }
    >;
    expect(
      Object.values(models)
        .flatMap((m) =>
          Object.keys(m.schema)
            .filter((k) => named.test(k) && !["images", "image"].includes(k))
            .map((k) => `${m.name}.${k}`),
        )
        .sort(),
    ).toEqual(["Product.thumbnail", "ProductImage.url", "ProductVariant.thumbnail"]);
  });
});

describe("what staff read", () => {
  const logos = { light: { url: IMAGE, width: 200, height: 48 } };

  it("names the live theme, the draft and each kept version", () => {
    const refs = [
      ...SETTING_MEDIA.theme!({ logos }),
      ...SETTING_MEDIA.theme_draft!({ value: { logos } }),
      ...SETTING_MEDIA.theme_versions!({
        next: 4,
        items: [
          { version: 3, value: { logos } },
          { version: 2, value: {} },
          { version: 1, value: { logos } },
        ],
      }),
    ].map((h) => [h.ref.type, h.ref.id, h.ref.title, h.ref.title_bn]);
    expect(refs).toEqual([
      ["theme", "live", "Live theme", "লাইভ থিম"],
      ["theme", "draft", "Theme draft", "থিমের খসড়া"],
      ["theme", "version-3", "Theme v3", "থিম v3"],
      ["theme", "version-1", "Theme v1", "থিম v1"],
    ]);
  });

  it("names a payment method and a category in both languages", () => {
    const [method] = SETTING_MEDIA.payments!({
      methods: [{ code: "bkash", name: { en: "bKash", bn: "বিকাশ" }, logo: { url: IMAGE } }],
    });
    expect(method!.ref).toEqual({
      type: "payment",
      id: "bkash",
      title: "bKash",
      title_bn: "বিকাশ",
    });
    const [category] = categoryMedia({
      id: "c1",
      name: "Cameras",
      metadata: { name_bn: "ক্যামেরা", og_image: IMAGE },
    });
    expect(category!.ref).toMatchObject({ title: "Cameras", title_bn: "ক্যামেরা" });
  });

  it("takes empty and broken values as nothing", () => {
    for (const read of Object.values(SETTING_MEDIA)) {
      for (const value of [null, {}, { logos: { light: null } }, { methods: "x" }, { items: 5 }]) {
        expect(read(value)).toEqual([]);
      }
    }
    expect(productMedia({ id: "p", metadata: { og_image: "", view_360: [null, ""] } })).toEqual([]);
  });

  it("an address with a query or a hash is the same file", () => {
    expect(usageKey(` ${IMAGE}?v=2#top`)).toBe(IMAGE);
  });

  it("a library upload is known by its generated name, wherever that stands in the address", () => {
    const name = `media-${randomUUID()}`;
    const url = `https://media.example.test/${name}.webp`;
    const once = encodeURIComponent(url);
    for (const address of [
      url,
      `${url}?v=2`,
      `https://media.example.test/static/1766000000000-${name}.webp`,
      `/_next/image?url=${once}&w=640&q=75`,
      `https://shop.example.test/_next/image?url=${encodeURIComponent(once)}`,
      `/_next/image?url=${once.replaceAll("-", "%2D")}`,
      url.toUpperCase(),
    ]) {
      expect([address, usageKey(address)]).toEqual([address, name]);
    }
    expect(usageKey("https://media.example.test/100%.webp")).toBe(
      "https://media.example.test/100%.webp",
    );
  });
});

it("a place that cannot be read stops the check: nothing is taken for unused", async () => {
  const service = {
    listMediaItems: async () => [{ id: "med_1", url: IMAGE }],
    listProductCategories: async () => [],
    listBrands: async () => [],
    listShopSettings: async () => {
      throw new Error("no answer");
    },
  };
  expect(Object.keys(OTHER_PLACES)).toEqual(["categories", "brands", "settings"]);
  await expect(getLibraryItem({ resolve: () => service } as never, "med_1")).rejects.toThrow(
    "no answer",
  );
});
