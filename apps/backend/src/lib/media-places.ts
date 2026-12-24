import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { readVersions, THEME_DRAFT_KEY, THEME_VERSIONS_KEY } from "./theme-history";

/**
 * Every place that stores the address of a library file (issue 1970). The media library refuses
 * to delete a file one of these uses, so a new field that holds an image or PDF address belongs
 * here: `media-places.unit.spec.ts` walks the setting schemas, page text schemas and models, and
 * fails for an address field no place reads.
 *
 * Not here on purpose: order lines keep a copy of the product photo's address (a photo of
 * anything ever sold could then never be deleted), and the CMS has its own library.
 */

/** What uses a file. `title_bn` when the name differs in Bangla. */
export interface UsageRef {
  type: "product" | "banner" | "logo" | "theme" | "payment" | "category" | "brand";
  id: string;
  title: string;
  title_bn?: string;
  handle?: string;
}

/** One stored address. `asset`: add the file to the library when it is not there yet. */
export interface MediaHit {
  url: string;
  ref: UsageRef;
  asset?: { source: "product" | "logo" | "banner"; alt?: string };
}

/** A file's address without `?query` and `#hash`: they still open the same file. */
export const usageKey = (url: string) => url.trim().split(/[?#]/)[0]!;

/** Only allow public URLs (never private bucket, r2-private://, javascript:, or data:). */
export function isPublicMediaUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("//")) return false;
  if (trimmed.startsWith("/")) {
    return !trimmed.toLowerCase().startsWith("/private/");
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.pathname.toLowerCase().includes("/private/")) return false;
    return true;
  } catch {
    return false;
  }
}

// Image fields of the home banners and campaign pages (packages/clients/src/home-banners.ts,
// campaign-pages.ts): the desktop and phone image, and their Bangla versions.
const BANNER_URL_KEYS = new Set(["image", "imageMobile", "imageBn", "imageMobileBn"]);

/** Walk a shop_settings JSON blob (home_banners, campaign_pages) for public image URLs. */
export function extractBannerUrls(
  value: unknown,
  settingKey: string,
  fallbackTitle?: string,
): { url: string; title: string }[] {
  const found: { url: string; title: string }[] = [];
  const walk = (node: unknown, label: string) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((child, idx) => walk(child, `${label} #${idx + 1}`));
      return;
    }
    const obj = node as Record<string, unknown>;
    let nextLabel = label;
    const rawTitle = obj.title ?? obj.name ?? obj.slug;
    if (typeof rawTitle === "string" && rawTitle.trim()) {
      nextLabel = rawTitle.trim();
    } else if (rawTitle && typeof rawTitle === "object" && "en" in rawTitle) {
      const en = (rawTitle as { en?: unknown }).en;
      if (typeof en === "string" && en.trim()) nextLabel = en.trim();
    }
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string" && BANNER_URL_KEYS.has(k) && isPublicMediaUrl(v)) {
        found.push({ url: v.trim(), title: nextLabel });
      } else if (v && typeof v === "object") {
        walk(v, nextLabel);
      }
    }
  };
  walk(value, fallbackTitle ?? settingKey);
  return found;
}

export interface ProductDocument {
  media_id: string;
  url: string;
  title: { en: string; bn?: string };
  size_bytes: number | null;
}

/** The documents a product shows (`metadata.documents`), keeping only well-formed entries. */
export function productDocuments(metadata: unknown): ProductDocument[] {
  const raw = (metadata as { documents?: unknown } | null | undefined)?.documents;
  if (!Array.isArray(raw)) return [];
  const out: ProductDocument[] = [];
  for (const d of raw) {
    const o = (d ?? {}) as Record<string, unknown>;
    const t = (o.title ?? {}) as Record<string, unknown>;
    if (typeof o.url !== "string" || typeof o.media_id !== "string" || typeof t.en !== "string") {
      continue;
    }
    out.push({
      media_id: o.media_id,
      url: o.url,
      title: { en: t.en, ...(typeof t.bn === "string" && t.bn ? { bn: t.bn } : {}) },
      size_bytes: typeof o.size_bytes === "number" ? o.size_bytes : null,
    });
  }
  return out;
}

type Json = Record<string, unknown> | null | undefined;

/** The non-empty texts of a value: one text, or a list of them. */
const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => !!v && typeof v === "string");

/** The logos of one saved theme: light, dark, footer and the square mark. */
function themeHits(theme: unknown, ref: UsageRef): MediaHit[] {
  const logos = (theme as { logos?: Record<string, { url?: unknown } | null> } | null)?.logos;
  return Object.values(logos ?? {}).flatMap((l) => texts(l?.url).map((url) => ({ url, ref })));
}

const bannerHits =
  (key: string, label: string) =>
  (value: unknown): MediaHit[] =>
    extractBannerUrls(value, key, label).map(({ url, title }) => ({
      url,
      ref: { type: "banner", id: key, title },
      asset: { source: "banner" },
    }));

