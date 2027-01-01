import { MedusaModule } from "@medusajs/framework/modules-sdk";
import { GraphQLUtils } from "@medusajs/framework/utils";

/**
 * A list answers only with data the role may view.
 *
 * Which data that is comes from the types of the loaded modules and links, one step of a path at
 * a time. A type that is not listed here, and a name that no type has, is for the Owner only.
 */

/**
 * Response fields that carry cost price or margin. They are removed from every admin response
 * (at any depth) for a role without `cost.view` (#285, rbac/guard.ts stripCost), and lists are
 * not filtered or sorted by them for such a role (maySelectBy). Core Medusa never returns them
 * (cost has no module link); this is the safety net for our own routes and anything added later.
 */
export const COST_FIELDS = new Set([
  "cost_amount",
  "margin_pct",
  "margin",
  "variant_cost",
  // A sale campaign's settings (lib/price-campaign.ts CAMPAIGN_KEY): only for roles that can use
  // campaigns, which need cost.view (rbac/route-table.ts).
  "price_campaign",
  // Why the Owner sells below cost plus the minimum margin (issue 2435): says the cost is higher.
  "below_margin_reason",
]);

/** Any one of these keys shows the type; an empty list: everyone signed in. */
type Keys = readonly string[];

const CATALOGUE: Keys = ["catalogue.view"];
const PRICES: Keys = ["prices.view"];
const STOCK: Keys = ["stock.view"];
const ORDERS: Keys = ["orders.view"];
const CUSTOMERS: Keys = ["customers.view"];
/** How the shop delivers and is paid: set in the settings, used with orders and locations. */
const SHOP_SETUP: Keys = ["settings.view", "orders.view", "stock.view"];

const listed = (keys: Keys, names: string) => names.split(/\s+/).map((name) => [name, keys]);

const TYPE_KEYS: Record<string, Keys> = Object.fromEntries([
  ...listed([], "Region Country Currency Store StoreCurrency StoreLocale Locale PaymentProvider"),
  ...listed(
    CATALOGUE,
    "Product ProductVariant ProductCategory ProductTag ProductCollection ProductType ProductOption " +
      "ProductOptionValue ProductImage ProductVariantProductImage Translation Brand Attribute " +
      "CategoryAttribute ProductAttributeValue",
  ),
  ...listed(["catalogue.view", "orders.view", "stock.view", "settings.view"], "SalesChannel"),
  ...listed(["catalogue.view", "settings.view"], "ShippingProfile"),
  ...listed(PRICES, "PriceSet Price PriceList PriceRule PriceListRule VariantPriceInfo"),
  ...listed(STOCK, "InventoryItem InventoryLevel ReservationItem LinkProductVariantInventoryItem"),
  ...listed(
    SHOP_SETUP,
    "StockLocation StockLocationAddress FulfillmentSet ServiceZone GeoZone ShippingOption " +
      "ShippingOptionType ShippingOptionRule FulfillmentProvider",
  ),
  ...listed(
    ORDERS,
    "Order OrderAddress OrderSummary OrderItem OrderLineItem OrderLineItemAdjustment " +
      "OrderLineItemTaxLine OrderShippingMethod OrderShippingMethodAdjustment " +
      "OrderShippingMethodTaxLine OrderShipping OrderTransaction OrderCreditLine OrderChange " +
      "OrderChangeAction Return OrderReturnItem ReturnReason OrderClaim OrderClaimItem " +
      "OrderClaimItemImage OrderExchange OrderExchangeItem Fulfillment FulfillmentItem " +
      "FulfillmentLabel FulfillmentAddress PaymentCollection PaymentSession Payment Capture Refund " +
      "RefundReason Promotion",
  ),
  ...listed(CUSTOMERS, "Customer CustomerAddress CustomerGroup"),
  ...listed(["settings.view"], "TaxRegion TaxRate TaxRateRule TaxProvider"),
  ...listed(["staff.manage", "staff.invite_limited"], "User Invite"),
]);

/** Names Medusa's routes work out themselves, so no module has them: the type, "" = a value. */
const COMPUTED: Record<string, Record<string, string>> = {
  ProductVariant: { prices: "Price", inventory_quantity: "InventoryLevel" },
  ShippingOption: { prices: "Price", provider: "FulfillmentProvider" },
  Price: { price_rules: "PriceRule" },
  PriceRule: { id: "", attribute: "", value: "", operator: "" },
  PriceList: { price_list_rules: "PriceListRule", rules: "" },
  PriceListRule: { id: "", attribute: "", value: "" },
  ProductOptionValue: { rank: "" },
  ProductCollection: { external_id: "" },
  ProductType: { external_id: "" },
  ProductTag: { external_id: "" },
  ProductCategory: { external_id: "" },
  Store: { default_sales_channel: "SalesChannel" },
  Return: { exchange_id: "", claim_id: "" },
  OrderItem: { order_id: "" },
  Order: Object.fromEntries(
    (
      "payment_status fulfillment_status credit_line_total credit_line_subtotal " +
      "credit_line_tax_total item_discount_total discount_subtotal shipping_discount_total " +
      "refundable_total"
    )
      .split(" ")
      .map((name) => [name, ""]),
  ),
};

