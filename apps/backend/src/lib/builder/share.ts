import { createHash, randomBytes } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { Swap, L10n } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import type { Part } from "@technova/clients/builder-parts" with { "resolution-mode": "import" };
import { BUILDER_ACCOUNT_MODULE } from "../../modules/builder-account";
import type BuilderAccountModuleService from "../../modules/builder-account/service";
import { lineChanges, linkEndsAt, storedLines, type StoredLine } from "../quotation";
import { engineInput } from "./index";
import {
  evaluateKind,
  isKnownBuilder,
  isSecurity,
  keptRequest,
  kindLabel,
  reopenRequest,
  storedRequested,
  type BuilderKind,
  type PackageRequest,
  type PackageResult,
} from "./kinds";
import { linkDays } from "../quotation-settings";
import { EvaluateBody } from "./validators";

/**
 * Read-only shared package links `/b/{code}` (issue 600; Figma P-11 244:14114). Anyone with the
 * link sees the package priced again now, what changed since it was shared (prices; a part that
 * went out of stock, with the engine's replacement) and the compatibility today. Nothing about
 * who shared it is stored or shown. The PDF quote's QR code opens this link (lead, 16 Dec 2026).
 */

/** POST /store/builder/cctv/share: the builder's answers and picks (never prices). */
export const ShareBody = z.strictObject({ request: EvaluateBody });

/** 16 random bytes as base64url: 22 characters, 128 bits, so a code cannot be guessed. */
export const SHARE_CODE = /^[A-Za-z0-9_-]{22}$/;
export const newShareCode = () => randomBytes(16).toString("base64url");

/** The same package at the same prices has the same fingerprint (and so keeps one code). */
export const shareFingerprint = (
  request: Record<string, unknown>,
  lines: StoredLine[],
  total: number,
  kind: BuilderKind = "cctv",
) =>
  createHash("sha256")
    // A CCTV package's print has no kind: the links made before issue 609 keep their code.
    .update(JSON.stringify([...(kind === "cctv" ? [] : [kind]), request, lines, total]))
    .digest("hex");

/** The shared page's address: `/b/{code}`, `/bn/b/{code}` in Bangla. */
export const shareLink = (storefront: string, locale: "en" | "bn", code: string) =>
  `${storefront.replace(/\/+$/, "")}${locale === "bn" ? "/bn" : ""}/b/${code}`;

export type PriceChange = { variant_id: string; title: string; from: number; to: number };

/** Lines still in the package whose unit price moved since sharing ("৳6,300 → ৳6,500"). */
export function priceChanges(shared: StoredLine[], now: StoredLine[]): PriceChange[] {
  return lineChanges(shared, now).flatMap((c) =>
    c.from && c.to && c.from.unit_price !== c.to.unit_price
      ? [{ variant_id: c.variant_id, title: c.title, from: c.from.unit_price, to: c.to.unit_price }]
      : [],
  );
}

export type StockFlag = {
  variant_id: string;
  title: string;
  /** What the package uses instead now (the engine's swap, else today's part of that role). */
  swap: { variant_id: string; title: string; price: number; reason: L10n | null } | null;
};

/**
 * Parts of the shared package that cannot be sold now (out of stock, fewer left than the package
 * needs, unpublished or call for price), each with what the engine chose in its place, if
 * anything. A part the engine swapped is always flagged.
 */
