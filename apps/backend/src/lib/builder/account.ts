import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { BUILDER_ACCOUNT_MODULE } from "../../modules/builder-account";
import type BuilderAccountModuleService from "../../modules/builder-account/service";
import type { AuditActor } from "../audit/record";
import { recordAudit, recordAuditInTransaction } from "../audit/record";
import {
  acceptAllowed,
  lineChanges,
  MAX_QUOTATIONS_PER_DAY,
  quotationExpiry,
  quotationStatus,
  storedLines,
  type StoredLine,
} from "../quotation";
import { packageOf, quotationLine } from "./cart-line";
import { addPackage, PackageNotReady, removePackage, type AddPackageBody } from "./cart-package";
import { addToCartWorkflow, deleteLineItemsWorkflow } from "@medusajs/medusa/core-flows";
import { liveLines } from "../quotation-staff";
import {
  builderEnabled,
  engineInput,
  logUncosted,
  quotedContext,
  securityBuilderEnabled,
} from "./index";
import {
  builderOf,
  evaluateKind,
  hasDoorQuestion,
  isKnownBuilder,
  isSecurity,
  keptRequest,
  knownBuilder,
  reopenRequest,
  sameRequested,
  storedRequested,
  type BuilderKind,
  type PackageRequest,
  type PackageResult,
  type RequestedLine,
} from "./kinds";
import { quotePdf } from "./quote-pdf";
import {
  ContactNeeded,
  RequestContactBody,
  SecurityEvaluateBody,
  SecurityNotReady,
  type RequestContact,
} from "./security";
import { EvaluateBody } from "./validators";
import { dropPrivateFile } from "../private-files";

/**
 * A customer's saved builder packages and their quotations (issues 607, 225; owner, 21 Dec 2026).
 * Every function takes the session's customer id and reads or changes only that customer's rows:
 * another customer's id is "not found" (404), never 403, so ids cannot be probed.
 */

type SavedPackageRow = {
  id: string;
  customer_id: string;
  name: string;
  builder: string;
  request: Record<string, unknown>;
  total_at_save: number;
  lines_at_save: unknown;
  status_at_save: string;
  created_at: Date | string;
  updated_at: Date | string;
};
type QuotationRow = {
  id: string;
  number: string;
  customer_id: string;
  title: string;
  source: string;
  saved_package_id: string | null;
  /** Read it with `builderOf()`: null on a quotation the release before issue 609 saved. */
  builder: string | null;
  request: Record<string, unknown> | null;
  requested: unknown;
  lines: unknown;
  installation: Record<string, unknown> | null;
  subtotal: number;
  total: number;
  currency_code: string;
  locale: "en" | "bn";
  status: string;
  quoted_at: Date | string;
  expires_at: Date | string;
  accepted_at: Date | string | null;
  pdf_file_id: string | null;
  share_code: string | null;
  created_at: Date | string;
};

const name = z.string().trim().min(1).max(80);

/**
 * POST /store/customers/me/packages. `builder` says which rules the request is for; without it,
 * CCTV (issue 609). `seen_prices` from the builder is accepted and not kept.
 */
export const SavePackageBody = z.discriminatedUnion("builder", [
  z.strictObject({ builder: z.literal("cctv").optional(), name, request: EvaluateBody }),
  z.strictObject({ builder: z.literal("security"), name, request: SecurityEvaluateBody }),
]);
/** POST /store/customers/me/packages/:id: rename, or save the edited package over it. */
export const UpdatePackageBody = z.discriminatedUnion("builder", [
  z.strictObject({
    builder: z.literal("cctv").optional(),
    name: name.optional(),
    request: EvaluateBody.optional(),
  }),
  z.strictObject({
    builder: z.literal("security"),
    name: name.optional(),
    request: SecurityEvaluateBody.optional(),
  }),
]);
/**
 * POST /store/customers/me/packages/:id/quote: the PDF's language, and for a package with doors
 * today's answer to the fire and escape door question (asked every time, issue 609).
 */
export const QuotePackageBody = z.strictObject({
  locale: z.enum(["en", "bn"]),
  escape_door: z.boolean().optional(),
});
/**
 * POST /store/customers/me/quotations/:id/accept. `accept_total` confirms today's total;
 * `contact`: who to call about a lock that is asked for and not in stock.
 */
export const AcceptQuotationBody = z.strictObject({
  contact: RequestContactBody.optional(),
  cart_id: z.string().trim().min(1).max(100),
  accept_total: z.number().int().min(0).optional(),
});