/** The stored settings that hold file addresses, by `shop_setting.key`. */
export const SETTING_MEDIA: Record<string, (value: unknown) => MediaHit[]> = {
  home_banners: bannerHits("home_banners", "Home banner"),
  campaign_pages: bannerHits("campaign_pages", "Campaign page"),
  theme: (value) =>
    themeHits(value, { type: "theme", id: "live", title: "Live theme", title_bn: "লাইভ থিম" }),
  [THEME_DRAFT_KEY]: (value) =>
    themeHits((value as { value?: unknown } | null)?.value, {
      type: "theme",
      id: "draft",
      title: "Theme draft",
      title_bn: "থিমের খসড়া",
    }),
  // Staff can go back to a kept version, so its logos must still be there.
  [THEME_VERSIONS_KEY]: (value) =>
    readVersions(value).items.flatMap((v) =>
      themeHits(v.value, {
        type: "theme",
        id: `version-${v.version}`,
        title: `Theme v${v.version}`,
        title_bn: `থিম v${v.version}`,
      }),
    ),
  payments: (value) => {
    const methods = (value as { methods?: unknown } | null)?.methods;
    if (!Array.isArray(methods)) return [];
    return (methods as { code?: string; name?: Names; logo?: { url?: unknown } }[]).flatMap((m) =>
      texts(m.logo?.url).map((url) => ({
        url,
        ref: {
          type: "payment",
          id: m.code ?? "",
          title: m.name?.en || m.code || "",
          ...bn(m.name),
        },
      })),
    );
  },
};
type Names = { en?: string; bn?: string };
const bn = (name: { bn?: unknown } | undefined) =>
  typeof name?.bn === "string" && name.bn ? { title_bn: name.bn } : {};

type ProductRow = {
  id: string;
  title?: string | null;
  handle?: string | null;
  thumbnail?: string | null;
  metadata?: Json;
  images?: { url: string; metadata?: Json }[] | null;
  variants?: { thumbnail?: string | null }[] | null;
};

export function productMedia(p: ProductRow): MediaHit[] {
  const ref: UsageRef = {
    type: "product",
    id: p.id,
    title: p.title || p.handle || p.id,
    handle: p.handle ?? undefined,
  };
  const alt = (metadata: Json) =>
    typeof metadata?.alt === "string" && metadata.alt ? { alt: metadata.alt } : {};
  return [
    ...(p.images ?? []).map((i) => ({
      url: i.url,
      ref,
      asset: { source: "product" as const, ...alt(i.metadata) },
    })),
    ...texts(p.thumbnail).map((url) => ({ url, ref, asset: { source: "product" as const } })),
    // Usage only: these are uploads, or an address staff typed.
    ...[
      ...productDocuments(p.metadata).map((d) => d.url),
      ...texts(p.metadata?.spec_pdf),
      ...texts(p.metadata?.view_360),
      ...texts(p.metadata?.og_image),
      ...(p.variants ?? []).flatMap((v) => texts(v.thumbnail)),
    ].map((url) => ({ url, ref })),
  ];
}

export function categoryMedia(c: {
  id: string;
  name: string;
  handle?: string | null;
  metadata?: Json;
}): MediaHit[] {
  const ref: UsageRef = {
    type: "category",
    id: c.id,
    title: c.name,
    ...bn({ bn: c.metadata?.name_bn }),
    handle: c.handle ?? undefined,
  };
  return texts(c.metadata?.og_image).map((url) => ({ url, ref }));
}

export function brandMedia(b: {
  id: string;
  name: string;
  handle: string;
  logo_url?: string | null;
  content?: Json;
}): MediaHit[] {
  const ref = { id: b.id, title: b.name, handle: b.handle };
  return [
    ...texts(b.logo_url).map((url) => ({
      url,
      ref: { type: "logo" as const, ...ref },
      asset: { source: "logo" as const, alt: `${b.name} logo` },
    })),
    ...texts(b.content?.og_image).map((url) => ({ url, ref: { type: "brand" as const, ...ref } })),
  ];
}

/** Every row of a list, a page at a time. */
async function all<T>(list: (page: { take: number; skip: number }) => Promise<T[]>): Promise<T[]> {
  const take = 1000;
  const rows: T[] = [];
  for (;;) {
    const page = await list({ take, skip: rows.length });
    rows.push(...page);
    if (page.length < take) return rows;
  }
}

/** The list: where the library looks before it lets a file go. */
export const MEDIA_PLACES: Record<string, (container: MedusaContainer) => Promise<MediaHit[]>> = {
  products: async (container) => {
    const service = container.resolve(Modules.PRODUCT);
    const products = await all((page) =>
      service.listProducts(
        {},
        {
          relations: ["images", "variants"],
          select: ["id", "title", "handle", "thumbnail", "metadata", "variants.thumbnail"],
          order: { id: "ASC" },
          ...page,
        },
      ),
    );
    return products.flatMap((p) => productMedia(p as ProductRow));
  },
  categories: async (container) => {
    const service = container.resolve(Modules.PRODUCT);
    const categories = await all((page) =>
      service.listProductCategories(
        {},
        { select: ["id", "name", "handle", "metadata"], order: { id: "ASC" }, ...page },
      ),
    );
    return categories.flatMap(categoryMedia);
  },
  brands: async (container) => {
    const service = container.resolve<BrandModuleService>(BRAND_MODULE);
    const brands = await all((page) => service.listBrands({}, { order: { id: "ASC" }, ...page }));
    return brands.flatMap(brandMedia);
  },
  settings: async (container) => {
    const rows = await container
      .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
      .listShopSettings({ key: Object.keys(SETTING_MEDIA) }, { take: null });
    return Object.entries(SETTING_MEDIA).flatMap(([key, read]) => {
      const row = rows.find((r) => r.key === key);
      return row ? read(row.value) : [];
    });
  },
};