export function stockFlags(
  shared: StoredLine[],
  result: {
    lines: readonly {
      role: string;
      variant_id: string;
      mount?: string;
      title: string;
      unit_price: number;
    }[];
    swaps: readonly (Pick<Swap, "from" | "to" | "reason"> & { role: string })[];
  },
  catalogue: Pick<Part, "variant_id" | "stock" | "price" | "available">[],
): StockFlag[] {
  const byId = new Map(catalogue.map((p) => [p.variant_id, p]));
  const seen = new Set<string>();
  const flags: StockFlag[] = [];
  for (const l of shared) {
    if (seen.has(l.variant_id)) continue;
    seen.add(l.variant_id);
    const part = byId.get(l.variant_id);
    const swap = result.swaps.find((s) => s.from?.variant_id === l.variant_id);
    if (
      !swap &&
      part &&
      part.stock !== "out" &&
      part.price !== null &&
      (part.available === null || part.available >= l.quantity)
    )
      continue;
    const instead = result.lines.find(
      (n) =>
        n.role === l.role && n.variant_id !== l.variant_id && (n.mount ?? "") === (l.mount ?? ""),
    );
    flags.push({
      variant_id: l.variant_id,
      title: l.title,
      swap: swap
        ? {
            variant_id: swap.to.variant_id,
            title: swap.to.title,
            price: swap.to.price,
            reason: swap.reason,
          }
        : instead
          ? {
              variant_id: instead.variant_id,
              title: instead.title,
              price: instead.unit_price,
              reason: null,
            }
          : null,
    });
  }
  return flags;
}

/**
 * The fingerprint of a quotation's own link (issue 1786): not made from the content, so no other
 * quotation or shopper is given the same link, and withdrawing it ends only this one.
 */
const OWN_LINK = "quotation:";
export const quotationFingerprint = (number: string) => `${OWN_LINK}${number}`;
export const isOwnLink = (fingerprint: string) => fingerprint.startsWith(OWN_LINK);

type SharedRow = {
  id: string;
  code: string;
  fingerprint: string;
  builder: string;
  request: Record<string, unknown>;
  total_at_share: number;
  lines_at_share: unknown;
  created_at: Date | string;
  last_viewed_at: Date | string | null;
};

/** A link's `last_viewed_at` is written at most once in this long (issue 1589). */
export const VIEW_STAMP_MS = 24 * 60 * 60 * 1000;

/**
 * Notes that the link was used (opened, or shared again), for the cleanup job. Nothing is written
 * while the last note, or the link itself, is under a day old: the row in hand decides, and the
 * update checks again, so many views at once still write once. Never fails the request.
 */
async function noteViewed(scope: MedusaContainer, row: SharedRow, now = new Date()) {
  const due = new Date(now.getTime() - VIEW_STAMP_MS);
  if (new Date(row.last_viewed_at ?? row.created_at) > due) return;
  try {
    const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
      raw: (sql: string, bindings: unknown[]) => Promise<unknown>;
    };
    await pg.raw(
      `update shared_package set last_viewed_at = ?
        where id = ? and coalesce(last_viewed_at, created_at) <= ?`,
      [now, row.id, due],
    );
  } catch (err) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`shared package: last view not noted: ${(err as Error).message}`);
  }
}

const service = (scope: MedusaContainer) =>
  scope.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);

async function byFingerprint(scope: MedusaContainer, fingerprint: string) {
  const [row] = await service(scope).listSharedPackages({ fingerprint }, { take: 1 });
  return (row as unknown as SharedRow | undefined) ?? null;
}

/**
 * Stores the package as the engine priced it (`result` must be `ok`) and answers its code. The
 * same package at the same prices answers the code it already has. Kept: the answers and the
 * parts the engine chose (so it reopens as the same package), and the lines and total now.
 * `quotation` (its number) makes a link of its own, never shared with another (issue 1786).
 */
export async function createShare(
  scope: MedusaContainer,
  request: PackageRequest,
  result: PackageResult,
  quotation?: string,
): Promise<{ code: string }> {
  const kind = isSecurity(result) ? "security" : "cctv";
  return storeShare(
    scope,
    kind,
    request,
    storedLines(result.lines),
    result.totals.total,
    quotation,
  );
}

