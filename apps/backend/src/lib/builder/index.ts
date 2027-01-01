import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, QueryContext } from "@medusajs/framework/utils";
import type {
  BuilderSettings,
  BuildResult,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  QuickQuoteRequest,
} from "@technova/clients/builder" with { "resolution-mode": "import" };
import type { EngineContext, Part } from "@technova/clients/builder-parts" with {
  "resolution-mode": "import",
};
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import { PRICING_EXTRAS_MODULE } from "../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../modules/pricing-extras/service";
import type AttributeModuleService from "../../modules/attribute/service";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import { loadClient } from "../client";
import { quantityLevels } from "../quantity-prices";
import { attrValue, pricingContext } from "../search/documents";
import { inStockMin, productInStockMin, stockOf, variantAvailability } from "../stock-state";
import { catalogueVersion } from "./catalogue-version";
import { cachedUnitsSold, resetUnitsSoldCache } from "./units-sold";

/**
 * The CCTV Package Builder on the server (issues 551–560): today's catalogue (published products
 * with builder attributes, Medusa's calculated price, sellable units) and the shop's `builder`
 * settings, handed to the shared engine (`@technova/clients/builder-engine`). Nothing priced by
 * the client is used: the routes take answers and variant ids only.
 */

type Engine = {
  evaluate(req: EvaluateRequest, catalogue: Part[], ctx: EngineContext): BuildResult;
  quickQuote(req: QuickQuoteRequest, catalogue: Part[], ctx: EngineContext): BuildResult;
  options(
    step: OptionStep,
    req: EvaluateRequest,
    catalogue: Part[],
    ctx: EngineContext,
  ): OptionsResult;
};
type Defaults = { DEFAULT_BUILDER_SETTINGS: BuilderSettings };

// TypeScript ESM, loaded by Node's type stripping (a non-literal specifier keeps tsc out).
const engineSpecifier: string = "@technova/clients/builder-engine";
const contractSpecifier: string = "@technova/clients/builder";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const engine = require(engineSpecifier) as Engine & { UNITS_SOLD_WINDOW_DAYS: number };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DEFAULT_BUILDER_SETTINGS } = require(contractSpecifier) as Defaults;

/** Attributes that make a product a builder part (camera, recorder, disk, PoE switch, terminal). */
const ROLE_KEYS = [
  "signal",
  "channels",
  "storage_tb",
  "poe_ports",
  "terminal_functions",
  "door_relay",
];

/** `features.packageBuilder` and `features.installation` of this installation's client. */
type Flags = {
  builder: boolean;
  installs: boolean;
  /** client.json `builder.installationPricing`: what a saved setting without one falls back to. */
  installationPricing: "bands" | "phone";
  /** client.json `builder.doorCategories`: category handles whose products are door products. */
  doorCategories: string[];
};
const flags = new Map<string, Promise<Flags>>();
export function builderFlags(id = process.env.CLIENT ?? "") {
  let pending = flags.get(id);
  if (!pending) {
    pending = loadClient(id).then(
      (c) => {
        const client = c as unknown as {
          features?: Record<string, unknown>;
          builder?: { installationPricing?: string; doorCategories?: string[] };
        };
        const f = client.features ?? {};
        return {
          builder: f.packageBuilder === true,
          installs: f.installation === true,
          installationPricing: client.builder?.installationPricing === "phone" ? "phone" : "bands",
          doorCategories: client.builder?.doorCategories ?? [],
        } satisfies Flags;
      },
      () =>
        ({
          builder: false,
          installs: false,
          installationPricing: "bands",
          doorCategories: [],
        }) satisfies Flags,
    );
    flags.set(id, pending);
  }
  return pending;
}

/**
 * The builder is on: the published theme's `package_builder` flag when it has one (the storefront
 * reads the same flag, so pages and API agree), else the client's `features.packageBuilder`.
 */
export async function builderEnabled(container: MedusaContainer): Promise<boolean> {
  const theme = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>(SHOP_SETTINGS_MODULE)
    .getSetting("theme")) as { flags?: { package_builder?: unknown } } | null;
  const flag = theme?.flags?.package_builder;
  return typeof flag === "boolean" ? flag : (await builderFlags()).builder;
}

/** The Security builder's own switch (issue 606): off unless the published theme turns it on. */
export async function securityBuilderEnabled(container: MedusaContainer): Promise<boolean> {
  const theme = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>(SHOP_SETTINGS_MODULE)
    .getSetting("theme")) as { flags?: { security_builder?: unknown } } | null;
  return theme?.flags?.security_builder === true;
}

