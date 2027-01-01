import { createHash } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { listDealPrices, SOLD_OUT_KEY, soldOutPrices, type StoredPrice } from "./flash-deal";
import {
  PRICE_LIST_CHANGED_MESSAGE,
  PROMOTION_BUSY_MESSAGE,
  PROMOTION_CHANGED_MESSAGE,
} from "./price-margin-text";
import { can, requestPath, staffAccess } from "./rbac/guard";
import { matches } from "./rbac/route-table";
import { untilAnswered } from "./stock-lock-middleware";
import { withVariantPriceLock } from "./variant-price-lock";

// Two people who save the same coupon or price list at the same moment (issue 2429). Reading one
// (`GET /admin/promotions/:id`, `GET /admin/price-lists/:id`) also answers its `version`. A write
// that sends it back as `expected_version` is refused with 409, nothing written, when somebody
// changed the record since. One save in the admin is several requests: each answer has the version
// after it, for the next one. Without `expected_version` a write works as before.
//
// The version is a hash of what staff edit, not `updated_at`: a use of the coupon and the sold-out
// check of a flash deal move that too. It is compared under the lock every write of the record takes.

/** The writes that take `expected_version`. Medusa checks some of these bodies strictly. */
const VERSIONED = [
  "/admin/promotions/:id",
  "/admin/promotions/:id/activate",
  "/admin/promotions/:id/rules/batch",
  "/admin/promotions/:id/target-rules/batch",
  "/admin/promotions/:id/buy-rules/batch",
  // The dates of a coupon: the version is that of the campaign's only promotion.
  "/admin/campaigns/:id",
  "/admin/price-lists/:id",
  "/admin/price-lists/:id/prices/batch",
  "/admin/price-lists/:id/products",
  "/admin/price-lists/:id/campaign",
  "/admin/price-lists/:id/flash-deal",
  // A category's own fields and its page text (issue 391, lib/category-write.ts).
  "/admin/product-categories/:id",
  "/admin/categories/:id/content",
];

type Locals = { expectedVersion?: string };
export const expectedOf = (res: MedusaResponse) => (res.locals as Locals).expectedVersion;

/** Takes `expected_version` out of the body, before the audit and Medusa look at it. */
export function takeExpectedVersion(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as Record<string, unknown> | null | undefined;
  if (!body || typeof body !== "object" || !("expected_version" in body)) return next();
  const path = requestPath(req);
  if (req.method !== "POST" || !path || !VERSIONED.some((p) => matches(p, path))) return next();
  const version = body.expected_version;
  if (typeof version !== "string" || !version || version.length > 100) {
    return next(
      new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "expected_version must be a version as read.",
      ),
    );
  }
  delete body.expected_version;
  (res.locals as Locals).expectedVersion = version;
  next();
}

