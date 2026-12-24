import { randomUUID } from "node:crypto";
import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { BUILDER_ACCOUNT_MODULE } from "../../modules/builder-account";
import type BuilderAccountModuleService from "../../modules/builder-account/service";
import type { AuditActor } from "../audit/record";
import { recordAudit } from "../audit/record";
import {
  acceptAllowed,
  lineChanges,
  MAX_QUOTATIONS_PER_DAY,
  quotationExpiry,
  quotationStatus,
  storedLines,
  type StoredLine,
} from "../quotation";
import {
  addPackage,
  PackageNotReady,
  packageOf,
  quotationLine,
  removePackage,
} from "./cart-package";
import { addToCartWorkflow, deleteLineItemsWorkflow } from "@medusajs/medusa/core-flows";
import { liveLines } from "../quotation-staff";
import { builderEnabled, engine, engineInput } from "./index";
import { reopenPicks } from "./quote";
import { quotePdf } from "./quote-pdf";
import { EvaluateBody } from "./validators";
import { dropPrivateFile } from "../private-files";

/**
 * A customer's saved builder packages and their quotations (issues 607, 225; owner, 21 Dec 2026).
 * Every function takes the session's customer id and reads or changes only that customer's rows:
 * another customer's id is "not found" (404), never 403, so ids cannot be probed.
 */

export type Request = z.infer<typeof EvaluateBody>;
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
  request: Record<string, unknown> | null;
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

/** POST /store/customers/me/packages. `seen_prices` from the builder is accepted and not kept. */
export const SavePackageBody = z.strictObject({ name, request: EvaluateBody });
/** POST /store/customers/me/packages/:id: rename, or save the edited package over it. */
export const UpdatePackageBody = z.strictObject({
  name: name.optional(),
  request: EvaluateBody.optional(),
});
/** POST /store/customers/me/packages/:id/quote: the PDF's language. */
export const QuotePackageBody = z.strictObject({ locale: z.enum(["en", "bn"]) });
/** POST /store/customers/me/quotations/:id/accept. `accept_total` confirms today's total. */
export const AcceptQuotationBody = z.strictObject({
  cart_id: z.string().trim().min(1).max(100),
  accept_total: z.number().int().min(0).optional(),
});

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

/** Prices a request with today's catalogue (never the browser's prices). */
export async function price(scope: MedusaContainer, request: Request): Promise<BuildResult> {
  const { catalogue, ctx } = await engineInput(scope);
  return engine.evaluate(request, catalogue, ctx);
}

/**
 * What a saved package keeps: the answers and the parts the engine chose (so it reopens as the
 * same package), and what it cost when saved.
 */
