/**
 * `METHOD /admin/path → permission` for every core Medusa 2.25.5 and custom admin route (#284).
 *
 * Rules are checked in order; the first match wins, so specific paths come before their
 * resource's catch-all. A `:param` matches one segment; a trailing `/*` matches the rest.
 * **Anything that matches no rule is Owner only (deny by default).** Our own routes are listed
 * one by one: a unit test fails when a route file under src/api/admin has no exact rule.
 * Literal segments match **case-insensitively**, as Medusa's router does (`/EXPORT` = `/export`).
 */
import { isDeepStrictEqual } from "node:util";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { validateSetting } from "../settings/schemas";
import { AmbiguousLocationError, previewStockCount } from "../stock-count";
import {
  extraRights,
  newProduct,
  newVariant,
  productBatch,
  productEdit,
  variantBatch,
  variantEdit,
  type Variants,
} from "./product-write";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What a body- or data-dependent rule can look at. `params` keep their original case. */
export type CheckContext = {
  body: unknown;
  params: Record<string, string>;
  scope: MedusaContainer;
};

type KeyNeed =
  | { all: string[] } // every key
  | { any: string[] } // at least one key
  | { anyOf: string[][] } // every key of at least one group
  | { signedIn: true } // any active staff account (admin shell data)
  | { owner: true } // Owner role only
  // nobody, not even the Owner; the string says where to go instead (`ownerReads`: to the Owner)
  | { blocked: string; ownerReads?: string };

/**
 * A stock write at these locations (issue 1541): `need`, and for location-scoped staff only their
 * own location. `unknown` = a location the request names could not be read (a malformed value or
 * an inventory level that does not exist): refused for location-scoped staff.
 */
export interface NeedAtLocations {
  atLocations: string[];
  unknown?: boolean;
  need: Need;
}

export type Need =
  KeyNeed | NeedAtLocations | { check: (ctx: CheckContext) => Need | Promise<Need> }; // decided from the request

export type Rule = { methods: Method[] | "*"; path: string; need: Need };

const READ: Method[] = ["GET"];
const WRITE: Method[] = ["POST", "PUT", "PATCH", "DELETE"];

const key = (k: string): Need => ({ all: [k] });
const all = (...keys: string[]): Need => ({ all: keys });
const any = (...keys: string[]): Need => ({ any: keys });
const SIGNED_IN: Need = { signedIn: true };
const OWNER: Need = { owner: true };
/**
 * Medusa's own "Delete" of a customer (issue 2010) would leave the details on their orders, without
 * a page to erase them from. In both languages: Medusa's button shows the message as it is.
 */
const CUSTOMER_DELETE: Need = {
  blocked: `Nothing was deleted. Did the customer ask you to delete their data? Tell the Owner. / কিছুই মোছা হয়নি। গ্রাহক কি নিজের তথ্য মুছে ফেলতে বলেছেন? মালিককে জানান।`,
  ownerReads: `Nothing was deleted. Did the customer ask you to delete their data? Then use “Erase customer” in the card “Personal data” on the customer's page: it also removes their details from orders and messages, and cannot be undone. Otherwise leave the customer in the list. / কিছুই মোছা হয়নি। গ্রাহক কি নিজের তথ্য মুছে ফেলতে বলেছেন? তাহলে গ্রাহকের পেজে “ব্যক্তিগত তথ্য” কার্ডের “গ্রাহকের তথ্য মুছুন” ব্যবহার করুন: এতে অর্ডার ও মেসেজ থেকেও গ্রাহকের তথ্য মুছে যায়, আর তা ফেরানো যায় না। না বলে থাকলে গ্রাহককে তালিকায় রেখে দিন।`,
};
const TAX_BLOCKED: Need = { blocked: "Tax is managed in Settings → Tax." };
/** Medusa's workflow engine routes that write (issue 2246): staff work never needs them. */
const WORKFLOW_WRITE_BLOCKED: Need = {
  blocked:
    "Workflows are not run or changed here. Do the task on its own page in the admin. / এখানে ওয়ার্কফ্লো চালানো বা বদলানো যায় না। অ্যাডমিনে কাজটির নিজের পেজে করুন।",
};

/** True when `body` has any of `keys` at any depth. */
export function hasKeyDeep(body: unknown, keys: readonly string[]): boolean {
  if (Array.isArray(body)) return body.some((v) => hasKeyDeep(v, keys));
  if (body && typeof body === "object") {
    return Object.entries(body).some(([k, v]) => keys.includes(k) || hasKeyDeep(v, keys));
  }
  return false;
}

/** Fields that set a price on an order line or shipping method (product-owner decision B3). */
export const ORDER_PRICE_FIELDS = [
  "unit_price",
  "compare_at_unit_price",
  "is_custom_price",
  "custom_amount",
  "amount", // shipping method amount on a draft order (security re-test G1)
];

/**
 * Draft-order and order-edit writes: `base`, plus `prices.edit` when the body sets a price. With the
 * reason for a price that is too low (lib/order-price-guard.ts): Owner only.
 */
const orderNeed = (base: string, body: unknown): Need =>
  hasKeyDeep(body, ["below_margin_reason"])
    ? OWNER
    : hasKeyDeep(body, ORDER_PRICE_FIELDS)
      ? all(base, "prices.edit")
      : key(base);
const orderWrite = (base: string): Need => ({ check: ({ body }) => orderNeed(base, body) });

/** The steps of an open edit that change an item it has, after the path of the edit. */
export const CHANGED_ITEM_STEPS = ["items/item/:item_id", "items/:action_id"];
/**
 * Medusa's form on a draft sends the item's price along with every new number of pieces. Whether
 * that is a price change only shows under the order's lock: `orderPriceTyped` (lib/order-price-guard.ts) asks for
 * `prices.edit` when it is (issue 2511). Any other price field is asked for here.
 */
const changedItemWrite = (edit: string, base: string) =>
  CHANGED_ITEM_STEPS.map((step): Rule => ({
    methods: ["POST"],
    path: `${edit}/${step}`,
    need: {
      check: ({ body }) => {
        const rest: Record<string, unknown> = { ...(body as object | null) };
        delete rest.unit_price;
        return orderNeed(base, rest);
      },
    },
  }));

/**
 * Product and variant writes: `catalogue.edit`, plus the rights of the prices and stock settings
 * they change (product-write.ts, #287: an own role can have the one without the other). A product
 * import's file is not in the request: `productImportRights` reads it.
 */
const productWrite = (variants: (ctx: CheckContext) => Variants): Need => ({
  check: async (ctx) => all("catalogue.edit", ...(await extraRights(ctx.scope, variants(ctx)))),
});

/** Cancelling an order whose payment was captured means a refund: `refunds.create` too. */
const orderCancel: Need = {
  check: async ({ params, scope }) => {
    const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["id", "payment_collections.captured_amount"],
      filters: { id: params.id },
    });
    const collections =
      (data[0] as { payment_collections?: { captured_amount?: unknown }[] } | undefined)
        ?.payment_collections ?? [];
    const captured = collections.some((c) => Number(c?.captured_amount ?? 0) > 0);
    return captured ? all("orders.edit", "refunds.create") : key("orders.edit");
  },
};

/** View configurations: personal ones are open to any staff; system defaults need settings.edit. */
const viewWrite: Need = {
  check: async ({ body, params, scope }) => {
    if ((body as { is_system_default?: unknown } | null)?.is_system_default === true) {
      return key("settings.edit");
    }
    if (params.id && params.id !== "active") {
      const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "view_configuration",
        fields: ["id", "is_system_default"],
        filters: { id: params.id },
      });
      if ((data[0] as { is_system_default?: boolean } | undefined)?.is_system_default) {
        return key("settings.edit");
      }
    }
    return SIGNED_IN;
  },
};

/** GET on `prefix` and below → read; any write → write. */
function resource(prefix: string, read: Need, write: Need): Rule[] {
  return [
    { methods: READ, path: `${prefix}/*`, need: read },
    { methods: WRITE, path: `${prefix}/*`, need: write },
  ];
}

/**
 * The locations a request names (issue 1541); `unknown` when one cannot be read. `invalid`: why
 * the request cannot be right for anyone, for the answer instead of a refusal.
 */
type Named = { ids: string[]; unknown: boolean; invalid?: string };

/** Every `location_id` in a body, at any depth (batch `create` / `update`, `location_levels`). */
function locationIdsIn(body: unknown, found: Named = { ids: [], unknown: false }): Named {
  if (Array.isArray(body)) for (const v of body) locationIdsIn(v, found);
  else if (body && typeof body === "object") {
    for (const [k, v] of Object.entries(body)) {
      if (k === "location_id") {
        for (const id of [v].flat()) {
          if (typeof id === "string" && id) found.ids.push(id);
          else found.unknown = true;
        }
      } else locationIdsIn(v, found);
    }
  }
  return found;
}

/**
 * Batch entries that name an inventory level by id: every `delete` entry, and an `update` entry's
 * optional `id`, which Medusa lets override the (item, location) it would otherwise update (core
 * inventory module, `updateInventoryLevels_`; security review of PR 1550). Their locations come
 * from the database; an id that is malformed or does not exist is unknown.
 */
async function levelIdLocations(ctx: CheckContext, found: Named): Promise<Named> {
  const body = ctx.body as { delete?: unknown; update?: unknown } | null;
  const ids: unknown[] = [];
  let unknown = found.unknown;
  if (body?.delete !== undefined) {
    if (Array.isArray(body.delete)) ids.push(...body.delete);
    else unknown = true;
  }
  if (body?.update !== undefined) {
    if (!Array.isArray(body.update)) unknown = true;
    else {
      for (const entry of body.update) {
        if (entry && typeof entry === "object" && "id" in entry) ids.push(entry.id);
      }
    }
  }
  if (!ids.every((id): id is string => typeof id === "string" && id !== "")) {
    return { ...found, unknown: true };
  }
  if (!ids.length) return { ...found, unknown };
  const wanted = new Set(ids as string[]);
  const levels = await ctx.scope
    .resolve(Modules.INVENTORY)
    .listInventoryLevels({ id: [...wanted] }, { select: ["id", "location_id"] });
  return {
    ids: [...found.ids, ...levels.map((l) => l.location_id)],
    unknown: unknown || levels.length !== wanted.size,
  };
}