/** The shop's `builder` settings (B15) over the defaults. */
export async function builderSettings(container: MedusaContainer): Promise<BuilderSettings> {
  const saved = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>(SHOP_SETTINGS_MODULE)
    .getSetting("builder")) as Partial<BuilderSettings> | null;
  const d = DEFAULT_BUILDER_SETTINGS;
  const { installationPricing } = await builderFlags();
  return {
    ...d,
    ...saved,
    cable_m: { ...d.cable_m, ...saved?.cable_m },
    accessories: { ...d.accessories, ...saved?.accessories },
    // A saved value from before this field falls back to the client's preset (client.json `builder`).
    installation: { ...d.installation, pricing: installationPricing, ...saved?.installation },
    // Saved whole by the settings route; absent in values from before it (issue 606).
    security: saved?.security ?? d.security,
  };
}

type Row = {
  id: string;
  handle: string;
  title: string;
  status: string;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
  brand?: { name?: string | null } | null;
  attribute_values?: Parameters<typeof attrValue>[0][];
  variants?: {
    id: string;
    sku?: string | null;
    calculated_price?: { calculated_amount?: unknown } | null;
    price_info?: { call_for_price?: boolean | null } | null;
  }[];
};

/** The variants the settings name: accessories, and the Security builder's door products. */
const chosenVariants = ({ accessories, security }: BuilderSettings): string[] =>
  [
    ...Object.values(accessories),
    ...Object.values(security.doors).flatMap((d) => [d.lock, d.bracket]),
    ...Object.values(security.accessories),
  ].filter((v): v is string => !!v);

/** Product ids with a builder role attribute, plus the products the settings name. */
async function candidateProductIds(container: MedusaContainer, chosen: string[]) {
  const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const keys = await attributes.listAttributes({ key: ROLE_KEYS }, { select: ["id"] });
  const values = keys.length
    ? await attributes.listProductAttributeValues(
        { attribute_id: keys.map((k) => k.id) },
        { select: ["product_id"], take: null },
      )
    : [];
  const ids = new Set(values.map((v) => v.product_id));
  if (chosen.length) {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id", "product_id"],
      filters: { id: chosen },
    });
    for (const v of data as { product_id: string }[]) ids.add(v.product_id);
  }
  return [...ids];
}

/** Products read per query by `builderCatalogue`. */
const CATALOGUE_PAGE = 100;

/** Today's builder catalogue: one part per variant of a published product. */
export async function builderCatalogue(
  container: MedusaContainer,
  settings: BuilderSettings,
): Promise<Part[]> {
  const ids = await candidateProductIds(container, chosenVariants(settings));
  if (!ids.length) return [];
  const pricing = await pricingContext(container);
  if (!pricing) return [];
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  // In pages: turning 1,200 products into objects in one go keeps the process from answering
  // any other request for about half a second (issue 1582). Between pages it does.
  const published: Row[] = [];
  const available: Record<string, number | null> = {};
  for (let i = 0; i < ids.length; i += CATALOGUE_PAGE) {
    const { data } = await query.graph({
      entity: "product",
      fields: [
        "id",
        "handle",
        "title",
        "status",
        "thumbnail",
        "metadata",
        "brand.name",
        "attribute_values.value_text",
        "attribute_values.value_list",
        "attribute_values.value_number",
        "attribute_values.value_bool",
        "attribute_values.attribute.key",
        "attribute_values.attribute.type",
        "variants.id",
        "variants.sku",
        "variants.price_info.call_for_price",
        "variants.calculated_price.*",
      ],
      filters: { id: ids.slice(i, i + CATALOGUE_PAGE) },
      context: { variants: { calculated_price: QueryContext(pricing) } },
    });
    const page = (data as Row[]).filter((p) => p.status === "published");
    published.push(...page);
    Object.assign(
      available,
      await variantAvailability(
        container,
        page.map((p) => p.id),
      ),
    );
  }
  const variantIds = published.flatMap((p) => (p.variants ?? []).map((v) => v.id));
  const [min, costs, sold, levels] = await Promise.all([
    inStockMin(container),
    // Cost stays on the server: the engine uses it for the margin guard only (#560).
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts({ variant_id: variantIds }, { take: null }),
    // "N sold" (#1439): one cached aggregate, never per request. Without it the builder still
    // works; the counts are unknown (not shown).
    cachedUnitsSold(container, engine.UNITS_SOLD_WINDOW_DAYS).catch((e: Error) => {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`builder: units sold not read: ${e.message}`);
      return null;
    }),
    // Quantity prices (issue 1510): lines are priced as the cart charges their quantity.
    quantityLevels(container, variantIds, pricing),
  ]);
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  return published.flatMap((p) => {
    const own = productInStockMin(p.metadata) ?? min; // a product's own level (issue 817)
    const attributes: Part["attributes"] = {};
    for (const v of p.attribute_values ?? []) {
      const key = v.attribute?.key;
      const value = attrValue(v);
      if (key && value !== null) attributes[key] = value;
    }
    return (p.variants ?? []).map((v): Part => {
      const amount = Number(v.calculated_price?.calculated_amount);
      const qty = available[v.id] ?? null;
      return {
        product_id: p.id,
        variant_id: v.id,
        title: p.title,
        path: `/${p.handle}`,
        thumbnail: p.thumbnail ?? null,
        sku: v.sku ?? null,
        brand: p.brand?.name ?? null,
        price:
          v.price_info?.call_for_price === true || !Number.isFinite(amount) || amount <= 0
            ? null
            : Math.round(amount),
        stock: qty === null ? "in" : stockOf(qty, own).stock_state,
        available: qty,
        attributes,
        cost: costOf.get(v.id) ?? null,
        tiers: (levels.get(v.id) ?? [])
          .filter((l) => l.min_quantity > 1)
          .map((l) => ({ min_quantity: l.min_quantity, amount: Math.round(l.amount) })),
        units_sold: sold ? (sold.get(v.id) ?? 0) : null,
      };
    });
  });
}