export function savedFields(request: Request, result: BuildResult) {
  // "No PoE switch" (`poe_switch: null`) is a choice: reopenPicks keeps it, or pricing again adds
  // one back (the same rule as every link that reopens a package).
  return {
    request: { answers: request.answers, picks: reopenPicks(result, request.picks) },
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
    lines: q.lines as StoredLine[],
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
 * quotation that is still quoted or accepted (draft or quoted).
 */
export async function packageViews(scope: MedusaContainer, rows: SavedPackageRow[]) {
  if (!rows.length) return [];
  const { catalogue, ctx } = await engineInput(scope);
  const quotes = (await accountService(scope).listQuotations(
    { saved_package_id: rows.map((r) => r.id), customer_id: rows[0]!.customer_id },
    { order: { quoted_at: "DESC" } },
  )) as unknown as QuotationRow[];
  const now = new Date();
  return rows.map((p) => {
    const r = engine.evaluate(p.request as Request, catalogue, ctx);
    const quote = quotes
      .filter((q) => q.saved_package_id === p.id)
      .map((q) => quotationView(q, now))
      .find((q) => q.status === "quoted" || q.status === "accepted");
    return {
      id: p.id,
      name: p.name,
      builder: p.builder,
      request: p.request,
      created_at: p.created_at,
      updated_at: p.updated_at,
      saved: {
        total: p.total_at_save,
        status: p.status_at_save,
        lines: p.lines_at_save as StoredLine[],
      },
      current: {
        total: r.totals.total,
        status: r.status,
        delta: r.totals.total - p.total_at_save,
        lines: storedLines(r.lines),
        checks: r.checks.filter((c) => c.level !== "ok"),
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

/**
 * Whether the link on the quotation's PDF still opens: not when staff withdrew it, also not after
 * they made a new one, which is not on that PDF (issue 1786).
 */
async function linkOnPdfWorks(scope: MedusaContainer, q: QuotationRow) {
  if (!q.share_code) return false;
  const [link] = await accountService(scope).listSharedPackages(
    { code: q.share_code },
    { select: ["id", "created_at"], take: 1 },
  );
  return !!link && new Date(link.created_at) <= new Date(q.created_at);
}

/**
 * Prices the saved package now and stores it as a quotation with its PDF. The PDF goes to the
 * private bucket under a generated name (`builder-quotation-<uuid>.pdf`) before the row is
 * written: no row without its file. Audited `quotation.create`.
 */
export async function createQuotation(
  scope: MedusaContainer,
  pkg: SavedPackageRow,
  locale: "en" | "bn",
  actor: AuditActor,
): Promise<{ row: QuotationRow; reused: boolean }> {
  const request = pkg.request as Request;
  const result = await price(scope, request);
  if (result.status !== "ok") throw new PackageNotReady(result);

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
  if (
    latest &&
    (await linkOnPdfWorks(scope, latest)) &&
    latest.total === result.totals.total &&
    lineChanges(latest.lines as StoredLine[], storedLines(result.lines)).length === 0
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
    { request, locale },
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

  let row: QuotationRow;
  try {
    row = (await svc.createQuotations({
      number,
      customer_id: pkg.customer_id,
      title: pkg.name,
      source: "builder",
      saved_package_id: pkg.id,
      request: pkg.request,
      lines: storedLines(result.lines) as unknown as Record<string, unknown>,
      installation: { mode: result.installation.mode, amount: result.installation.amount },
      subtotal: result.totals.items,
      total: result.totals.total,
      locale,
      quoted_at,
      expires_at,
      pdf_file_id: file.id,
      // The shared link printed on the PDF as its QR code: kept while this quotation exists.
      share_code,
    })) as unknown as QuotationRow;
  } catch (err) {
    await dropPrivateFile(scope, file.id);
    throw err;
  }
  await recordAudit(scope, {
    actor,
    action: "quotation.create",
    entity_type: "quotation",
    entity_id: row.id,
    after: {
      number,
      customer_id: pkg.customer_id,
      saved_package_id: pkg.id,
      total: row.total,
      expires_at,
    },
  });
  return { row, reused: false };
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
  | { kind: "refused"; code: "quotation_expired" | "quotation_accepted" | "quotation_cancelled" }
  | { kind: "not_ready"; result: BuildResult }
  | { kind: "unavailable"; variant_ids: string[] }
  | {
      kind: "price_changed";
      quoted_total: number;
      total: number;
      changes: ReturnType<typeof lineChanges>;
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
  | { kind: "ok"; lines: StoredLine[]; total: number; add: (cartId: string) => Promise<Added> }
  | Extract<AcceptOutcome, { kind: "not_ready" } | { kind: "unavailable" }>;

class NotReadyOnAdd extends Error {
  constructor(readonly result: BuildResult) {
    super("package not ready");
  }
}

/**
 * A builder quotation is priced again by the engine and added as one package group; a staff
 * quotation (no builder request, review I1) is its products and quantities at today's prices and
 * stock, added as ordinary lines tagged with this attempt, so they can be read back and removed.
 */
async function reprice(scope: MedusaContainer, q: QuotationRow): Promise<Repriced> {
  if (q.source === "staff" || !q.request) {
    const items = (q.lines as StoredLine[]).map((l) => ({
      variant_id: l.variant_id,
      quantity: l.quantity,
    }));
    const { lines, problems } = await liveLines(scope, items);
    if (problems.length) {
      return { kind: "unavailable", variant_ids: problems.map((p) => p.variant_id) };
    }
    return {
      kind: "ok",
      lines,
      total: lines.reduce((s, l) => s + l.total, 0),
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
  if (!(await builderEnabled(scope))) throw notFound("Quotation");
  const request = q.request as Request;
  const result = await price(scope, request);
  if (result.status !== "ok") return { kind: "not_ready", result };
  return {
    kind: "ok",
    lines: storedLines(result.lines),
    total: result.totals.total,
    add: async (cartId) => {
      try {
        const added = await addPackage(
          scope,
          cartId,
          { source: { kind: "evaluate", request } },
          null,
          randomUUID(),
        );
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
        if (err instanceof PackageNotReady) throw new NotReadyOnAdd(err.result);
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
 * the builder on (404). Audited `quotation.accept`.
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

  const now = await reprice(scope, q);
  if (now.kind !== "ok") return now;
  const changes = lineChanges(q.lines as StoredLine[], now.lines);
  const total = now.total;
  if (!acceptAllowed({ quotedTotal: q.total, total, changes, acceptTotal: body.accept_total })) {
    return { kind: "price_changed", quoted_total: q.total, total, changes };
  }

  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const accepted_at = new Date();
  const claimed = await pg("quotation")
    .where({ id: q.id, customer_id: customerId, status: "quoted" })
    .whereNull("deleted_at")
    .where("expires_at", ">", accepted_at)
    .update({ status: "accepted", accepted_at, cart_id: cart.id, updated_at: accepted_at });
  if (!claimed) {
    const again = quotationStatus(await ownQuotation(scope, customerId, id));
    return {
      kind: "refused",
      code: again === "quoted" ? "quotation_expired" : `quotation_${again}`,
    };
  }

  // Undo the claim (only this claim: same cart and time). Logged, never thrown over the cause.
  const unclaim = async () => {
    try {
      await pg("quotation")
        .where({ id: q.id, status: "accepted", cart_id: cart.id, accepted_at })
        .update({ status: "quoted", accepted_at: null, cart_id: null, updated_at: new Date() });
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