/**
 * Every location an inventory item has stock at: deleting the item removes all its levels. An
 * item that cannot be found is unknown (fails closed: refused for location-scoped staff).
 */
async function itemLocations(ctx: CheckContext): Promise<Named> {
  const inventory = ctx.scope.resolve(Modules.INVENTORY);
  const id = ctx.params.id ?? "";
  const [found] = await inventory.listInventoryItems({ id: [id] }, { select: ["id"], take: 1 });
  if (!found) return { ids: [], unknown: true };
  const levels = await inventory.listInventoryLevels(
    { inventory_item_id: id },
    { select: ["location_id"] },
  );
  return { ids: levels.map((l) => l.location_id), unknown: false };
}

/** `need` at the locations `named` finds in the request (issue 1541). */
const stockAt = (need: Need, named: (ctx: CheckContext) => Named | Promise<Named>): Need => ({
  check: async (ctx) => {
    const { ids, unknown, invalid } = await named(ctx);
    return { atLocations: [...new Set(ids)], unknown, ...(invalid && { invalid }), need };
  },
});

/** Stock count rows: the same diff the route writes, so a location name maps the same way. */
async function countedLocations(ctx: CheckContext): Promise<Named> {
  const csv = (ctx.body as { csv?: unknown } | null)?.csv;
  if (typeof csv !== "string") return { ids: [], unknown: false }; // refused by the route's schema
  // Fails closed (security review of PR 1550): if the diff cannot be worked out, the locations are
  // unknown, so location-scoped staff are refused; others get the route's own error.
  // A location name that fits more than one location is a mistake in the file, not a try at another
  // location: still refused, with the text that says what to change (issue 1813).
  try {
    const { changes } = await previewStockCount(ctx.scope, csv);
    return { ids: changes.map((c) => c.location_id), unknown: false };
  } catch (err) {
    if (!(err instanceof AmbiguousLocationError)) return { ids: [], unknown: true };
    // The rows that could be read: one for another location is still kept in the activity log.
    return { ids: err.location_ids, unknown: true, invalid: err.message };
  }
}

/**
 * The top-level `location_id` of a body (issue 1548). Absent or null is unknown when `required`:
 * Medusa then picks a location itself (an order fulfilment falls back to its shipping option's).
 */
function bodyLocation(body: unknown, required: boolean): Named {
  const id = (body as { location_id?: unknown } | null)?.location_id;
  if (id === undefined || id === null) return { ids: [], unknown: required };
  return typeof id === "string" && id ? { ids: [id], unknown: false } : { ids: [], unknown: true };
}

/** Both sets of locations; unknown when either is. */
const both = (a: Named, b: Named): Named => ({
  ids: [...a.ids, ...b.ids],
  unknown: a.unknown || b.unknown,
});

/**
 * A record's own `location_id`, read from the database (issue 1548). A record that does not
 * exist is unknown (fails closed), and so is one with no location when `required`.
 */
function located(
  list: (ctx: CheckContext, id: string) => Promise<{ location_id?: string | null }[]>,
  param: string,
  required: boolean,
) {
  return async (ctx: CheckContext): Promise<Named> => {
    const [found] = await list(ctx, ctx.params[param] ?? "");
    if (!found) return { ids: [], unknown: true };
    if (!found.location_id) return { ids: [], unknown: required };
    return { ids: [found.location_id], unknown: false };
  };
}

const reservation = (ctx: CheckContext, id: string) =>
  ctx.scope
    .resolve(Modules.INVENTORY)
    .listReservationItems({ id: [id] }, { select: ["id", "location_id"], take: 1 });
const fulfilment = (ctx: CheckContext, id: string) =>
  ctx.scope
    .resolve(Modules.FULFILLMENT)
    .listFulfillments({ id: [id] }, { select: ["id", "location_id"], take: 1 });
/**
 * The locations of the parcels named in a bulk courier booking. A parcel that does not exist or
 * has no location is unknown (fails closed), as for the single booking.
 */
async function bulkParcelLocations(ctx: CheckContext): Promise<Named> {
  const parcels = (ctx.body as { parcels?: unknown } | null)?.parcels;
  const ids = Array.isArray(parcels)
    ? parcels.map((p) => (p as { fulfillment_id?: unknown } | null)?.fulfillment_id)
    : [];
  if (!ids.length || !ids.every((id): id is string => typeof id === "string" && !!id)) {
    return { ids: [], unknown: true }; // refused by the route's schema
  }
  const found = await ctx.scope
    .resolve(Modules.FULFILLMENT)
    .listFulfillments({ id: ids }, { select: ["id", "location_id"], take: ids.length });
  const locations = found.map((f) => f.location_id).filter((l): l is string => !!l);
  return { ids: locations, unknown: locations.length !== new Set(ids).size };
}
const orderReturn = (ctx: CheckContext, id: string) =>
  ctx.scope
    .resolve(Modules.ORDER)
    .listReturns({ id: [id] }, { select: ["id", "location_id"], take: 1 });

/**
 * Where confirming a change to an order can move stock (issue 1548): Medusa reserves new items at
 * any location of the order's sales channel and releases the order's current reservations. An
 * order (or claim / exchange) that does not exist, or has no sales channel, is unknown.
 */
async function orderStockLocations(ctx: CheckContext, orderId: string): Promise<Named> {
  const query = ctx.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["id", "sales_channel_id", "items.id"],
    filters: { id: orderId },
  });
  const order = orders[0] as { sales_channel_id?: string | null; items?: { id: string }[] };
  if (!order?.sales_channel_id) return { ids: [], unknown: true };
  const { data: channels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "stock_locations.id"],
    filters: { id: order.sales_channel_id },
  });
  const channel = channels[0] as { stock_locations?: ({ id: string } | null)[] } | undefined;
  if (!channel) return { ids: [], unknown: true };
  const items = (order.items ?? []).map((i) => i.id);
  const reservations = items.length
    ? await ctx.scope
        .resolve(Modules.INVENTORY)
        .listReservationItems({ line_item_id: items }, { select: ["location_id"] })
    : [];
  return {
    ids: [
      ...(channel.stock_locations ?? []).flatMap((l) => (l ? [l.id] : [])),
      ...reservations.map((r) => r.location_id),
    ],
    unknown: false,
  };
}

/** The order a claim or exchange belongs to, then its stock locations. */
const changeStockLocations =
  (list: "listOrderClaims" | "listOrderExchanges") =>
  async (ctx: CheckContext): Promise<Named> => {
    const orders = ctx.scope.resolve(Modules.ORDER);
    const [found] = await orders[list](
      { id: [ctx.params.id ?? ""] },
      { select: ["id", "order_id"], take: 1 },
    );
    return found ? orderStockLocations(ctx, found.order_id) : { ids: [], unknown: true };
  };

/**
 * Product fields that count as content (text, media) for `catalogue.edit_content`, so a Writer or
 * Content & SEO editor can save them through the core product route. Any other field (handle =
 * the URL, status, categories, variants, prices, sales channels, brand …) needs `catalogue.edit`.
 * The only metadata key they may set here is `seo_noindex`, and only with `content.publish` too;
 * SEO and content text go through our own routes, which check them (issues 304, 303).
 * `additional_data` is content-safe only when it holds nothing but `expected_updated_at` (the
 * stale-write check, issue 2325) or is empty or null (no change); any other key, such as
 * `brand_id`, needs `catalogue.edit`.
 */
export const PRODUCT_CONTENT_FIELDS = new Set([
  "title",
  "subtitle",
  "description",
  "thumbnail",
  "images",
  "material",
]);

export const productUpdate: Need = {
  check: ({ body }) => {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const fields = Object.keys(b);
    const meta = b.metadata;
    const metaKeys =
      meta && typeof meta === "object" && !Array.isArray(meta) ? Object.keys(meta) : null;
    const extra = b.additional_data;
    const extraSafe =
      extra === null ||
      (!!extra &&
        typeof extra === "object" &&
        !Array.isArray(extra) &&
        Object.keys(extra).every((k) => k === "expected_updated_at"));
    const contentOnly =
      fields.length > 0 &&
      fields.every(
        (f) =>
          PRODUCT_CONTENT_FIELDS.has(f) ||
          f === "metadata" ||
          (f === "additional_data" && extraSafe),
      ) &&
      (!("metadata" in b) || (metaKeys !== null && metaKeys.every((k) => k === "seo_noindex")));
    if (!contentOnly) return productWrite((c) => productEdit(c.body, c.params.id ?? ""));
    return metaKeys?.includes("seo_noindex")
      ? { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] }
      : any("catalogue.edit_content", "catalogue.edit");
  },
};

/**
 * Product facts (issue 297): model, MPN, key features, key specs and the photo flag are product
 * content. The warranty is a promise to the customer, and `featured` (issue 1118) changes the
 * home page, so they need `catalogue.edit`.
 */
export const productDetails: Need = {
  check: ({ body }) =>
    body && typeof body === "object" && ("warranty" in body || "featured" in body)
      ? key("catalogue.edit")
      : any("catalogue.edit_content", "catalogue.edit"),
};

/**
 * Product notes (issue 303) are product content, except the warranty terms in words: like the
 * warranty months, they are a promise to the customer and need `catalogue.edit`.
 */