const pgOf = (scope: MedusaContainer) => scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);

export const accountService = (scope: MedusaContainer) =>
  scope.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);

export const sessionCustomer = (req: AuthenticatedMedusaRequest) => req.auth_context.actor_id;

/**
 * The audit actor for a customer's own quotation (security review M1): no staff user, and no IP
 * or user agent, so the audit log holds no shopper network data (privacy data map).
 */
export const customerActor = (): AuditActor => ({
  user_id: null,
  role: "customer",
  ip: null,
  user_agent: null,
});

const notFound = (what: string) =>
  new MedusaError(MedusaError.Types.NOT_FOUND, `${what} not found`);

/** The customer's own package, or 404. */
export async function ownPackage(scope: MedusaContainer, customerId: string, id: string) {
  const [row] = await accountService(scope).listSavedPackages(
    { id, customer_id: customerId },
    { take: 1 },
  );
  if (!row) throw notFound("Package");
  return row as unknown as SavedPackageRow;
}

/** The customer's own quotation, or 404. */
export async function ownQuotation(scope: MedusaContainer, customerId: string, id: string) {
  const [row] = await accountService(scope).listQuotations(
    { id, customer_id: customerId },
    { take: 1 },
  );
  if (!row) throw notFound("Quotation");
  return row as unknown as QuotationRow;
}

/** The builder is switched off: its packages cannot be saved, opened or quoted (404). */
export function assertBuilderOn(on: Record<BuilderKind, boolean>, kind: BuilderKind) {
  if (!on[kind]) throw notFound("Package");
}

/** Prices a request with today's catalogue (never the browser's prices). `quoted`: to accept one. */
export async function price(
  scope: MedusaContainer,
  kind: BuilderKind,
  request: PackageRequest,
  quoted = false,
): Promise<PackageResult> {
  const { catalogue, ctx } = await engineInput(scope);
  const result = evaluateKind(kind, request, catalogue, quoted ? quotedContext(ctx) : ctx);
  if (isSecurity(result)) {
    logUncosted(scope.resolve(ContainerRegistrationKeys.LOGGER), result, catalogue);
  }
  return result;
}

const notReady = (result: PackageResult) =>
  isSecurity(result) ? new SecurityNotReady(result) : new PackageNotReady(result);

/**
 * What a saved package keeps: the answers and the parts the engine chose (so it reopens as the
 * same package), and what it cost when saved.
 */
export function savedFields(request: PackageRequest, result: PackageResult) {
  return {
    request: keptRequest(request, result) as Record<string, unknown>,
    total_at_save: result.totals.total,
    // A JSON array; the model types json columns as objects.
    lines_at_save: storedLines(result.lines) as unknown as Record<string, unknown>,
    status_at_save: result.status,
  };
}

/** A quotation as the customer sees it: no file id, cart id or staff details. */
export function quotationView(q: QuotationRow, now = new Date()) {
  return {
    id: q.id,
    number: q.number,
    title: q.title,
    source: q.source,
    status: quotationStatus(q, now),
    saved_package_id: q.saved_package_id,
    builder: builderOf(q),
    lines: q.lines as StoredLine[],
    requested: q.requested as RequestedLine[] | null,
    installation: q.installation,
    subtotal: q.subtotal,
    total: q.total,
    currency_code: q.currency_code,
    locale: q.locale,
    quoted_at: q.quoted_at,
    expires_at: q.expires_at,
    accepted_at: q.accepted_at,
    has_pdf: !!q.pdf_file_id,
  };
}

/**
 * Saved packages with today's price and compatibility (one catalogue read for all), the change
 * since saved (`delta`: negative = cheaper now, F-30 "↓ ৳200 since saved") and the latest
 * quotation that is still quoted or accepted (draft or quoted). `current` is null when a package
 * cannot be priced now (its builder is off or unknown, or its rules fail on it): one such row never
 * takes the others down (issue 609).
 */