/**
 * The catalogue for the routes, kept per process (issue 1582): reading it costs about a second of
 * CPU for 1,200 products, the engine itself a few milliseconds. It is read again when
 * - something it is made of changed (`catalogueChanged`: catalogue, price, stock and cost writes),
 *   at most once in `CATALOGUE_MIN_RELOAD_MS`, so a run of orders is one read, not one each;
 * - or it is `CATALOGUE_MAX_AGE_MS` old: the safety net for changes nothing announces (a price
 *   list reaching its start or end date, a lost event).
 * So a quote shows a change after at most 20 s, an unannounced one after at most 10 minutes; cart
 * and checkout always re-price live (owner, 15 Dec: no price hold).
 */
export const CATALOGUE_MIN_RELOAD_MS = 20_000;
export const CATALOGUE_MAX_AGE_MS = 10 * 60_000;
let cache: { key: string; version: string; at: number; parts: Promise<Part[]> } | null = null;

async function cachedCatalogue(
  container: MedusaContainer,
  settings: BuilderSettings,
  draft = false,
) {
  const key = JSON.stringify(chosenVariants(settings));
  const version = await catalogueVersion();
  const kept =
    cache?.key === key &&
    Date.now() - cache.at <=
      (cache.version === version ? CATALOGUE_MAX_AGE_MS : CATALOGUE_MIN_RELOAD_MS);
  if (!cache || !kept) {
    // A draft (admin's "Test a build") never replaces the shop's catalogue (issue 1593): it is
    // built for this call only, unless the kept one has the same products chosen.
    if (draft) return builderCatalogue(container, settings);
    const parts = builderCatalogue(container, settings);
    cache = { key, version, at: Date.now(), parts };
    // A failed read is not kept.
    parts.catch(() => {
      if (cache?.parts === parts) cache = null;
    });
  }
  return cache.parts;
}

/** Drops the cached catalogue and units-sold counts (after a catalogue import, or between tests). */
export function resetBuilderCache() {
  cache = null;
  resetUnitsSoldCache();
}

/**
 * Lines without a cost price in admin are not checked by the margin guard (#560). The customer
 * is not told; staff see it in the server log.
 */
export function logUncosted(
  logger: { info(message: string): void },
  result: { lines: { variant_id: string; sku: string | null }[] },
  catalogue: Part[],
) {
  const costed = new Set(
    catalogue.filter((p) => typeof p.cost === "number" && p.cost > 0).map((p) => p.variant_id),
  );
  const missing = result.lines.filter((l) => !costed.has(l.variant_id));
  if (missing.length) {
    logger.info(
      `builder: margin not checked for ${missing.length} line(s) without a cost price: ` +
        missing.map((l) => l.sku ?? l.variant_id).join(", "),
    );
  }
}

/**
 * Everything the engine needs for one request. `draft`: Builder rules not saved yet (admin's
 * "Test a build", issue 566) in place of the saved ones; the catalogue, prices and stock are the
 * same as the shop's.
 */
export async function engineInput(container: MedusaContainer, draft?: BuilderSettings) {
  const [settings, { installs }, pricing] = await Promise.all([
    draft ?? builderSettings(container),
    builderFlags(),
    container
      .resolve<{ getSetting(key: string): Promise<{ min_margin_pct?: number } | null> }>(
        SHOP_SETTINGS_MODULE,
      )
      .getSetting("pricing"),
  ]);
  const catalogue = await cachedCatalogue(container, settings, !!draft);
  const ctx: EngineContext = {
    settings,
    installs,
    min_margin_pct: pricing?.min_margin_pct ?? 0,
    now: new Date().toISOString(),
  };
  return { catalogue, ctx };
}

/**
 * The limit for accepting a quotation: the percentage on top of the cost, as when quotations were
 * first sent, so a sent one is not refused by the stricter share of the price (issue 2167).
 * n% on the cost is n / (100 + n) of the price; the last term keeps the boundary itself allowed.
 */
export const quotedContext = (ctx: EngineContext): EngineContext => ({
  ...ctx,
  min_margin_pct: Math.max(0, (100 * ctx.min_margin_pct) / (100 + ctx.min_margin_pct) - 1e-9),
});