/**
 * What a route answers with; the first match counts. A route that is not here has no choice of
 * fields for anyone but the Owner. Where writes answer with the parent record, both are named.
 */
const ROOTS: [RegExp, string[]][] = [
  [/^products\/[^/]+\/variants/, ["ProductVariant", "Product"]],
  [/^products\/[^/]+\/options/, ["ProductOption", "Product"]],
  [/^products/, ["Product"]],
  [/^product-variants/, ["ProductVariant"]],
  [/^product-categories/, ["ProductCategory"]],
  [/^product-options\/[^/]+\/values/, ["ProductOptionValue"]],
  [/^product-options/, ["ProductOption"]],
  [/^product-tags/, ["ProductTag"]],
  [/^product-types/, ["ProductType"]],
  [/^collections/, ["ProductCollection"]],
  [/^price-lists\/[^/]+\/prices/, ["Price"]],
  [/^price-lists/, ["PriceList"]],
  [/^price-preferences/, ["PricePreference"]],
  [/^inventory-items\/[^/]+\/location-levels/, ["InventoryLevel", "InventoryItem"]],
  [/^inventory-items/, ["InventoryItem"]],
  [/^reservations/, ["ReservationItem"]],
  [/^stock-locations/, ["StockLocation"]],
  [/^fulfillment-sets\/[^/]+\/service-zones/, ["ServiceZone", "FulfillmentSet"]],
  [/^fulfillment-sets/, ["FulfillmentSet"]],
  [/^fulfillment-providers/, ["FulfillmentProvider"]],
  [/^shipping-options/, ["ShippingOption"]],
  [/^shipping-option-types/, ["ShippingOptionType"]],
  [/^shipping-profiles/, ["ShippingProfile"]],
  [/^orders\/[^/]+\/line-items/, ["OrderItem"]],
  [/^orders\/[^/]+\/changes/, ["OrderChange"]],
  [/^orders\/[^/]+\/shipping-options/, ["ShippingOption"]],
  [/^(orders|draft-orders|order-edits)/, ["Order"]],
  [/^order-changes/, ["OrderChange"]],
  [/^fulfillments/, ["Fulfillment"]],
  [/^payments\/payment-providers/, ["PaymentProvider"]],
  [/^payments/, ["Payment"]],
  [/^payment-collections/, ["PaymentCollection"]],
  [/^returns/, ["Return"]],
  [/^claims/, ["OrderClaim"]],
  [/^exchanges/, ["OrderExchange"]],
  [/^return-reasons/, ["ReturnReason"]],
  [/^refund-reasons/, ["RefundReason"]],
  [/^customers\/[^/]+\/addresses/, ["CustomerAddress", "Customer"]],
  [/^customers/, ["Customer"]],
  [/^customer-groups/, ["CustomerGroup"]],
  [/^regions/, ["Region"]],
  [/^sales-channels/, ["SalesChannel"]],
  [/^stores/, ["Store"]],
  [/^currencies/, ["Currency"]],
  [/^locales/, ["Locale"]],
  [/^tax-regions/, ["TaxRegion"]],
  [/^tax-rates/, ["TaxRate"]],
  [/^tax-providers/, ["TaxProvider"]],
  [/^users/, ["User"]],
  [/^invites/, ["Invite"]],
];