export async function packageViews(
  scope: MedusaContainer,
  rows: SavedPackageRow[],
  on: Record<BuilderKind, boolean>,
) {
  if (!rows.length) return [];
  const { catalogue, ctx } = await engineInput(scope);
  const quotes = (await accountService(scope).listQuotations(
    { saved_package_id: rows.map((r) => r.id), customer_id: rows[0]!.customer_id },
    { order: { quoted_at: "DESC" } },
  )) as unknown as QuotationRow[];
  const now = new Date();
  const priceNow = (p: SavedPackageRow): PackageResult | null => {
    if (!isKnownBuilder(p.builder) || !on[p.builder]) return null;
    try {
      return evaluateKind(p.builder, p.request as PackageRequest, catalogue, ctx);
    } catch (err) {
      scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`saved package ${p.id}: could not be priced: ${(err as Error).message}`);
      return null;
    }
  };
  return rows.map((p) => {
    const r = priceNow(p);
    const quote = quotes
      .filter((q) => q.saved_package_id === p.id)
      .map((q) => quotationView(q, now))
      .find((q) => q.status === "quoted" || q.status === "accepted");
    return {
      id: p.id,
      name: p.name,
      builder: p.builder,
      ...reopenRequest(p.builder, p.request),
      created_at: p.created_at,
      updated_at: p.updated_at,
      saved: {
        total: p.total_at_save,
        status: p.status_at_save,
        lines: p.lines_at_save as StoredLine[],
      },
      current: r && {
        total: r.totals.total,
        status: r.status,
        delta: r.totals.total - p.total_at_save,
        lines: storedLines(r.lines),
        requested: storedRequested(r),
        checks: (r.checks as { level: string }[]).filter((c) => c.level !== "ok"),
      },
      state: quote ? ("quoted" as const) : ("draft" as const),
      quotation: quote
        ? { id: quote.id, number: quote.number, status: quote.status, expires_at: quote.expires_at }
        : null,
    };
  });
}

export class RenderBusy extends Error {}
/** More than `MAX_QUOTATIONS_PER_DAY` new quotations in 24 hours (review M2): 429. */
export class QuotationLimit extends Error {}

/** The saved package was deleted while its quotation was being made. */
export class PackageDeleted extends Error {}
/** The saved package was edited while its quotation was being made. */
export class PackageChanged extends Error {}

type Trx = Parameters<Parameters<ReturnType<typeof pgOf>["transaction"]>[0]>[0];
type LockedPackage = Pick<SavedPackageRow, "builder" | "request">;

/** The saved package, its row held until the transaction ends; undefined when it was deleted. */
const lockPackage = async (trx: Trx, id: string | null): Promise<LockedPackage | undefined> =>
  trx("saved_package")
    .where({ id })
    .whereNull("deleted_at")
    .forUpdate()
    .first("builder", "request");

/**
 * Why a quotation with doors cannot be accepted: its package must still be there and say "no" to
 * the fire and escape door question. A package that was deleted or has no doors any more cannot
 * say so (lead, 25 Dec 2026). null for every other quotation.
 */
function doorsRefused(
  q: QuotationRow,
  pkg: LockedPackage | undefined,
): "package_deleted" | "escape_door" | "package_changed" | null {
  if (!q.request || !hasDoorQuestion(builderOf(q)!, q.request)) return null;
  if (!pkg) return "package_deleted";
  const { escape_door } = pkg.request.answers as { escape_door?: unknown };
  if (escape_door === true) return "escape_door";
  return escape_door === false && hasDoorQuestion(pkg.builder, pkg.request)
    ? null
    : "package_changed";
}

/**
 * Keeps the newest answer to the fire and escape door question on the saved package. "Yes": its
 * open quotations, priced without such a door, can no longer be accepted (lead, 25 Dec 2026); one
 * transaction with their audit entries. The update holds the package's row until the end of it;
 * `storeQuotation` waits for that row, so nothing is stored after a "yes" and one stored just
 * before it is cancelled here. 404 when the package is gone.
 */
export async function recordDoorAnswer(
  scope: MedusaContainer,
  pkg: { id: string; customer_id: string },
  escape_door: boolean,
  actor: AuditActor,
) {
  await pgOf(scope).transaction(async (trx) => {
    const { rowCount } = await trx.raw(
      `update saved_package
          set request = jsonb_set(request, '{answers,escape_door}', to_jsonb(?::boolean))
        where id = ? and customer_id = ? and deleted_at is null`,
      [escape_door, pkg.id, pkg.customer_id],
    );
    if (!rowCount) throw notFound("Package");
    if (!escape_door) return;
    const now = new Date();
    const rows = (await trx("quotation")
      .where({ saved_package_id: pkg.id, customer_id: pkg.customer_id, status: "quoted" })
      .whereNull("deleted_at")
      .where("expires_at", ">", now)
      .update({ status: "cancelled", updated_at: now })
      .returning(["id", "number"])) as { id: string; number: string }[];
    for (const q of rows) {
      await recordAuditInTransaction(trx, {
        actor,
        action: "quotation.cancel",
        entity_type: "quotation",
        entity_id: q.id,
        before: { status: "quoted", number: q.number },
        after: { status: "cancelled", reason: "escape_door" },
      });
    }
  });
}