/** `createShare` for lines and a total already priced: a stored quotation's. */
export async function storeShare(
  scope: MedusaContainer,
  kind: BuilderKind,
  request: PackageRequest,
  lines: StoredLine[],
  total: number,
  quotation?: string,
): Promise<{ code: string }> {
  const kept = keptRequest(request, { builder: kind, lines }) as Record<string, unknown>;
  const fingerprint = quotation
    ? quotationFingerprint(quotation)
    : shareFingerprint(kept, lines, total, kind);
  const existing = await byFingerprint(scope, fingerprint);
  if (existing) {
    // A new PDF or message now carries this code: it counts as used (issue 1589), which keeps it
    // from the cleanup job. Read again: the job may have deleted it just before (issue 1710).
    await noteViewed(scope, existing);
    const kept = await byFingerprint(scope, fingerprint);
    if (kept) return { code: kept.code };
  }
  try {
    const row = await service(scope).createSharedPackages({
      code: newShareCode(),
      fingerprint,
      builder: kind,
      request: kept,
      total_at_share: total,
      lines_at_share: lines as unknown as Record<string, unknown>,
    });
    return { code: row.code };
  } catch (err) {
    // The same package shared twice at once: the other request stored it first.
    const other = await byFingerprint(scope, fingerprint);
    if (other) return { code: other.code };
    throw err;
  }
}

/**
 * Whether a quotation's own link is past its end (issue 1786: `quotations` setting, off by
 * default). A shopper's link, and one made before quotations had their own, never ends this way.
 */
async function hasEnded(scope: MedusaContainer, row: SharedRow) {
  if (!isOwnLink(row.fingerprint)) return false;
  const days = await linkDays(scope);
  if (days === null) return false;
  const [q] = await service(scope).listQuotations(
    { share_code: row.code },
    { select: ["id", "expires_at"], take: 1 },
  );
  return linkEndsAt(q?.expires_at ?? row.created_at, row.created_at, days) <= new Date();
}

/**
 * The shared package priced again now, or null for a code that is unknown, withdrawn or past its
 * end, and for a package of a builder that is not in `kinds` (the ones switched on). `current` is
 * null when it cannot be priced now: what was shared is still shown. Nothing about who shared or
 * saved it.
 */
export async function shareView(
  scope: MedusaContainer,
  code: string,
  kinds: readonly BuilderKind[],
) {
  if (!SHARE_CODE.test(code)) return null;
  const [found] = await service(scope).listSharedPackages({ code }, { take: 1 });
  if (!found) return null;
  const row = found as unknown as SharedRow;
  const kind = row.builder;
  if (!isKnownBuilder(kind) || !kinds.includes(kind)) return null;
  if (await hasEnded(scope, row)) return null;
  await noteViewed(scope, row);
  const { catalogue, ctx } = await engineInput(scope);
  const request = row.request as PackageRequest;
  const shared = row.lines_at_share as StoredLine[];
  let result: PackageResult | null = null;
  try {
    result = evaluateKind(kind, request, catalogue, ctx);
  } catch (err) {
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`shared package ${row.id}: could not be priced: ${(err as Error).message}`);
  }
  const lines = result ? storedLines(result.lines) : [];
  return {
    code: row.code,
    builder: kind,
    shared_at: row.created_at,
    ...reopenRequest(kind, row.request),
    label: result && kindLabel(request, result),
    shared: { total: row.total_at_share, lines: shared },
    current: result && {
      status: result.status,
      total: result.totals.total,
      lines,
      requested: storedRequested(result),
      installation: { mode: result.installation.mode, amount: result.installation.amount },
      // A public page: never the margin guard (staff only, issue 560).
      checks: publicChecks(result),
      priced_at: result.quote.priced_at,
    },
    price_changes: result ? priceChanges(shared, lines) : [],
    stock_flags: result ? stockFlags(shared, result, catalogue) : [],
  };
}

const publicChecks = (result: PackageResult) =>
  (result.checks as { id: string; level: string }[]).filter(
    (c) => c.level !== "ok" && c.id !== "margin",
  );