export const productContent: Need = {
  check: ({ body }) =>
    body && typeof body === "object" && ("warranty_text" in body || "warranty_text_bn" in body)
      ? key("catalogue.edit")
      : any("catalogue.edit_content", "catalogue.edit"),
};

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * The whole key of a private file the backend stored as `<name>-<uuid>.<ext>` (issue 1506: a
 * substring match let any id that merely contained the name through). R2 keys are
 * `private/<name>-<uuid>-<ulid>.<ext>`; Medusa's local provider (dev, tests) writes
 * `private-<ms>-<name>-<uuid>.<ext>`. Matched on the lower-cased key.
 */
function privateFileKey(name: string, ext: string): RegExp {
  return new RegExp(
    `^(?:private/${name}-${UUID}-[0-9a-hjkmnp-tv-z]{26}|private-\\d+-${name}-${UUID})\\.${ext}$`,
  );
}

/**
 * Who may read an uploaded file (`GET /admin/uploads/:id` returns a fresh download URL, and
 * export file ids reach every role through notifications). Export files need the key of the
 * route that makes them: customer and order exports carry customer data, so `customers.export`;
 * product exports contain prices, so `prices.view`; inventory exports `stock.view`. Any other private file
 * (`private/` key, #22, or the local provider's `private-`) or export needs `customers.export`
 * (Owner, Manager, Accounts). Public media stays `catalogue.view`. Matched on the file id, name
 * or URL. The id must already be decoded once, as the router and query parser do (route params
 * via paramsOf); nothing is decoded here, so a file is classified by the same key the file module
 * fetches (issue 1561).
 */
export function fileNeed(idOrName: string): { all: string[] } {
  const n = idOrName.toLowerCase();
  // Contact-form files hold the visitor's attachment (#851). Before the private/ catch-all,
  // which would otherwise allow anyone with customers.export (Accounts) to download them.
  if (privateFileKey("contact-ticket", "[a-z0-9]{2,5}").test(n)) {
    return { all: ["demand.view", "customers.view"] };
  }
  // Builder quotation PDFs (#607): the quote board's key, like the quotation routes.
  if (privateFileKey("builder-quotation", "pdf").test(n)) return { all: ["demand.view"] };
  if (/(customer|order)-exports/.test(n)) return { all: ["customers.export"] };
  if (n.includes("inventory-item-exports")) return { all: ["stock.view"] };
  if (n.includes("product-exports")) return { all: ["prices.view"] }; // they contain prices
  // `private/` from R2, `private-<ms>-` from the local provider (dev, tests).
  if (/^private[/-]/.test(n) || n.includes("-exports")) return { all: ["customers.export"] };
  return { all: ["catalogue.view"] };
}

/**
 * Business details: settings.view, or content.publish (Content & SEO edit the highlights).
 * Theme & Layout has its own keys (issue 353).
 */
/** Builder rules (issue 566): the store settings readers, and whoever may change the rules. */
const BUILDER_READ: Need = any("settings.view", "builder.edit");

const settingsRead: Need = {
  check: ({ params }) => {
    const k = params.key?.toLowerCase();
    if (k === "theme") return key("theme.view");
    if (k === "builder") return BUILDER_READ;
    // Search engine tokens and connection status (SEO Center, issue 526): Content & SEO too.
    if (k === "seo" || k === "robots") return any("settings.view", "content.view");
    // Title and description templates (SEO Center, issue 514), home banners, Shop by need tiles
    // and campaign pages (issues 1081, 1271, 244): Content & SEO too.
    if (
      k === "seo_templates" ||
      k === "home_banners" ||
      k === "shop_by_need" ||
      k === "campaign_pages"
    )
      return any("settings.view", "content.view");
    return k === "business" ? any("settings.view", "content.publish") : key("settings.view");
  },
};

/** Notification events whose template only the Owner may change (#368 security review). */
const OWNER_ONLY_TEMPLATES = ["password_reset", "staff_password_reset", "staff_invite"];

/**
 * Setting writes: `tax` (#627), `pricing`, `order_alerts` and `couriers` are Owner only; a change to the password-reset or staff-invite
 * notification templates is Owner only (#368); a `business` save that changes nothing but
 * `highlights` is also open to `content.publish` (Content & SEO); everything else settings.edit.
 */
const settingsWrite: Need = {
  check: async ({ params, body, scope }) => {
    const k = params.key?.toLowerCase();
    if (k === "tax") return OWNER;
    // The minimum margin: only the Owner goes below it, so only the Owner sets it.
    if (k === "pricing") return OWNER;
    // The addresses that get the order emails, with the customer's details.
    if (k === "order_alerts") return OWNER;
    // The tracking links in the emails to customers.
    if (k === "couriers") return OWNER;
    // Staff sign-in rules (lockout, session limits, password length; issue 288): Owner only.
    if (k === "staff_login") return OWNER;
    // The Package Builder rules have their own key (issue 566).
    if (k === "builder") return key("builder.edit");
    // A saved theme is live on the shop at once, so saving = publishing: both keys.
    if (k === "theme") return all("theme.edit", "theme.publish");
    // Verification tags and robots.txt are live on the shop at once: saving = publishing.
    if (k === "seo" || k === "robots") return any("settings.edit", "content.publish");
    // Templates change every page's title on the shop at once: saving = publishing.
    if (
      k === "seo_templates" ||
      k === "home_banners" ||
      k === "shop_by_need" ||
      k === "campaign_pages"
    )
      return any("settings.edit", "content.publish");
    // These templates carry a reset or invite link (#368 review): changing them is Owner only.
    if (k === "notifications") {
      const stored = await scope
        .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
        .getSetting("notifications");
      const ownerTemplates = (raw: unknown) => {
        const read = validateSetting("notifications", raw);
        const v = (read.ok ? read.value : raw) as { templates?: Record<string, unknown> } | null;
        return OWNER_ONLY_TEMPLATES.map((event) => v?.templates?.[event]);
      };
      const next = (body as { value?: unknown } | null)?.value;
      return isDeepStrictEqual(ownerTemplates(stored), ownerTemplates(next))
        ? key("settings.edit")
        : OWNER;
    }
    if (k === "business") {
      const stored = await scope
        .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
        .getSetting("business");
      const next = (body as { value?: unknown } | null)?.value;
      // Both values as the schema reads them, so a field added since the last save (blank by
      // default, e.g. `about`) is not a change. A value the schema refuses is compared as sent.
      const withoutHighlights = (raw: unknown) => {
        const read = validateSetting("business", raw);
        const v = read.ok ? read.value : raw;
        if (!v || typeof v !== "object") return v;
        const rest = { ...(v as Record<string, unknown>) };
        delete rest.highlights;
        return rest;
      };
      if (stored && isDeepStrictEqual(withoutHighlights(stored), withoutHighlights(next))) {
        return any("settings.edit", "content.publish");
      }
    }
    return key("settings.edit");
  },
};