type Offer = Pick<QuotationRow, "request" | "total" | "requested" | "lines">;

/** The same answers and parts; the order of the keys differs once they were stored. */
const sameRequest = (a: unknown, b: unknown) =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

/**
 * The same package at the same prices: asking again gives this quotation (review M2). The answers
 * count too: "I install it myself" or another place can cost the same.
 */
const sameOffer = (a: Offer, b: Offer) =>
  a.total === b.total &&
  sameRequest(a.request, b.request) &&
  sameRequested(a.requested as RequestedLine[] | null, b.requested as RequestedLine[] | null) &&
  lineChanges(a.lines as StoredLine[], b.lines as StoredLine[]).length === 0;

/**
 * Whether the link on the quotation's PDF still opens: not when staff withdrew it, also not after
 * they made a new one, which is not on that PDF (issue 1786).
 */
async function linkOnPdfWorks(
  db: ReturnType<typeof pgOf> | Trx,
  q: Pick<QuotationRow, "share_code" | "created_at">,
) {
  if (!q.share_code) return false;
  const link = (await db("shared_package")
    .where({ code: q.share_code })
    .whereNull("deleted_at")
    .first("created_at")) as { created_at: Date } | undefined;
  return !!link && link.created_at <= new Date(q.created_at);
}

/**
 * Stores the quotation and its audit entry in one transaction that holds the package's row, after a
 * last look at it: nothing is stored when the package was deleted or edited, or a "yes" to the door
 * question came, while the PDF was being made, and two requests at once store one. Answers the id,
 * or why there is none.
 */
async function storeQuotation(
  scope: MedusaContainer,
  data: Offer & {
    number: string;
    customer_id: string;
    saved_package_id: string;
    locale: string;
    expires_at: Date;
    installation: unknown;
  } & Record<string, unknown>,
  actor: AuditActor,
): Promise<
  { id: string; reused: boolean } | "escape_door" | "package_deleted" | "package_changed"
> {
  return pgOf(scope).transaction(async (trx) => {
    const { saved_package_id, customer_id, locale } = data;
    const pkg = await lockPackage(trx, saved_package_id);
    if (!pkg) return "package_deleted";
    if (hasDoorQuestion(pkg.builder, data.request)) {
      const { escape_door } = pkg.request.answers as { escape_door?: unknown };
      if (escape_door === true) return "escape_door";
    }
    // Only what the package holds now: the request that was priced, with the same answers.
    if (!sameRequest(pkg.request, data.request)) return "package_changed";
    const latest = (await trx("quotation")
      .where({ saved_package_id, customer_id, locale, status: "quoted" })
      .whereNull("deleted_at")
      .where("expires_at", ">", new Date())
      .orderBy("quoted_at", "desc")
      .first("id", "request", "total", "requested", "lines", "share_code", "created_at")) as
      (Offer & Pick<QuotationRow, "id" | "share_code" | "created_at">) | undefined;
    if (latest && sameOffer(latest, data) && (await linkOnPdfWorks(trx, latest))) {
      return { id: latest.id, reused: true };
    }
    const id = generateEntityId(undefined, "quo");
    const json = (value: unknown) => (value === null ? null : JSON.stringify(value));
    await trx("quotation").insert({
      ...data,
      id,
      // The clock that dated the link on its PDF, never the database's (`linkOnPdfWorks`).
      created_at: new Date(),
      request: json(data.request),
      requested: json(data.requested),
      lines: json(data.lines),
      installation: json(data.installation),
    });
    await recordAuditInTransaction(trx, {
      actor,
      action: "quotation.create",
      entity_type: "quotation",
      entity_id: id,
      after: {
        number: data.number,
        customer_id,
        saved_package_id,
        total: data.total,
        expires_at: data.expires_at,
      },
    });
    return { id, reused: false };
  });
}

/**
 * The request to quote. A package with doors is asked the fire and escape door question again
 * (400 without an answer); the new answer is the one priced and stored, never the saved one.
 */