/** One text for equal values: keys sorted, dates and numbers written one way. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}
export const hash = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex").slice(0, 32);
const unordered = (values: unknown[]) => values.map(canonical).sort();
const date = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);
const number = (v: unknown) => (v === null || v === undefined ? null : Number(v));

type Rule = {
  attribute?: string;
  operator?: string;
  values?: ({ value?: string } | null)[] | null;
} | null;
const rulesOf = (rules: Rule[] | null | undefined) =>
  unordered(
    (rules ?? []).map((r) => [
      r?.attribute,
      r?.operator,
      (r?.values ?? []).map((v) => v?.value).sort(),
    ]),
  );

type Promotion = {
  campaign?: {
    id: string;
    name?: string;
    description?: string | null;
    campaign_identifier?: string;
    starts_at?: Date | string | null;
    ends_at?: Date | string | null;
    budget?: { type?: string; limit?: unknown; attribute?: string | null } | null;
  } | null;
  application_method?: Record<string, unknown> & { target_rules?: Rule[]; buy_rules?: Rule[] };
  rules?: Rule[];
  limit?: unknown;
} & Record<string, unknown>;

/** Without what the shop counts itself: how often it was used. Null: no such promotion. */
export async function promotionVersion(
  container: MedusaContainer,
  id: string,
): Promise<string | null> {
  const rules = (path: string) =>
    ["attribute", "operator", "values.value"].map((f) => `${path}.${f}`);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: [
      "id",
      "code",
      "type",
      "status",
      "is_automatic",
      "is_tax_inclusive",
      "limit",
      "metadata",
      "campaign.id",
      "campaign.name",
      "campaign.description",
      "campaign.campaign_identifier",
      "campaign.starts_at",
      "campaign.ends_at",
      "campaign.budget.type",
      "campaign.budget.limit",
      "campaign.budget.attribute",
      "application_method.*",
      ...rules("application_method.target_rules"),
      ...rules("application_method.buy_rules"),
      ...rules("rules"),
    ] as never,
    filters: { id },
  });
  const p = data[0] as unknown as Promotion | undefined;
  if (!p) return null;
  const { campaign, application_method: m } = p;
  return hash({
    own: [p.code, p.type, p.status, p.is_automatic, p.is_tax_inclusive, number(p.limit)],
    metadata: p.metadata ?? {},
    campaign: campaign
      ? [
          campaign.id,
          campaign.name,
          campaign.description ?? null,
          campaign.campaign_identifier,
          date(campaign.starts_at),
          date(campaign.ends_at),
          campaign.budget
            ? [
                campaign.budget.type,
                number(campaign.budget.limit),
                campaign.budget.attribute ?? null,
              ]
            : null,
        ]
      : null,
    discount: m
      ? [
          m.type,
          number(m.value),
          m.currency_code ?? null,
          m.target_type,
          m.allocation ?? null,
          number(m.max_quantity),
          number(m.buy_rules_min_quantity),
          number(m.apply_to_quantity),
          rulesOf(m.target_rules),
          rulesOf(m.buy_rules),
        ]
      : null,
    rules: rulesOf(p.rules),
  });
}

/** Keys of a list's metadata that staff do not edit: they never count as a change. */
const NOT_EDITED = [SOLD_OUT_KEY, "create_key"];

type PriceList = Record<string, unknown> & {
  starts_at?: Date | string | null;
  ends_at?: Date | string | null;
  metadata?: Record<string, unknown> | null;
  price_list_rules?: ({ attribute: string; value: unknown } | null)[] | null;
};

/**
 * The list's fields, rules and prices. The prices a sold-out flash product gets back later count
 * like those in the list, so taking them out and putting them back is no change. "fields.prices":
 * after a lost answer the campaign page tells from the second part whether the prices changed
 * (apps/admin/src/lib/versioned-write.ts). Null: no such list.
 */
export async function priceListVersion(
  container: MedusaContainer,
  id: string,
): Promise<string | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "price_list",
    fields: [
      "id",
      "title",
      "description",
      "type",
      "status",
      "starts_at",
      "ends_at",
      "metadata",
      "price_list_rules.attribute",
      "price_list_rules.value",
    ],
    filters: { id },
  });
  const list = data[0] as unknown as PriceList | undefined;
  if (!list) return null;
  const own = await listDealPrices(container, id);
  const inList = new Set(own.map((p) => p.product_id));
  const kept = Object.entries(soldOutPrices(list.metadata))
    .filter(([product]) => !inList.has(product))
    .flatMap(([, prices]) => prices);
  const line = (p: StoredPrice & { tiered?: boolean }) => [
    p.variant_id,
    Number(p.amount),
    p.currency_code,
    number(p.min_quantity),
    number(p.max_quantity),
    p.rules ?? {},
    p.tiered === true,
  ];
  const fields = hash({
    own: [
      list.title,
      list.description,
      list.type,
      list.status,
      date(list.starts_at),
      date(list.ends_at),
    ],
    metadata: Object.fromEntries(
      Object.entries(list.metadata ?? {}).filter(([key]) => !NOT_EDITED.includes(key)),
    ),
    rules: unordered((list.price_list_rules ?? []).map((r) => [r?.attribute, r?.value])),
  });
  return `${fields}.${hash(unordered([...own, ...kept].map(line)))}`;
}

/** Adds `version` to a good answer. `read` runs just before the answer goes out. */
export function answerVersion(res: MedusaResponse, read: () => Promise<string | null>) {
  const json = res.json.bind(res);
  res.json = ((body: object) => {
    if (res.statusCode >= 400) return json(body);
    // The write is done: without the version the next one is refused or reads it again.
    void read()
      .catch(() => null)
      .then((version) => json(version ? { ...body, version } : body));
    return res;
  }) as typeof res.json;
}