export const ROUTE_TABLE: Rule[] = [
  // Free delivery (issue 964): its own route (not a stored setting); listed before `:key`.
  { methods: ["GET"], path: "/admin/settings/delivery", need: key("settings.view") },
  { methods: ["POST"], path: "/admin/settings/delivery", need: key("settings.edit") },
  // A payment method's logo for Admin → Payments (issue 1115): goes to the media library, but the
  // checkout changes only when the `payments` setting is saved with it.
  { methods: ["POST"], path: "/admin/settings/payments/logo", need: key("settings.edit") },
  { methods: ["GET"], path: "/admin/settings/:key", need: settingsRead },
  // Builder rules (issue 566): read with settings.view or builder.edit, saved with builder.edit
  // (the setting `builder` itself goes through `:key`: settingsRead / settingsWrite). The
  // accessory pickers list catalogue products, so they need catalogue.view too. "Test a build"
  // runs the engine with the screen's unsaved values and saves nothing: a reader may use it.
  { methods: ["GET"], path: "/admin/builder/status", need: BUILDER_READ },
  { methods: ["GET"], path: "/admin/system-status", need: key("settings.view") },
  // Builder insights (issue 569): counts only, for whoever reads the rules.
  { methods: ["GET"], path: "/admin/builder/insights", need: BUILDER_READ },
  {
    methods: ["GET"],
    path: "/admin/builder/variants",
    need: {
      anyOf: [
        ["settings.view", "catalogue.view"],
        ["builder.edit", "catalogue.view"],
      ],
    },
  },
  { methods: ["POST"], path: "/admin/builder/cctv/run", need: BUILDER_READ },
  { methods: ["POST"], path: "/admin/builder/security/run", need: BUILDER_READ },
  { methods: ["POST"], path: "/admin/settings/:key", need: settingsWrite },
  // --- Our own routes (each listed exactly) ---
  { methods: ["GET"], path: "/admin/theme/options", need: key("theme.view") },
  // Theme drafts, versions and rollback (issue 354): a draft never reaches the shop, so saving or
  // discarding it is theme.edit alone; publishing and rollback change the live shop: both keys.
  { methods: ["GET"], path: "/admin/theme/draft", need: key("theme.view") },
  { methods: ["POST", "DELETE"], path: "/admin/theme/draft", need: key("theme.edit") },
  { methods: ["GET"], path: "/admin/theme/versions", need: key("theme.view") },
  {
    methods: ["POST"],
    path: "/admin/theme/publish",
    need: all("theme.edit", "theme.publish"),
  },
  {
    methods: ["POST"],
    path: "/admin/theme/rollback/:version",
    need: all("theme.edit", "theme.publish"),
  },
  // Storefront preview of the saved draft (issue 358): whoever may look at the theme screen may
  // look at its draft on the shop. The link is for their own browser only.
  { methods: ["POST"], path: "/admin/theme/preview", need: any("theme.view", "theme.edit") },
  // A logo for a theme logo slot (issue 357): goes to the media library, but nothing on the shop
  // changes until a draft with it is published, so theme.edit (no media.edit needed).
  { methods: ["POST"], path: "/admin/theme/logo", need: key("theme.edit") },
  { methods: ["GET"], path: "/admin/me/permissions", need: SIGNED_IN },
  // The login page's shop name and logo: public before sign-in (PUBLIC_ADMIN_PATHS), any staff after.
  { methods: ["GET"], path: "/admin/login-brand", need: SIGNED_IN },
  // Private file download link: the route checks fileNeed() for the requested id itself.
  { methods: ["GET"], path: "/admin/files/download", need: SIGNED_IN },
  { methods: ["GET"], path: "/admin/roles", need: any("staff.manage", "staff.invite_limited") },
  // The shop's own roles (#287).
  { methods: ["DELETE"], path: "/admin/roles/:key", need: key("staff.manage") },
  { methods: ["POST"], path: "/admin/roles/:key/mfa", need: key("staff.manage") }, // issue 289
  { methods: ["POST"], path: "/admin/roles/:key/duplicate", need: key("staff.manage") },
  { methods: ["POST"], path: "/admin/roles/:key/permissions", need: key("staff.manage") },
  { methods: ["POST"], path: "/admin/roles/:key/reset", need: key("staff.manage") },
  // staff.invite_limited may assign Sales / Warehouse only: checked in the route.
  {
    methods: ["POST"],
    path: "/admin/users/:id/role",
    need: any("staff.manage", "staff.invite_limited"),
  },
  { methods: ["GET"], path: "/admin/staff", need: any("staff.manage", "staff.invite_limited") },
  // staff.invite_limited may invite with Sales / Warehouse only; nobody as Owner: in the route.
  {
    methods: ["GET", "POST"],
    path: "/admin/staff/invites",
    need: any("staff.manage", "staff.invite_limited"),
  },
  // "Copy link" (issue 2137): the same rule as inviting, checked in the route.
  {
    methods: ["POST"],
    path: "/admin/staff/invites/:id/link",
    need: any("staff.manage", "staff.invite_limited"),
  },
  { methods: ["POST"], path: "/admin/users/:id/disable", need: key("staff.manage") },
  { methods: ["POST"], path: "/admin/users/:id/enable", need: key("staff.manage") },
  // Removes a two-factor setup (issue 289): a lost phone and no recovery codes.
  { methods: ["POST"], path: "/admin/users/:id/mfa/reset", need: key("staff.manage") },
  // Support access for a Developer account, given and ended by the Owner (issue 291).
  { methods: ["POST"], path: "/admin/users/:id/support-access", need: key("staff.manage") },
  { methods: ["POST"], path: "/admin/users/:id/support-access/end", need: key("staff.manage") },
  // Clears a staff sign-in lock (issue 288).
  { methods: ["POST"], path: "/admin/users/:id/unlock", need: key("staff.manage") },
  // Cost and margin are added only with cost.view (in the route and by the response filter).
  { methods: ["GET"], path: "/admin/variants/:id/pricing", need: key("prices.view") },
  { methods: ["POST"], path: "/admin/variants/:id/pricing", need: key("prices.edit") },
  { methods: ["POST"], path: "/admin/variants/:id/cost", need: key("cost.edit") },
  // The shop price of a variant (issue 2311): the same rights as Medusa's variant price save.
  {
    methods: ["POST"],
    path: "/admin/variants/:id/shop-price",
    // Below cost plus the minimum margin only the Owner, with a reason (issue 2435).
    need: {
      check: ({ body }) =>
        hasKeyDeep(body, ["below_margin_reason"]) ? OWNER : all("catalogue.edit", "prices.edit"),
    },
  },
  // Bulk (quantity) prices of a variant (issue 905).
  { methods: ["GET"], path: "/admin/variants/:id/quantity-prices", need: key("prices.view") },
  {
    methods: ["POST"],
    path: "/admin/variants/:id/quantity-prices",
    need: {
      check: ({ body }) => (hasKeyDeep(body, ["below_margin_reason"]) ? OWNER : key("prices.edit")),
    },
  },
  // "Put on sale" for one variant (issue 2390). A save is checked against the minimum margin,
  // so it needs cost.view too; below it only the Owner, with a reason (as campaigns, issue 2391).
  { methods: ["GET"], path: "/admin/variants/:id/sale", need: key("prices.view") },
  {
    methods: ["POST"],
    path: "/admin/variants/:id/sale",
    need: {
      check: ({ body }) =>
        hasKeyDeep(body, ["below_margin_reason"]) ? OWNER : all("prices.edit", "cost.view"),
    },
  },
  { methods: ["DELETE"], path: "/admin/variants/:id/sale", need: key("prices.edit") },
  // Sold by the metre or as one piece (issue 840): a variant edit, like Medusa's own.
  { methods: ["GET"], path: "/admin/variants/:id/sale-unit", need: key("catalogue.view") },
  // Piece or metre changes what the same price buys (issue 287).
  {
    methods: ["POST"],
    path: "/admin/variants/:id/sale-unit",
    need: all("catalogue.edit", "prices.edit"),
  },
  // Flash deal mark and deal quantities of a sale price list (issue 1073).
  { methods: ["GET"], path: "/admin/price-lists/:id/flash-deal", need: key("prices.view") },
  { methods: ["POST"], path: "/admin/price-lists/:id/flash-deal", need: key("prices.edit") },
  // Sale campaigns (issue 2391): prices and costs both (the answers depend on cost prices);
  // products below the margin only with the Owner's reason (as promotions, issue 352).
  {
    methods: ["POST"],
    path: "/admin/price-campaigns/preview",
    need: {
      check: ({ body }) =>
        (body as { include_below_margin?: unknown } | null)?.include_below_margin === true
          ? OWNER
          : { all: ["prices.view", "cost.view"] },
    },
  },
  {
    methods: ["POST"],
    path: "/admin/price-lists/:id/campaign",
    need: {
      check: ({ body }) =>
        hasKeyDeep(body, ["below_margin_reason"]) ? OWNER : { all: ["prices.edit", "cost.view"] },
    },
  },
  // Their answers let a reader work out cost prices (issue 352). Promotions stay Owner only.
  { methods: ["GET"], path: "/admin/promotions/:id/margin-check", need: OWNER },
  { methods: ["POST"], path: "/admin/promotions/:id/activate", need: OWNER },
  {
    methods: ["GET"],
    path: "/admin/price-lists/:id/margin-check",
    need: all("prices.view", "cost.view"),
  },
  // Erases an order without a customer record (issue 2059): Owner only, as for a customer.
  { methods: ["GET"], path: "/admin/orders/:id/open-points", need: OWNER },
  { methods: ["POST"], path: "/admin/orders/:id/erase", need: OWNER },
  // An order that joined a customer's account by its email and number (issue 2112).
  { methods: ["GET"], path: "/admin/orders/:id/joined-account", need: key("orders.view") },
  { methods: ["DELETE"], path: "/admin/orders/:id/joined-account", need: key("orders.edit") },
  { methods: ["POST"], path: "/admin/orders/:id/cod-call", need: key("orders.edit") },
  // Internal staff notes (#755): the same key as a COD call note.
  { methods: ["POST"], path: "/admin/orders/:id/notes", need: key("orders.edit") },
  // Paid without enough stock (issue 2169): it is dealt with; it may take reserved pieces.
  { methods: ["POST"], path: "/admin/orders/:id/stock-short/solved", need: key("orders.edit") },
  { methods: ["POST"], path: "/admin/orders/:id/use-reserved-pieces", need: key("orders.edit") },
  // Delivery milestones (issue 789): packed and out for delivery are fulfilment steps.
  { methods: ["POST"], path: "/admin/orders/:id/tracking", need: key("orders.fulfil") },
  // Courier API booking (#468, #471): the same key as marking a parcel shipped by hand, and
  // the fulfilment's own location for location-scoped staff (issue 1548).
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/courier-booking/cancel",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  // A sent parcel came back, or is lost (issue 1965): "lost" writes goods off, so also the key that
  // records money.
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/not-arrived",
    need: {
      check: ({ body }) =>
        stockAt(
          (body as { result?: unknown } | null)?.result === "came_back"
            ? key("orders.fulfil")
            : all("orders.fulfil", "payments.mark_paid"),
          async (ctx) =>
            both(
              bodyLocation(ctx.body, false),
              await located(fulfilment, "fulfillment_id", true)(ctx),
            ),
        ),
    },
  },
  // Replaces core's route, with the rule of every other fulfilment route (issue 1890).
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/mark-as-delivered",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  // What staff enter about a parcel (issue 483): adding and withdrawing at the parcel's location.
  { methods: ["GET"], path: "/admin/orders/:id/parcel-events", need: key("orders.view") },
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/events",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  {
    methods: ["DELETE"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/events/:event_id",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  // Several parcels at once: the same key at every parcel's own location.
  {
    methods: ["POST"],
    path: "/admin/courier-bookings",
    need: stockAt(key("orders.fulfil"), bulkParcelLocations),
  },
  // Where the order's stock is reserved (issue 1779): names of locations, no quantities in stock.
  { methods: ["GET"], path: "/admin/orders/:id/packing-locations", need: key("orders.view") },
  // What each parcel's courier collects (#495): amounts the order page shows anyway.
  { methods: ["GET"], path: "/admin/orders/:id/parcel-cash", need: key("orders.view") },
  // What came in at the door after the total went down (issue 1845).
  { methods: ["GET"], path: "/admin/orders/:id/cash-collected", need: key("orders.view") },
  {
    methods: ["POST"],
    path: "/admin/orders/:id/cash-collected",
    // In spite of a parcel that is still on its way: only the Owner.
    need: {
      check: ({ body }) =>
        (body as { parcel_lost?: unknown } | null)?.parcel_lost
          ? all("payments.mark_paid", "refunds.create")
          : key("payments.mark_paid"),
    },
  },
  // The delivery charge of an order that brought nothing (issue 1942).
  { methods: ["POST"], path: "/admin/orders/:id/give-up-delivery", need: OWNER },
  // Money a customer paid before the delivery (issue 1921).
  { methods: ["GET"], path: "/admin/orders/:id/advance", need: key("orders.view") },
  { methods: ["POST"], path: "/admin/orders/:id/advance", need: key("payments.mark_paid") },
  // Money that came in after "the customer paid less" (issue 1965).
  { methods: ["POST"], path: "/admin/orders/:id/late-cash", need: key("payments.mark_paid") },
  // Invoice PDFs (#345): whoever may open the order may print it.
  { methods: ["GET"], path: "/admin/orders/:id/invoice.pdf", need: key("orders.view") },
  // Which payments of an order staff refund from the gateway's merchant panel (issue 491).
  { methods: ["GET"], path: "/admin/orders/:id/refunds-by-hand", need: key("orders.view") },
  // Whether the checkout finished this order (issue 1976).
  { methods: ["GET"], path: "/admin/orders/:id/unfinished", need: key("orders.view") },
  // What the customer reads about the returns (issue 1835): the same key as declining one.
  { methods: ["GET"], path: "/admin/orders/:id/return-notices", need: key("orders.view") },
  { methods: ["POST"], path: "/admin/returns/:id/notice", need: key("refunds.create") },
  // The old product of an exchange or claim never comes back (issue 2003). No stock changes.
  { methods: ["POST"], path: "/admin/returns/:id/not-coming", need: key("refunds.create") },
  { methods: ["POST"], path: "/admin/returns/:id/not-charged", need: key("refunds.create") },
  { methods: ["GET"], path: "/admin/invoices", need: key("orders.view") },
  // Parcel labels (issue 495): the same details as the invoice; the route keeps location-limited
  // staff to the parcels packed at their own location.
  { methods: ["GET"], path: "/admin/parcel-labels", need: key("orders.view") },
  // Shipments (#492). The route leaves the phone out without customers.view and keeps
  // location-limited staff to the parcels packed at their own location.
  { methods: ["GET"], path: "/admin/shipments", need: key("orders.view") },
  // Figures per courier over the same parcels (issue 581): no money, no customer.
  { methods: ["GET"], path: "/admin/shipments/performance", need: key("orders.view") },
  // Order queue (#342). The CSV holds customers' names, phones and addresses: export key too.
  { methods: ["GET"], path: "/admin/order-queue", need: key("orders.view") },
  // Online money that no order counts (issue 518): seen by whoever sees orders; staff count it
  // for the order (the same as marking it paid) or record the refund they sent.
  { methods: ["GET"], path: "/admin/unsettled-payments", need: key("orders.view") },
  {
    methods: ["POST"],
    path: "/admin/unsettled-payments/:id/count",
    need: key("payments.mark_paid"),
  },
  // Delivered without cash (issue 1978): nobody looks for that cash any more.
  { methods: ["POST"], path: "/admin/unsettled-payments/:id/count-by-owner", need: OWNER },
  {
    methods: ["POST"],
    path: "/admin/unsettled-payments/:id/refund-sent",
    need: key("refunds.create"),
  },
  {
    methods: ["POST"],
    path: "/admin/unsettled-payments/:id/refunds/:refund_id/answer",
    need: key("refunds.create"),
  },
  {
    methods: ["POST"],
    path: "/admin/unsettled-payments/notes/:id/settle",
    need: key("payments.mark_paid"),
  },
  {
    methods: ["POST"],
    path: "/admin/unsettled-payments/notes/:id/count",
    need: key("payments.mark_paid"),
  },
  {
    methods: ["GET"],
    path: "/admin/order-queue/export",
    need: all("orders.view", "customers.export"),
  },
  { methods: ["GET"], path: "/admin/audit", need: key("audit.view") },
  { methods: ["GET"], path: "/admin/audit/export", need: key("audit.export") },
  // The staff sign-in log (issue 288): client addresses and browsers, so Owner only, not
  // everyone with audit.view. Its own table, kept 180 days.
  { methods: ["GET"], path: "/admin/sign-in-log", need: key("staff.manage") },
  { methods: ["GET"], path: "/admin/integrations", need: key("integrations.keys.view_status") },
  {
    methods: ["GET"],
    path: "/admin/integrations/:slug",
    need: key("integrations.keys.view_status"),
  },
  { methods: ["POST"], path: "/admin/integrations/:slug", need: key("integrations.keys.edit") },
  {
    methods: ["DELETE"],
    path: "/admin/integrations/:slug/secrets/:field",
    need: key("integrations.keys.edit"),
  },
  {
    methods: ["POST"],
    path: "/admin/integrations/:slug/test",
    need: key("integrations.keys.edit"),
  },
  { methods: ["GET"], path: "/admin/couriers", need: any("orders.view", "settings.view") },
  // A courier's own price and area lookups, for staff who book parcels: nothing of the shop's is
  // read. Not under /admin/integrations, whose courier connectors only the Owner may use.
  // Names to choose from when the shop's own people bring a parcel (issue 483): names only.
  { methods: ["GET"], path: "/admin/delivery-people", need: key("orders.fulfil") },
  { methods: ["GET"], path: "/admin/couriers/:code/quote", need: key("orders.fulfil") },
  { methods: ["GET"], path: "/admin/couriers/:code/areas", need: key("orders.fulfil") },
  // Brands (#299). The product's brand is set through core POST /admin/products/:id.
  { methods: ["GET"], path: "/admin/brands", need: key("catalogue.view") },
  { methods: ["POST"], path: "/admin/brands", need: key("catalogue.edit") },
  { methods: ["GET"], path: "/admin/brands/:id", need: key("catalogue.view") },
  { methods: ["POST", "DELETE"], path: "/admin/brands/:id", need: key("catalogue.edit") },
  // 301 redirects (issue 261): a saved rule is live on the shop at once, so writing = publishing.
  { methods: ["GET"], path: "/admin/redirects", need: key("content.view") },
  { methods: ["POST"], path: "/admin/redirects", need: key("content.publish") },
  { methods: ["POST"], path: "/admin/redirects/import", need: key("content.publish") },
  { methods: ["DELETE"], path: "/admin/redirects/:id", need: key("content.publish") },
  // The 404 log (issue 517): reading it is viewing; removing a path from it changes the list.
  { methods: ["GET"], path: "/admin/redirects/not-found", need: key("content.view") },
  { methods: ["POST"], path: "/admin/redirects/not-found", need: key("content.publish") },
  // SEO Center (issue 514): how many pages have their own SEO text (wins over the templates).
  { methods: ["GET"], path: "/admin/seo/overrides", need: key("content.view") },
  // Home banners (issue 1081): the client.json banners the admin starts from.
  { methods: ["GET"], path: "/admin/home-banners/defaults", need: key("content.view") },
  // The size of one banner photo, for the "heavy photo" warning (issue 329).
  { methods: ["GET"], path: "/admin/home-banners/image-size", need: key("content.view") },
  // Shop by need (issue 1271): the client.json tiles the admin starts from.
  { methods: ["GET"], path: "/admin/shop-by-need/defaults", need: key("content.view") },
  // SEO Center (issue 511): IndexNow status; "submit all" pings the engines, so it publishes.
  { methods: ["GET"], path: "/admin/seo/indexnow", need: key("content.view") },
  { methods: ["POST"], path: "/admin/seo/indexnow", need: key("content.publish") },
  // Search metrics (issue 587): reading the snapshot is viewing. Refresh and the keyword list
  // publish. The Search Console key is saved on the Integrations screen (settings.edit).
  { methods: ["GET"], path: "/admin/seo/metrics", need: key("content.view") },
  { methods: ["POST"], path: "/admin/seo/metrics/run", need: key("content.publish") },
  { methods: ["POST"], path: "/admin/seo/metrics/settings", need: key("content.publish") },
  // Sitemap URL counts (issue 529). Counting reads the storefront and stores the snapshot.
  { methods: ["POST"], path: "/admin/seo/sitemaps", need: key("content.publish") },
  { methods: ["GET"], path: "/admin/seo/sitemaps", need: key("content.view") },
  // SEO issues report (issue 529). Running it saves the report and its clock, so it publishes.
  { methods: ["POST"], path: "/admin/seo/issues/run", need: key("content.publish") },
  { methods: ["GET"], path: "/admin/seo/issues", need: key("content.view") },
  // Product feeds (issues 504, 510): counts the storefront already publishes. Read only.
  { methods: ["GET"], path: "/admin/seo/feeds", need: key("content.view") },
  // Lists the whole catalogue (products and their state): catalogue and content rights.
  {
    methods: ["GET"],
    path: "/admin/seo/indexability",
    need: { all: ["catalogue.view", "content.view"] },
  },
  // Reads one product's state by its handle (issue 1324): the product SEO widget's canonical check.
  { methods: ["GET"], path: "/admin/seo/canonical-check", need: key("catalogue.view") },
  // Spec attributes (#302): values are product content (Writer, Content & SEO may edit).
  { methods: ["GET"], path: "/admin/attributes", need: key("catalogue.view") },
  // An attribute's labels, unit and options (issue 1125): the shop's filter vocabulary.
  { methods: ["POST"], path: "/admin/attributes/:id", need: key("catalogue.edit") },
  { methods: ["GET"], path: "/admin/products/:id/attributes", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/products/:id/attributes",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  // The same values in bulk from a CSV (issue 1080).
  {
    methods: ["POST"],
    path: "/admin/spec-import",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  // How a category draws one facet (issue 969). Writers edit product values, not this.
  {
    methods: ["POST"],
    path: "/admin/categories/:id/attributes",
    need: key("catalogue.edit"),
  },
  // A category's place in the tree (issue 391), as Medusa's own category update.
  { methods: ["POST"], path: "/admin/categories/:id/move", need: key("catalogue.edit") },
  // Product count per category (issue 1160): catalogue data, read only.
  { methods: ["GET"], path: "/admin/categories/product-counts", need: key("catalogue.view") },
  // Page content in metadata (issues 303, 304, 309), checked with the storefront's read rules.
  // Product notes and SEO text are product content. A category page's text is live at once, so
  // it needs the right to publish (Content & SEO) or to edit the catalogue; a Writer cannot.
  {
    methods: ["POST"],
    path: "/admin/products/:id/content",
    need: productContent,
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/seo",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  { methods: ["POST"], path: "/admin/products/:id/details", need: productDetails },
  // PDF documents on a product page (issue 808): reading is a catalogue view; setting the list
  // needs the media right and a product photo/content right, like picking a library photo.
  { methods: ["GET"], path: "/admin/products/:id/documents", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/products/:id/documents",
    need: {
      anyOf: [
        ["media.edit", "catalogue.edit"],
        ["media.edit", "catalogue.edit_content"],
      ],
    },
  },
  { methods: ["POST"], path: "/admin/products/:id/discontinued", need: key("catalogue.edit") },
  { methods: ["POST"], path: "/admin/products/:id/stock-threshold", need: key("stock.edit") },
  // Staff-only data checks on products (never on the Store API). Setting the product to draft
  // changes what the shop sells, so that needs `catalogue.edit`.
  { methods: ["GET"], path: "/admin/product-checks", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/products/:id/check",
    need: {
      check: ({ body }) =>
        body && typeof body === "object" && (body as { draft?: unknown }).draft === true
          ? key("catalogue.edit")
          : any("catalogue.edit_content", "catalogue.edit"),
    },
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/check/resolve",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  {
    methods: ["POST"],
    path: "/admin/categories/:id/content",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  // A brand page's text (#164): live at once, the same right as a category page's text.
  {
    methods: ["POST"],
    path: "/admin/brands/:id/content",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  // Indexable filter landing pages (issues 311, 859): live on the shop and in the sitemap at
  // once, so the same right as a category page's text.
  { methods: ["GET"], path: "/admin/filter-pages", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/filter-pages",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  {
    methods: ["POST", "DELETE"],
    path: "/admin/filter-pages/:id",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  // "X vs Y" comparison pages (issue 194): public and in the sitemap once published, so the same
  // right as a filter page.
  { methods: ["GET"], path: "/admin/comparisons", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/comparisons",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  {
    methods: ["POST", "DELETE"],
    path: "/admin/comparisons/:id",
    need: { anyOf: [["catalogue.edit"], ["catalogue.edit_content", "content.publish"]] },
  },
  // Products overview (issue 306): the list is catalogue data; stock columns need stock.view too
  // (checked in the route).
  { methods: ["GET"], path: "/admin/products-overview", need: key("catalogue.view") },
  // The channel a new product is sold in (issue 2318): only for those who may create one.
  { methods: ["GET"], path: "/admin/shop-channel", need: key("catalogue.edit") },
  // Demand board (#322): lists hold customer contact details.
  { methods: ["GET"], path: "/admin/demand/summary", need: key("demand.view") },
  { methods: ["GET"], path: "/admin/demand/alerts", need: key("demand.view") },
  { methods: ["GET"], path: "/admin/demand/requests", need: key("demand.view") },
  { methods: ["POST"], path: "/admin/demand/alerts/:id", need: key("demand.edit") },
  { methods: ["POST"], path: "/admin/demand/requests/:id", need: key("demand.edit") },
  // Contact tickets (#851). The file needs customer details as well as the demand board:
  // the list itself hides name, phone, email and the message without customers.view.
  { methods: ["GET"], path: "/admin/demand/tickets", need: key("demand.view") },
  { methods: ["POST"], path: "/admin/demand/tickets/:id", need: key("demand.edit") },
  // Builder leads (issue 610): the Demand board's keys. The list hides name, phone, area and the
  // note without customers.view.
  { methods: ["GET"], path: "/admin/demand/leads", need: key("demand.view") },
  { methods: ["POST"], path: "/admin/demand/leads/:id", need: key("demand.edit") },
  {
    methods: ["GET"],
    path: "/admin/demand/tickets/:id/file",
    need: all("demand.view", "customers.view"),
  },
  // Requests to delete an account (issue 223): each row is a customer. Closing one is the Owner's.
  {
    methods: ["GET"],
    path: "/admin/demand/deletion-requests",
    need: all("demand.view", "customers.view"),
  },
  { methods: ["DELETE"], path: "/admin/demand/deletion-requests/:id", need: OWNER },
  // Quotations (#607): the Demand board's keys. Contact details inside need customers.view
  // (the route leaves them out otherwise); prices are live, so creating needs no prices key.
  { methods: ["GET"], path: "/admin/quotations", need: key("demand.view") },
  { methods: ["POST"], path: "/admin/quotations", need: key("demand.edit") },
  { methods: ["GET"], path: "/admin/quotations/:id", need: key("demand.view") },
  { methods: ["GET"], path: "/admin/quotations/:id/pdf", need: key("demand.view") },
  { methods: ["POST"], path: "/admin/quotations/:id/cancel", need: key("demand.edit") },
  // Issue 1786: a quotation's share link, as the quotation; the count is for the settings form.
  { methods: ["POST"], path: "/admin/quotations/:id/share-link", need: key("demand.edit") },
  {
    methods: ["POST"],
    path: "/admin/quotations/:id/share-link/withdraw",
    need: key("demand.edit"),
  },
  { methods: ["GET"], path: "/admin/quotation-links/ending", need: key("settings.view") },
  // Reviews and questions (issue 903): one key reads the lists and moderates.
  { methods: ["GET"], path: "/admin/reviews", need: key("reviews.moderate") },
  { methods: ["POST"], path: "/admin/reviews/:id", need: key("reviews.moderate") },
  { methods: ["GET"], path: "/admin/questions", need: key("reviews.moderate") },
  { methods: ["POST"], path: "/admin/questions/:id", need: key("reviews.moderate") },
  // Issue 326: hiding is moderation; deleting for good also needs `content.publish`; the block
  // list acts on a customer account, so it also needs `customers.view`.
  { methods: ["POST"], path: "/admin/reviews/bulk/approve", need: key("reviews.moderate") },
  {
    methods: ["DELETE"],
    path: "/admin/reviews/:id",
    need: all("reviews.moderate", "content.publish"),
  },
  {
    methods: ["DELETE"],
    path: "/admin/questions/:id",
    need: all("reviews.moderate", "content.publish"),
  },
  {
    methods: ["GET", "POST"],
    path: "/admin/review-blocks",
    need: all("reviews.moderate", "customers.view"),
  },
  {
    methods: ["DELETE"],
    path: "/admin/review-blocks/:id",
    need: all("reviews.moderate", "customers.view"),
  },
  // Stock by location (issue 315): reading only; the route narrows it to the staff member's location.
  { methods: ["GET"], path: "/admin/stock-by-location", need: key("stock.view") },
  // Stock count upload (#318): Owner, Manager, Warehouse / Stock (and break-glass Developer).
  { methods: ["GET"], path: "/admin/stock-count/template", need: key("stock.edit") },
  // The dry run too: it shows another location's stock (issue 1541).
  {
    methods: ["POST"],
    path: "/admin/stock-count/preview",
    need: stockAt(key("stock.edit"), countedLocations),
  },
  {
    methods: ["POST"],
    path: "/admin/stock-count/apply",
    need: stockAt(key("stock.edit"), countedLocations),
  },
  // Expected restock records (issue 319). Receiving adds stock at the location in the body.
  { methods: ["GET"], path: "/admin/expected-restocks", need: key("stock.view") },
  { methods: ["POST"], path: "/admin/expected-restocks", need: key("stock.edit") },
  { methods: ["POST"], path: "/admin/expected-restocks/:id", need: key("stock.edit") },
  { methods: ["POST"], path: "/admin/expected-restocks/:id/cancel", need: key("stock.edit") },
  {
    methods: ["POST"],
    path: "/admin/expected-restocks/:id/receive",
    need: stockAt(key("stock.edit"), ({ body }) => bodyLocation(body, true)),
  },
  // Reorder points (issue 316). The all-locations point (`location_id: null`) is not a location
  // of their own for staff limited to one.
  { methods: ["GET"], path: "/admin/reorder-points", need: key("stock.view") },
  { methods: ["GET"], path: "/admin/reorder-points/report", need: key("stock.view") },
  { methods: ["GET"], path: "/admin/insights/sales", need: key("reports.view") },
  { methods: ["GET"], path: "/admin/products/:id/reorder-points", need: key("stock.view") },
  {
    methods: ["POST"],
    path: "/admin/reorder-points",
    need: stockAt(key("stock.edit"), ({ body }) => bodyLocation(body, true)),
  },
  // Stock transfer (issue 317). Lead's decision of 24 Dec 2026, recorded on the issue (the owner
  // may overrule): staff limited to one location may transfer FROM their own location TO any
  // other. Only the source (`from_location_id`) is checked here, on purpose: a transfer moves
  // stock and never creates it, sending to another branch is the normal flow, and a destination
  // check would leave single-location staff unable to transfer at all. A source that cannot be
  // read (missing, not a string) is unknown, so they are refused. Every transfer is audited with
  // both locations (`stock.transfer`), and a refusal as `stock.location_denied`.
  {
    methods: ["POST"],
    path: "/admin/stock-transfers",
    need: stockAt(key("stock.edit"), ({ body }) => {
      const from = (body as { from_location_id?: unknown } | null)?.from_location_id;
      return typeof from === "string" && from
        ? { ids: [from], unknown: false }
        : { ids: [], unknown: true };
    }),
  },

  // --- Admin shell: data every signed-in staff member's dashboard loads ---
  { methods: ["GET"], path: "/admin/users/me", need: SIGNED_IN },
  { methods: READ, path: "/admin/stores/*", need: SIGNED_IN },
  { methods: READ, path: "/admin/feature-flags", need: SIGNED_IN },
  { methods: READ, path: "/admin/plugins", need: SIGNED_IN },
  { methods: READ, path: "/admin/notifications/*", need: SIGNED_IN },
  { methods: READ, path: "/admin/currencies/*", need: SIGNED_IN },
  { methods: READ, path: "/admin/locales/*", need: SIGNED_IN },
  { methods: READ, path: "/admin/regions/*", need: SIGNED_IN },
  // Personal table column settings; system-default views need settings.edit (viewWrite).
  { methods: READ, path: "/admin/views/*", need: SIGNED_IN },
  { methods: WRITE, path: "/admin/views/:entity/configurations/:id", need: viewWrite },
  { methods: WRITE, path: "/admin/views/*", need: viewWrite },
  // Read-only admin chrome the dashboard loads on every Settings page (#739). Denying them made
  // the admin retry in a tight loop (~230 req/s per tab). Module keys, the user's own and the
  // default layout configuration, search-index status and Medusa announcements: no shop data.
  // Writes (layout saves, reindex, delete) stay Owner only.
  { methods: ["GET"], path: "/admin/modules", need: SIGNED_IN },
  { methods: ["GET"], path: "/admin/layouts/configurations", need: SIGNED_IN },
  { methods: ["GET"], path: "/admin/layouts/:zone/configuration", need: SIGNED_IN },
  { methods: ["GET"], path: "/admin/search-indexes", need: SIGNED_IN },
  { methods: ["GET"], path: "/admin/cloud/announcements", need: SIGNED_IN },

  // --- Catalogue ---
  // Literal paths before /admin/products/:id (which would also match "export").
  { methods: ["POST"], path: "/admin/products/export", need: key("catalogue.view") },
  {
    methods: ["POST"],
    path: "/admin/products/batch",
    need: productWrite(({ body }) => productBatch(body as object)),
  },
  // Prices and stock settings in the file: productImportRights (product-import.ts).
  { methods: ["POST"], path: "/admin/products/import/*", need: key("catalogue.edit") },
  { methods: ["POST"], path: "/admin/products/imports/*", need: key("catalogue.edit") },
  { methods: ["POST"], path: "/admin/products", need: productWrite((c) => newProduct(c.body)) },
  // The file to start an import from: the same permission as the import above.
  { methods: ["GET"], path: "/admin/products/import-template", need: key("catalogue.edit") },
  { methods: ["POST"], path: "/admin/products/:id", need: productUpdate },
  {
    methods: ["POST"],
    path: "/admin/products/:id/images/*",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/variants/:variant_id/images/*",
    need: any("catalogue.edit_content", "catalogue.edit"),
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/variants",
    need: productWrite((c) => newVariant(c.body)),
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/variants/batch",
    need: productWrite((c) => variantBatch(c.body)),
  },
  // Which stock items a variant is made of.
  {
    methods: WRITE,
    path: "/admin/products/:id/variants/inventory-items/*",
    need: all("catalogue.edit", "stock.edit"),
  },
  {
    methods: WRITE,
    path: "/admin/products/:id/variants/:variant_id/inventory-items/*",
    need: all("catalogue.edit", "stock.edit"),
  },
  {
    methods: ["POST"],
    path: "/admin/products/:id/variants/:variant_id",
    need: productWrite((c) => variantEdit(c.body, c.params.variant_id ?? "")),
  },
  ...resource("/admin/products", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/product-variants", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/product-categories", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/product-options", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/product-tags", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/product-types", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/collections", key("catalogue.view"), key("catalogue.edit")),
  ...resource("/admin/property-labels", key("catalogue.view"), key("catalogue.edit")),
  {
    methods: ["GET"],
    path: "/admin/uploads/:id",
    // The id is decoded once (paramsOf), like the one Medusa fetches: private%2F… is private/….
    need: { check: ({ params }) => fileNeed(params.id ?? "") },
  },
  ...resource(
    "/admin/uploads",
    key("catalogue.view"),
    any("catalogue.edit_content", "catalogue.edit"),
  ),
  // Media library (issue 808). Reading is `media.view`; every write is `media.edit`. Adding a
  // library image to a product also changes the product, so it needs a product photo right too.
  { methods: ["GET"], path: "/admin/media", need: key("media.view") },
  { methods: ["POST"], path: "/admin/media", need: key("media.edit") },
  {
    methods: ["POST"],
    path: "/admin/media/attach",
    need: {
      anyOf: [
        ["media.edit", "catalogue.edit"],
        ["media.edit", "catalogue.edit_content"],
      ],
    },
  },
  { methods: ["GET"], path: "/admin/media/:id", need: key("media.view") },
  { methods: ["POST", "DELETE"], path: "/admin/media/:id", need: key("media.edit") },
  { methods: ["POST"], path: "/admin/translations/settings/*", need: key("settings.edit") },
  ...resource(
    "/admin/translations",
    key("catalogue.view"),
    any("catalogue.edit_content", "catalogue.edit"),
  ),

  // --- Prices ---
  ...resource("/admin/price-lists", key("prices.view"), key("prices.edit")),
  // Whether prices include VAT: the Owner's, as Settings → Tax.
  ...resource("/admin/price-preferences", key("settings.view"), OWNER),

  // --- Stock ---
  { methods: ["POST"], path: "/admin/inventory-items/export", need: key("stock.view") },
  // Writes that name a location: location-scoped staff write their own location only (issue
  // 1541). The location can be in the path, the body (any depth) or, for batch deletes, behind
  // an inventory level id. Before the catch-all below; batch before :location_id.
  {
    methods: ["POST"],
    path: "/admin/inventory-items/location-levels/batch",
    need: stockAt(key("stock.edit"), (ctx) => levelIdLocations(ctx, locationIdsIn(ctx.body))),
  },
  {
    methods: ["POST"],
    path: "/admin/inventory-items/:id/location-levels/batch",
    need: stockAt(key("stock.edit"), (ctx) => levelIdLocations(ctx, locationIdsIn(ctx.body))),
  },
  {
    methods: ["POST", "DELETE"],
    path: "/admin/inventory-items/:id/location-levels/:location_id",
    need: stockAt(key("stock.edit"), ({ params }) => ({
      ids: [params.location_id!],
      unknown: false,
    })),
  },
  {
    methods: ["POST"],
    path: "/admin/inventory-items/:id/location-levels",
    need: stockAt(key("stock.edit"), ({ body }) => locationIdsIn(body)),
  },
  {
    methods: ["POST"],
    path: "/admin/inventory-items",
    need: stockAt(key("stock.edit"), ({ body }) => locationIdsIn(body)),
  },
  // Deleting an item removes its stock at every location (security review of PR 1550).
  {
    methods: ["DELETE"],
    path: "/admin/inventory-items/:id",
    need: stockAt(key("stock.edit"), itemLocations),
  },
  ...resource("/admin/inventory-items", key("stock.view"), key("stock.edit")),
  // A reservation holds stock at one location: the new one and the one it has (issue 1548).
  {
    methods: ["POST"],
    path: "/admin/reservations",
    need: stockAt(key("stock.edit"), ({ body }) => bodyLocation(body, true)),
  },
  {
    methods: ["POST"],
    path: "/admin/reservations/:id",
    need: stockAt(key("stock.edit"), async (ctx) =>
      both(bodyLocation(ctx.body, false), await located(reservation, "id", true)(ctx)),
    ),
  },
  {
    methods: ["DELETE"],
    path: "/admin/reservations/:id",
    need: stockAt(key("stock.edit"), located(reservation, "id", true)),
  },
  ...resource("/admin/reservations", key("stock.view"), key("stock.edit")),
  // Our own route instead of Medusa's: refused while the location is in use (issue 2027).
  { methods: ["DELETE"], path: "/admin/stock-locations/:id", need: key("settings.edit") },
  ...resource("/admin/stock-locations", key("stock.view"), key("settings.edit")),

  // --- Orders, fulfilment, payments (no refunds at launch: refunds.create is Owner only) ---
  // An order export holds every customer's email and addresses (security re-test G2).
  { methods: ["POST"], path: "/admin/orders/export", need: all("orders.view", "customers.export") },
  // Fulfilments at a location: location-scoped staff fulfil from, and act on fulfilments of,
  // their own location only (issue 1548). Without a location_id Medusa picks one: refused.
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments",
    need: stockAt(key("orders.fulfil"), ({ body }) => bodyLocation(body, true)),
  },
  {
    methods: ["POST"],
    path: "/admin/orders/:id/fulfillments/:fulfillment_id/*",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "fulfillment_id", true)),
  },
  { methods: ["POST"], path: "/admin/orders/:id/credit-lines", need: key("refunds.create") },
  // Not limited by location (issue 1590, decision b): cancelling an order, claim or exchange only
  // releases reservations and converting a draft order only creates them, at a location Medusa
  // picks; stocked quantity never changes. Confirming an order edit, claim or exchange is limited
  // (issue 1548, fails closed).
  { methods: ["POST"], path: "/admin/orders/:id/cancel", need: orderCancel },
  ...resource("/admin/orders", key("orders.view"), key("orders.edit")),
  ...resource("/admin/order-changes", key("orders.view"), key("orders.edit")),
  // Confirming an edit reserves and releases the order's stock (issue 1548).
  {
    methods: ["POST"],
    path: "/admin/order-edits/:id/confirm",
    need: stockAt(orderWrite("orders.edit"), (ctx) =>
      orderStockLocations(ctx, ctx.params.id ?? ""),
    ),
  },
  ...changedItemWrite("/admin/order-edits/:id", "orders.edit"),
  ...resource("/admin/order-edits", key("orders.view"), orderWrite("orders.edit")),
  // convert-to-order: no location limit (issue 1590, decision b; see the order cancel).
  {
    methods: ["POST"],
    path: "/admin/draft-orders/:id/convert-to-order",
    need: orderWrite("orders.create"),
  },
  // How the customer pays (issue 1934).
  {
    methods: ["POST"],
    path: "/admin/draft-orders/:id/payment-method",
    need: orderWrite("orders.create"),
  },
  ...changedItemWrite("/admin/draft-orders/:id/edit", "orders.create"),
  ...resource("/admin/draft-orders", key("orders.view"), orderWrite("orders.create")),
  {
    methods: ["POST"],
    path: "/admin/fulfillments",
    need: stockAt(key("orders.fulfil"), ({ body }) => bodyLocation(body, true)),
  },
  {
    methods: ["POST"],
    path: "/admin/fulfillments/:id/*",
    need: stockAt(key("orders.fulfil"), located(fulfilment, "id", true)),
  },
  ...resource("/admin/fulfillments", key("orders.view"), key("orders.fulfil")),
  { methods: READ, path: "/admin/fulfillment-providers/*", need: key("orders.view") },
  { methods: READ, path: "/admin/shipping-options/*", need: key("orders.view") },
  { methods: ["POST"], path: "/admin/payments/:id/refund", need: key("refunds.create") },
  // Capturing a payment is marking it received, the same as mark-as-paid: payments.mark_paid.
  { methods: ["POST"], path: "/admin/payments/:id/capture", need: key("payments.mark_paid") },
  // Cash on Delivery money of delivered parcels, several orders at once (issue 499).
  { methods: ["GET", "POST"], path: "/admin/cod-cash", need: key("payments.mark_paid") },
  ...resource("/admin/payments", key("orders.view"), key("orders.edit")),
  {
    methods: ["POST"],
    path: "/admin/payment-collections/:id/mark-as-paid",
    need: key("payments.mark_paid"),
  },
  ...resource("/admin/payment-collections", key("orders.view"), key("orders.edit")),
  // Returns, claims and exchanges move money back: post-launch, Owner only until then.
  // Receiving a return puts stock back at the return's location; a return, claim or exchange
  // names that location in its body (issue 1548).
  ...[
    "receive",
    "receive/*",
    "receive-items",
    "receive-items/*",
    "dismiss-items",
    "dismiss-items/*",
  ].map((sub): Rule => ({
    methods: WRITE,
    path: `/admin/returns/:id/${sub}`,
    need: stockAt(key("refunds.create"), located(orderReturn, "id", true)),
  })),
  {
    methods: ["POST"],
    path: "/admin/returns",
    need: stockAt(key("refunds.create"), ({ body }) => bodyLocation(body, false)),
  },
  {
    methods: ["POST"],
    path: "/admin/returns/:id",
    need: stockAt(key("refunds.create"), async (ctx) =>
      both(bodyLocation(ctx.body, false), await located(orderReturn, "id", false)(ctx)),
    ),
  },
  ...(["claims", "exchanges"] as const).flatMap((kind): Rule[] => [
    {
      methods: ["POST"],
      path: `/admin/${kind}/:id/inbound/items`,
      need: stockAt(key("refunds.create"), ({ body }) => bodyLocation(body, false)),
    },
    // Confirming reserves the new items, as an order edit does. Cancelling (`/cancel`, below) has
    // no location limit (issue 1590, decision b).
    {
      methods: ["POST"],
      path: `/admin/${kind}/:id/request`,
      need: stockAt(
        key("refunds.create"),
        changeStockLocations(kind === "claims" ? "listOrderClaims" : "listOrderExchanges"),
      ),
    },
  ]),
  ...resource("/admin/returns", key("orders.view"), key("refunds.create")),
  ...resource("/admin/claims", key("orders.view"), key("refunds.create")),
  ...resource("/admin/exchanges", key("orders.view"), key("refunds.create")),
  ...resource("/admin/refund-reasons", key("orders.view"), key("settings.edit")),
  ...resource("/admin/return-reasons", key("orders.view"), key("settings.edit")),

  // --- Customers ---
  { methods: ["POST"], path: "/admin/customers/export", need: key("customers.export") },
  { methods: ["DELETE"], path: "/admin/customers/:id", need: CUSTOMER_DELETE },
  // Access and erasure requests (security review M2): Owner only, audited in the routes.
  { methods: ["GET"], path: "/admin/customers/:id/personal-data", need: OWNER },
  { methods: ["GET"], path: "/admin/customers/:id/open-points", need: OWNER },
  { methods: ["POST"], path: "/admin/customers/:id/erase", need: OWNER },
  // A forgotten password on an account without an email (issue 2000).
  { methods: ["POST"], path: "/admin/customers/:id/email-recovery", need: OWNER },
  // Figures for the customer page (#334); the route leaves out what the role's keys do not open.
  { methods: ["GET"], path: "/admin/customers/:id/summary", need: key("customers.view") },
  // Someone asked for no more review or alert emails (issues 1738, 1718): as editing a customer.
  {
    methods: ["POST"],
    path: "/admin/email-opt-outs",
    need: all("customers.view", "orders.create"),
  },
  // A customer's groups: the same change as on /admin/customer-groups below, so the same right.
  { methods: WRITE, path: "/admin/customers/:id/customer-groups", need: OWNER },
  // Phone and showroom orders need a customer record.
  ...resource("/admin/customers", key("customers.view"), key("orders.create")),
  ...resource("/admin/customer-groups", key("customers.view"), OWNER),

  // --- Settings ---
  ...resource("/admin/sales-channels", key("catalogue.view"), key("settings.edit")),
  ...resource("/admin/shipping-options", key("settings.view"), key("settings.edit")),
  ...resource("/admin/shipping-profiles", key("settings.view"), key("settings.edit")),
  ...resource("/admin/shipping-option-types", key("settings.view"), key("settings.edit")),
  ...resource("/admin/fulfillment-sets", key("settings.view"), key("settings.edit")),
  // VAT has one way in: Settings → Tax (shop_settings `tax`, audited, syncs Medusa; #367).
  ...resource("/admin/tax-rates", key("settings.view"), TAX_BLOCKED),
  ...resource("/admin/tax-regions", key("settings.view"), TAX_BLOCKED),
  ...resource("/admin/tax-providers", key("settings.view"), key("settings.edit")),
  // A region decides how VAT is counted: made and deleted by the Owner. A save of one, and the
  // store's currencies below: lib/tax-setting-guard.ts.
  { methods: ["POST"], path: "/admin/regions", need: OWNER },
  { methods: ["DELETE"], path: "/admin/regions/:id", need: OWNER },
  { methods: WRITE, path: "/admin/regions/*", need: key("settings.edit") },
  { methods: WRITE, path: "/admin/stores/*", need: key("settings.edit") },

  // --- Staff ---
  // Core invite creation carries no role check: staff.manage only. Managers invite through
  // /admin/staff/invites, which checks the role (#286 review).
  { methods: ["POST"], path: "/admin/invites", need: key("staff.manage") },
  ...resource(
    "/admin/invites",
    any("staff.manage", "staff.invite_limited"),
    any("staff.manage", "staff.invite_limited"),
  ),
  { methods: READ, path: "/admin/users", need: any("staff.manage", "staff.invite_limited") },
  { methods: READ, path: "/admin/users/:id", need: any("staff.manage", "staff.invite_limited") },
  { methods: "*", path: "/admin/users/:id/roles/*", need: OWNER }, // Medusa Enterprise RBAC
  ...resource("/admin/users", key("staff.manage"), key("staff.manage")),

  // Our copy of Medusa's route (issue 2073), as the other promotion routes below.
  { methods: ["POST"], path: "/admin/campaigns/:id/promotions", need: OWNER },

  // Medusa's workflow engine (issue 2246): reading the executions stays Owner only (no rule);
  // every writing method below it (and on it), also on a route a later Medusa adds, is refused
  // for every role.
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    path: "/admin/workflows-executions/*",
    need: WORKFLOW_WRITE_BLOCKED,
  },

  // Everything else (api-keys, promotions, campaigns, workflows-executions reads, index, search,
  // layout writes, search reindex, audit-logs of Medusa Enterprise …) falls through: Owner only.
];

/** Splits a request path; literal pattern segments compare case-insensitively. */
export function matches(pattern: string, path: string): boolean {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  const wildcard = p[p.length - 1] === "*";
  const fixed = wildcard ? p.slice(0, -1) : p;
  if (wildcard ? s.length < fixed.length : s.length !== fixed.length) return false;
  return fixed.every((seg, i) => seg.startsWith(":") || seg === s[i]!.toLowerCase());
}

/** The `:param` values of `path` for `pattern` (original case). */
export function paramsOf(pattern: string, path: string): Record<string, string> {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  // Decoded once, as the router decodes them before the handler sees them, so a rule checks the
  // same id Medusa acts on (`iitem%5F…` is `iitem_…`; security review of PR 1550). requestPath()
  // refuses a path that does not decode, so this does not throw for a request the guard let in.
  return Object.fromEntries(
    p.flatMap((seg, i) =>
      seg.startsWith(":") && s[i] ? [[seg.slice(1), decodeURIComponent(s[i]!)]] : [],
    ),
  );
}

/** The first rule for this request, or undefined (→ Owner only). */
export function findRule(method: string, path: string): Rule | undefined {
  const normalised = path.replace(/\/+$/, "") || "/";
  return ROUTE_TABLE.find(
    (r) =>
      (r.methods === "*" || r.methods.includes(method as Method)) && matches(r.path, normalised),
  );
}

export type ResolvedNeed = KeyNeed | ResolvedAtLocations;
export interface ResolvedAtLocations {
  atLocations: string[];
  unknown?: boolean;
  invalid?: string;
  need: ResolvedNeed;
}

/** Resolves request-dependent rules to a concrete requirement. */
export async function resolveNeed(need: Need, ctx: CheckContext): Promise<ResolvedNeed> {
  if ("check" in need) return resolveNeed(await need.check(ctx), ctx);
  if ("atLocations" in need) return { ...need, need: await resolveNeed(need.need, ctx) };
  return need;
}