export function requestToQuote(pkg: SavedPackageRow, escape_door?: boolean): PackageRequest {
  if (!hasDoorQuestion(pkg.builder, pkg.request)) return pkg.request as PackageRequest;
  if (escape_door === undefined) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Answer the question about fire and escape doors (escape_door) first.",
    );
  }
  const answers = { ...(pkg.request.answers as object), escape_door };
  return { ...pkg.request, answers } as PackageRequest;
}

/**
 * Prices the saved package now and stores it as a quotation with its PDF. The PDF goes to the
 * private bucket under a generated name (`builder-quotation-<uuid>.pdf`) before the row is
 * written: no row without its file. A "yes" to the door question gives no quotation and cancels
 * the open ones, also when it comes from another tab while this one is being made. Audited `quotation.create`.
 */
export async function createQuotation(
  scope: MedusaContainer,
  pkg: SavedPackageRow,
  locale: "en" | "bn",
  actor: AuditActor,
  escape_door?: boolean,
): Promise<{ row: QuotationRow; reused: boolean }> {
  const kind = knownBuilder(pkg.builder);
  const request = requestToQuote(pkg, escape_door) as Record<string, unknown> & PackageRequest;
  const asked = hasDoorQuestion(kind, request);
  if (asked) await recordDoorAnswer(scope, pkg, !!escape_door, actor);
  const result = await price(scope, kind, request);
  if (result.status !== "ok") throw notReady(result);
  const requested = storedRequested(result);

  // Asking again for the same package at the same prices gives the same quotation (review M2).
  const svc = accountService(scope);
  const now = new Date();
  const [latest] = (await svc.listQuotations(
    {
      customer_id: pkg.customer_id,
      saved_package_id: pkg.id,
      status: "quoted",
      locale,
      expires_at: { $gt: now },
    },
    { order: { quoted_at: "DESC" }, take: 1 },
  )) as unknown as QuotationRow[];
  const { total } = result.totals;
  const lines = storedLines(result.lines);
  if (
    latest &&
    sameOffer(latest, { request, total, requested, lines }) &&
    (await linkOnPdfWorks(pgOf(scope), latest))
  ) {
    return { row: latest, reused: true };
  }
  const [, made] = await svc.listAndCountQuotations(
    {
      customer_id: pkg.customer_id,
      quoted_at: { $gt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
    },
    { take: 1, withDeleted: true },
  );
  if (made >= MAX_QUOTATIONS_PER_DAY) throw new QuotationLimit();

  const number = await svc.nextQuotationNumber();
  const quoted_at = new Date();
  const expires_at = quotationExpiry(quoted_at);
  const { pdf, share_code } = await quotePdf(
    scope,
    result,
    { request, locale } as Parameters<typeof quotePdf>[2],
    { number, expires_at },
  );
  if (!pdf) throw new RenderBusy();

  const files = scope.resolve(Modules.FILE);
  const [file] = await files.createFiles([
    {
      filename: `builder-quotation-${randomUUID()}.pdf`,
      mimeType: "application/pdf",
      content: pdf.toString("base64"),
      access: "private" as const,
    },
  ]);
  if (!file?.id) throw new Error("quotation PDF was not stored");

  let stored: Awaited<ReturnType<typeof storeQuotation>> | undefined;
  try {
    stored = await storeQuotation(
      scope,
      {
        number,
        customer_id: pkg.customer_id,
        title: pkg.name,
        source: "builder",
        status: "quoted",
        saved_package_id: pkg.id,
        builder: kind,
        request,
        requested,
        lines,
        installation: { mode: result.installation.mode, amount: result.installation.amount },
        subtotal: result.totals.items,
        total,
        locale,
        quoted_at,
        expires_at,
        pdf_file_id: file.id,
        // The shared link printed on the PDF as its QR code: kept while this quotation exists.
        share_code,
      },
      actor,
    );
  } finally {
    // No quotation of its own: no file either.
    if (typeof stored !== "object" || stored.reused) {
      await dropPrivateFile(scope, file.id);
    }
  }
  if (stored === "package_deleted") throw new PackageDeleted();
  if (stored === "package_changed") throw new PackageChanged();
  if (stored === "escape_door") {
    throw notReady(await price(scope, kind, requestToQuote(pkg, true)));
  }
  const row = (await svc.retrieveQuotation(stored.id)) as unknown as QuotationRow;
  return { row, reused: stored.reused };
}

/** A quotation of this package was accepted into a cart that is not ordered yet. */
export async function acceptedInOpenCart(scope: MedusaContainer, pkg: SavedPackageRow) {
  const accepted = await accountService(scope).listQuotations(
    { saved_package_id: pkg.id, customer_id: pkg.customer_id, status: "accepted" },
    { select: ["id", "cart_id"] },
  );
  const id = accepted.map((q) => q.cart_id).filter((c): c is string => !!c);
  if (!id.length) return false;
  const carts = await scope
    .resolve(Modules.CART)
    .listCarts({ id }, { select: ["id", "completed_at"], take: id.length });
  return carts.some((c) => !c.completed_at);
}

type CartLine = {
  id: string;
  variant_id: string | null;
  quantity: unknown;
  unit_price: unknown;
  metadata?: Record<string, unknown> | null;
};

/**
 * The cart's lines that `pick` selects, as stored lines at the cart's own prices (whole taka),
 * with role, title and camera group taken from the matching priced line.
 */
export async function cartLines(
  scope: MedusaContainer,
  cartId: string,
  pick: (l: CartLine) => boolean,
  priced: StoredLine[],
) {
  const rows = (
    (await scope
      .resolve(Modules.CART)
      .listLineItems(
        { cart_id: cartId },
        { select: ["id", "variant_id", "quantity", "unit_price", "metadata"] },
      )) as unknown as CartLine[]
  ).filter(pick);
  const used = new Set<StoredLine>();
  const lines = rows.map((l): StoredLine => {
    const role = (l.metadata?.package as { role?: string } | undefined)?.role;
    const match = priced.find(
      (p) => !used.has(p) && p.variant_id === l.variant_id && (!role || p.role === role),
    );
    if (match) used.add(match);
    const unit = Math.round(Number(l.unit_price));
    const quantity = Number(l.quantity);
    return {
      ...(match ?? { role: role ?? "item", product_id: "", title: "" }),
      variant_id: l.variant_id ?? "",
      quantity,
      unit_price: unit,
      total: unit * quantity,
    };
  });
  return { ids: rows.map((l) => l.id), lines, total: lines.reduce((s, l) => s + l.total, 0) };
}

export type AcceptOutcome =
  | { kind: "accepted"; quotation: QuotationRow; package_id: string | null; cart_id: string }
  | {
      kind: "refused";
      code:
        | "quotation_expired"
        | "quotation_accepted"
        | "quotation_cancelled"
        /** With doors, and its package was deleted or changed: nobody can check the answer. */
        | "quotation_outdated";
    }
  | { kind: "not_ready"; result: PackageResult }
  | { kind: "contact_needed"; error: ContactNeeded }
  | { kind: "unavailable"; variant_ids: string[] }
  | { kind: "out_of_stock" }
  | {
      kind: "price_changed";
      quoted_total: number;
      total: number;
      changes: ReturnType<typeof lineChanges>;
      /** What is asked for and not charged today (a lock that is out of stock). */
      requested: RequestedLine[] | null;
    };

/** What went into the cart: the lines at the price the cart took, and how to take them out. */
type Added = {
  package_id: string | null;
  lines: StoredLine[];
  total: number;
  remove: () => Promise<unknown>;
};

/** Today's lines and total for a quotation, and how to put them in a cart. */
type Repriced =
  | {
      kind: "ok";
      lines: StoredLine[];
      total: number;
      requested: RequestedLine[] | null;
      /** Set when the package asks for a lock and nobody to call about it was given. */
      contactNeeded?: ContactNeeded;
      add: (cartId: string) => Promise<Added>;
    }
  | Extract<
      AcceptOutcome,
      { kind: "not_ready" } | { kind: "unavailable" } | { kind: "out_of_stock" }
    >;

class NotReadyOnAdd extends Error {
  constructor(readonly result: PackageResult) {
    super("package not ready");
  }
}

/**
 * A builder quotation is priced again by the engine and added as one package group; a staff
 * quotation (no builder request, review I1) is its products and quantities at today's prices and
 * stock, added as ordinary lines tagged with this attempt, so they can be read back and removed.
 */
async function reprice(
  scope: MedusaContainer,
  q: QuotationRow,
  contact?: RequestContact,
): Promise<Repriced> {
  if (q.source === "staff" || !q.request) {
    const items = (q.lines as StoredLine[]).map((l) => ({
      variant_id: l.variant_id,
      quantity: l.quantity,
    }));
    const { lines, problems } = await liveLines(scope, items);
    // Only stock: another day or a smaller quantity helps, so the customer is told that.
    if (problems.length && problems.every((p) => p.reason === "out_of_stock")) {
      return { kind: "out_of_stock" };
    }
    if (problems.length) {
      return { kind: "unavailable", variant_ids: problems.map((p) => p.variant_id) };
    }
    return {
      kind: "ok",
      lines,
      total: lines.reduce((s, l) => s + l.total, 0),
      requested: null,
      add: async (cartId) => {
        const attempt = randomUUID();
        await addToCartWorkflow(scope).run({
          input: {
            cart_id: cartId,
            items: items.map((i) => ({ ...i, ...quotationLine(attempt) })),
          },
        });
        // What the cart took (reviews L1, R2): the lines of this attempt, at the cart's prices.
        const inCart = await cartLines(
          scope,
          cartId,
          (l) => l.metadata?.quotation_accept === attempt,
          lines,
        );
        return {
          package_id: null,
          lines: inCart.lines,
          total: inCart.total,
          remove: () =>
            inCart.ids.length
              ? deleteLineItemsWorkflow(scope).run({
                  input: { cart_id: cartId, ids: inCart.ids },
                })
              : Promise.resolve(),
        };
      },
    };
  }
  const kind = knownBuilder(builderOf(q)!);
  const on = await (kind === "security" ? securityBuilderEnabled : builderEnabled)(scope);
  if (!on) throw notFound("Quotation");
  const request = q.request as PackageRequest;
  const result = await price(scope, kind, request, true);
  if (result.status !== "ok") return { kind: "not_ready", result };
  return {
    kind: "ok",
    lines: storedLines(result.lines),
    total: result.totals.total,
    requested: storedRequested(result),
    ...(isSecurity(result) &&
      result.requested.length &&
      !contact && { contactNeeded: new ContactNeeded(result.requested) }),
    add: async (cartId) => {
      try {
        const source = (
          kind === "security" ? { kind, request, contact } : { kind: "evaluate", request }
        ) as AddPackageBody["source"];
        const added = await addPackage(scope, cartId, { source }, q.customer_id, randomUUID());
        // What the cart took (reviews L1, R2): its lines of this package at the cart's prices,
        // plus the installation as quoted today (never a cart line).
        const priced = storedLines(result.lines);
        const inCart = await cartLines(
          scope,
          cartId,
          (l) => packageOf(l)?.id === added.package_id,
          priced,
        );
        return {
          package_id: added.package_id,
          lines: inCart.lines,
          total: result.totals.total - result.totals.items + inCart.total,
          remove: () => removePackage(scope, cartId, added.package_id),
        };
      } catch (err) {
        if (err instanceof PackageNotReady || err instanceof SecurityNotReady) {
          throw new NotReadyOnAdd(err.result);
        }
        throw err;
      }
    },
  };
}

/**
 * Accept & Order (F-33). Not a price hold (owner, 15 and 21 Dec 2026): the quotation is priced
 * again; when a part, quantity or price changed, the customer confirms today's total
 * (`accept_total`) first. The quotation is then claimed (quoted → accepted, in one conditional
 * update, so a double click adds it once) and goes into the customer's own cart at Medusa's live
 * prices (a builder package as one group), which no promotion lowers further (issue 2054); the
 * order is placed through the normal checkout. When
 * the cart took a different total than the one confirmed (review L1), it is taken out again and
 * the customer is asked again; when adding fails, the claim is undone. Builder quotations need
 * their builder on (404); one with doors also needs its package, with "no" to the fire and escape
 * door question, looked at under the lock that a "yes" waits for. A lock that is asked for (out of stock) needs somebody to call: without
 * `contact` nothing changes. Audited `quotation.accept`.
 */
export async function acceptQuotation(
  scope: MedusaContainer,
  customerId: string,
  id: string,
  body: z.infer<typeof AcceptQuotationBody>,
  actor: AuditActor,
): Promise<AcceptOutcome> {
  const q = await ownQuotation(scope, customerId, id);
  const shown = quotationStatus(q);
  if (shown !== "quoted") return { kind: "refused", code: `quotation_${shown}` };

  const [cart] = await scope
    .resolve(Modules.CART)
    .listCarts({ id: body.cart_id }, { select: ["id", "customer_id", "completed_at"], take: 1 });
  if (!cart || cart.customer_id !== customerId || cart.completed_at) throw notFound("Cart");

  const now = await reprice(scope, q, body.contact);
  if (now.kind !== "ok") return now;
  // Said before a price or a contact is asked for; the claim below looks again.
  const refused = { kind: "refused", code: "quotation_outdated" } as const;
  const early = await pgOf(scope).transaction((trx) => lockPackage(trx, q.saved_package_id));
  if (doorsRefused(q, early)) return refused;
  const changes = lineChanges(q.lines as StoredLine[], now.lines);
  const total = now.total;
  // Another lock asked for than the one quoted is a change too, though it costs nothing today.
  const same = sameRequested(q.requested as RequestedLine[] | null, now.requested);
  const allowed = acceptAllowed({
    quotedTotal: q.total,
    total,
    changes,
    acceptTotal: body.accept_total,
  });
  if (same ? !allowed : body.accept_total !== total) {
    const { requested } = now;
    return { kind: "price_changed", quoted_total: q.total, total, changes, requested };
  }
  if (now.contactNeeded) return { kind: "contact_needed", error: now.contactNeeded };

  const accepted_at = new Date();
  const claimed = await pgOf(scope).transaction(async (trx) => {
    if (doorsRefused(q, await lockPackage(trx, q.saved_package_id))) return null;
    return trx("quotation")
      .where({ id: q.id, customer_id: customerId, status: "quoted" })
      .whereNull("deleted_at")
      .where("expires_at", ">", accepted_at)
      .update({ status: "accepted", accepted_at, cart_id: cart.id, updated_at: accepted_at });
  });
  if (!claimed) {
    const again = quotationStatus(await ownQuotation(scope, customerId, id));
    return {
      kind: "refused",
      code:
        again !== "quoted"
          ? `quotation_${again}`
          : claimed === null
            ? "quotation_outdated"
            : "quotation_expired",
    };
  }

  // Undo the claim (only this claim: same cart and time). A "yes" to the door question that came
  // meanwhile left this quotation alone, as it was accepted: then it is cancelled here, with the
  // package's row held first, as in `recordDoorAnswer`; so it is when the package with doors was
  // deleted. Logged, never thrown over the cause.
  const unclaim = async () => {
    try {
      await pgOf(scope).transaction(async (trx) => {
        const reason = doorsRefused(q, await lockPackage(trx, q.saved_package_id));
        const cancel = reason === "escape_door" || reason === "package_deleted";
        const status = cancel ? "cancelled" : "quoted";
        const undone = await trx("quotation")
          .where({ id: q.id, status: "accepted", cart_id: cart.id, accepted_at })
          .update({ status, accepted_at: null, cart_id: null, updated_at: new Date() });
        if (!undone || !cancel) return;
        await recordAuditInTransaction(trx, {
          actor,
          action: "quotation.cancel",
          entity_type: "quotation",
          entity_id: q.id,
          before: { status: "quoted", number: q.number },
          after: { status: "cancelled", reason },
        });
      });
    } catch (e) {
      scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`quotation ${q.id}: accept could not be undone: ${(e as Error).message}`);
    }
  };

  let added: Added;
  try {
    added = await now.add(cart.id);
  } catch (err) {
    await unclaim();
    if (err instanceof NotReadyOnAdd) return { kind: "not_ready", result: err.result };
    // The cart adds up its lines (issue 1775): too few for this quotation and what it had.
    if ((err as MedusaError)?.code === MedusaError.Codes.INSUFFICIENT_INVENTORY) {
      return { kind: "out_of_stock" };
    }
    // The lock ran out between the check above and the cart.
    if (err instanceof ContactNeeded) return { kind: "contact_needed", error: err };
    throw err;
  }
  // What the cart took (reviews L1, R2), read back from the cart. When it charges more than the
  // customer confirmed, take the lines out again (the claim is undone even when that fails) and
  // ask again. The engine and liveLines price each line at its quantity tier as the cart does
  // (issue 1510), so the totals are alike; less is still fine (a quote is not a price promise,
  // and a price can drop between the two reads), so a cheaper cart never loops (review R2).
  if (added.total > total) {
    try {
      await added.remove();
    } finally {
      await unclaim();
    }
    return {
      kind: "price_changed",
      quoted_total: q.total,
      total: added.total,
      changes: lineChanges(q.lines as StoredLine[], added.lines),
      requested: now.requested,
    };
  }
  await recordAudit(scope, {
    actor,
    action: "quotation.accept",
    entity_type: "quotation",
    entity_id: q.id,
    before: { status: "quoted", total: q.total },
    after: { status: "accepted", total, customer_id: customerId, changes },
  });
  return {
    kind: "accepted",
    quotation: await ownQuotation(scope, customerId, id),
    package_id: added.package_id,
    cart_id: cart.id,
  };
}