export const refuse = (res: MedusaResponse, code: string, message: string) =>
  void res.status(409).json({ type: "conflict", code, message });

/** A list's version tells its campaign settings apart, which only `cost.view` reads. */
const seesVersion = (req: MedusaRequest) => can(staffAccess(req), "cost.view");

/** `GET`: read before the record is, so a change in between is refused later, never missed. */
export const versionOnRead =
  (
    read: (container: MedusaContainer, id: string) => Promise<string | null>,
    allowed: (req: MedusaRequest) => boolean,
  ) =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (!allowed(req)) return next();
    try {
      const version = await read(req.scope, req.params.id!);
      answerVersion(res, async () => version);
    } catch (err) {
      return next(err);
    }
    next();
  };
export const promotionVersionOnRead = versionOnRead(promotionVersion, () => true);
export const priceListVersionOnRead = versionOnRead(priceListVersion, seesVersion);

/**
 * Inside the price list's lock, before its write: answers 409 and returns true when the list is not
 * the one the caller read. Call it only where the lock is held.
 */
export async function priceListChanged(req: MedusaRequest, res: MedusaResponse): Promise<boolean> {
  const expected = expectedOf(res);
  if (expected === undefined) return false;
  // A version is only compared for a role that gets one: any other is never the current one.
  if (seesVersion(req)) {
    const now = await priceListVersion(req.scope, req.params.id!);
    // No such list: the route answers that.
    if (now === null || now === expected) return false;
  }
  refuse(res, "price_list_changed", PRICE_LIST_CHANGED_MESSAGE);
  return true;
}

/** For a write that answers inside the lock: the version after it goes with the answer. */
export function answerPriceListVersion(req: MedusaRequest, res: MedusaResponse) {
  if (expectedOf(res) === undefined || !seesVersion(req)) return;
  answerVersion(res, () => priceListVersion(req.scope, req.params.id!));
}

/** The same for a write that answers after the lock: call it in the lock, after the write. */
export async function keepPriceListVersion(req: MedusaRequest, res: MedusaResponse) {
  if (expectedOf(res) === undefined || !seesVersion(req)) return;
  const version = await priceListVersion(req.scope, req.params.id!).catch(() => null);
  answerVersion(res, async () => version);
}

/** Runs the route under the lock of `ids`; `promotion`: whose version the caller sent. */
async function lockedPromotions(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  ids: string[],
  promotion: () => Promise<string | null>,
) {
  let entered = false;
  try {
    await withVariantPriceLock(
      req.scope,
      ids,
      async () => {
        const expected = expectedOf(res);
        if (expected !== undefined) {
          const id = await promotion();
          const now = id && (await promotionVersion(req.scope, id));
          // No such promotion: the route answers that.
          if (!id || (now && now !== expected)) {
            return refuse(res, "promotion_changed", PROMOTION_CHANGED_MESSAGE);
          }
          answerVersion(res, () => promotionVersion(req.scope, id));
        }
        entered = true;
        return untilAnswered(res, next);
      },
      PROMOTION_BUSY_MESSAGE,
    );
  } catch (err) {
    if (!entered) next(err);
  }
}

/** One write of a promotion at a time. Goes before the other checks of the route. */
export const promotionWrite = (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) =>
  lockedPromotions(req, res, next, [req.params.id!], async () => req.params.id!);

const promotionsOf = async (req: MedusaRequest) => {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: ["id"],
    filters: { campaign_id: req.params.id! } as never,
  });
  return (data as { id: string }[]).map((p) => p.id);
};

/**
 * `POST /admin/campaigns/:id`: the dates of its promotions. The version sent is that of its only
 * promotion; when another one shares the dates by now, that is a change as well.
 */
export async function campaignWrite(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const ids = await promotionsOf(req);
  await lockedPromotions(req, res, next, [req.params.id!, ...ids], async () => {
    const now = await promotionsOf(req);
    return now.length === 1 && ids.includes(now[0]!) ? now[0]! : null;
  });
}

/** `POST /admin/campaigns/:id/promotions`: a promotion gets or loses the campaign's dates. */
export async function campaignPromotionsWrite(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as { add?: unknown; remove?: unknown };
  const ids = [body.add, body.remove].flat().filter((id) => typeof id === "string");
  await lockedPromotions(req, res, next, [req.params.id!, ...ids], async () => null);
}