const rootsOf = (path: string): string[] => {
  const rest = path.toLowerCase().replace(/^\/admin\//, "");
  return ROOTS.find(([pattern]) => pattern.exec(rest))?.[1] ?? [];
};

type NamedType = { name: string; getFields?: () => Record<string, { type: WrappedType }> };
type WrappedType = NamedType & { ofType?: WrappedType };

let types: Record<string, NamedType> | undefined;

/** The types of the loaded modules and links, as Medusa itself merges them at start. */
function loadedTypes(): Record<string, NamedType> {
  if (types) return types;
  const loaded = MedusaModule.getAllJoinerConfigs()
    .map((config) => config?.schema ?? "")
    .join("\n");
  const { schema } = GraphQLUtils.cleanGraphQLSchema(
    `scalar DateTime\nscalar JSON\ndirective @enumValue(value: String) on ENUM_VALUE\n${loaded}`,
  );
  const map = GraphQLUtils.makeExecutableSchema({
    typeDefs: GraphQLUtils.mergeTypeDefs(schema),
  }).getTypeMap() as unknown as Record<string, NamedType>;
  if (map.Product) types = map; // kept once the modules are loaded
  return map;
}

type Verdict = "yes" | "no" | "unknown";

/** The type of a field, "" for a plain value, undefined when the type has no such field. */
function typeOf(type: string, field: string): string | undefined {
  const computed = COMPUTED[type];
  if (computed && Object.hasOwn(computed, field)) return computed[field];
  const fields = loadedTypes()[type]?.getFields?.();
  if (!fields || !Object.hasOwn(fields, field)) return undefined;
  let next = fields[field]!.type;
  while (next.ofType) next = next.ofType;
  return next.getFields || next.name === "JSON" ? next.name : "";
}

/** For GET /ready: the types are there and linked. Without them only the Owner gets lists. */
export function answerTypesReady(): boolean {
  return (
    typeOf("Product", "variants") === "ProductVariant" && typeOf("Region", "orders") === "Order"
  );
}

function walk(root: string, names: string[], may: (keys: Keys) => boolean): Verdict {
  let type = root;
  for (const name of names) {
    if (type === "JSON") return "yes"; // part of a value that is shown as a whole
    const next = typeOf(type, name);
    if (next === undefined) return "unknown";
    if (next && next !== "JSON") {
      const keys = TYPE_KEYS[next];
      if (!keys || !may(keys)) return "no";
    }
    type = next;
  }
  return "yes";
}

/** Whether a path from what the route answers with stays inside what the role may view. */
export function judgePath(path: string, names: string[], can: (key: string) => boolean): Verdict {
  const may = (keys: Keys) => !keys.length || keys.some(can);
  const verdicts = rootsOf(path).map((root) => walk(root, names, may));
  if (verdicts.includes("no")) return "no";
  return verdicts.includes("yes") ? "yes" : "unknown";
}

const FIELD = /^([+-]?)(\*?)([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*)(\.\*)?$/i;

/** Part of the defaults of products. */
const DEFAULT_PRICES = ["variants.prices", "prices"];

/**
 * The `fields` of a request without what the role may not view; undefined: the route's own
 * defaults. Screens ask for more than some roles may view, so a field is left out, not refused.
 */
export function visibleFields(
  path: string,
  fields: unknown,
  can: (key: string) => boolean,
): string | undefined {
  if (!rootsOf(path).length) return undefined;
  const wanted = (Array.isArray(fields) ? fields : [fields ?? ""])
    .flatMap((value) => (typeof value === "string" ? value.split(",") : [""]))
    .map((field) => field.replace(/^[+\s]+(?=\S)/, "+").trim())
    .filter(Boolean);
  // A field without a mark replaces the defaults; that must stay so when it is left out.
  const replaces = wanted.some((field) => !/^[+\-*]|\.\*$/.test(field));
  const kept = wanted.filter((field) => {
    const [, mark, , names] = FIELD.exec(field) ?? [];
    if (!names) return false;
    return (mark === "-" && !replaces) || judgePath(path, names.split("."), can) === "yes";
  });
  if (replaces && !kept.some((field) => !/^[+\-*]|\.\*$/.test(field))) kept.push("id");
  if (!replaces) {
    for (const name of DEFAULT_PRICES) {
      if (judgePath(path, name.split("."), can) === "no") kept.push(`-${name}`);
    }
  }
  return kept.length ? kept.join(",") : undefined;
}

/** The operators Medusa's list filters know, and list positions: not names. */
const NOT_NAMES = /^(\$(and|or|eq|ne|in|nin|gt|gte|lt|lte|like|ilike|re|contains)|\d+)$/;

/** Paths of the names in a filter. */
function* filterPaths(value: unknown, names: string[]): Generator<string[]> {
  const entries = value && typeof value === "object" ? Object.entries(value) : [];
  if (entries.length) {
    for (const [key, inner] of entries) {
      const more = NOT_NAMES.test(key) ? [] : key.split(".");
      yield* filterPaths(inner, [...names, ...more]);
    }
  } else {
    yield names;
  }
}

const NOT_FILTERS = new Set(["fields", "order", "limit", "offset", "q", "with_deleted", "locale"]);

/**
 * Whether the list may be filtered and sorted this way: by a plain name of its own, or by a path
 * inside what the role may view; never by a cost field (COST_FIELDS) or by `metadata` without
 * `cost.view`.
 */
export function maySelectBy(
  path: string,
  query: Record<string, unknown>,
  can: (key: string) => boolean,
): boolean {
  const fine = (names: string[]) => {
    if (names.some((name) => name.startsWith("$"))) return false; // an operator nobody knows
    // Sorting and filtering follow the same field rules as the answer: not by a cost field, nor
    // by a whole metadata object (sorted as a whole, it orders by what it holds).
    if (!can("cost.view") && names.some((name) => name === "metadata" || COST_FIELDS.has(name))) {
      return false;
    }
    const verdict = judgePath(path, names, can);
    return verdict === "yes" || (verdict === "unknown" && names.length < 2);
  };
  const { order } = query;
  if (order !== undefined) {
    if (typeof order !== "string") return false;
    const name = order.replace(/^[-+\s]+/, "").trim();
    if (!fine(name.split("."))) return false;
  }
  return Object.entries(query)
    .filter(([key]) => !NOT_FILTERS.has(key))
    .every(([key, value]) => [...filterPaths({ [key]: value }, [])].every(fine));
}
