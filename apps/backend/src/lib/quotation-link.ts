import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import type { AuditActor } from "./audit/record";
import { recordAudit } from "./audit/record";
import { accountService } from "./builder/account";
import { isOwnLink, shareLink, storeShare, type ShareRequest } from "./builder/share";
import { linkEndsAt, type StoredLine } from "./quotation";
import { linkDays } from "./quotation-settings";

/**
 * A quotation's share link for staff (issue 1786): shown, withdrawn, made anew. Whoever has the
 * code can open the package, so the code itself is never written to the audit log.
 */

type Linked = {
  id: string;
  source: string;
  locale: "en" | "bn";
  request: Record<string, unknown> | null;
  expires_at: Date | string;
  share_code: string | null;
};

export type StaffShareLink = {
  url: string;
  /** Null: the link does not end by itself. */
  ends_at: Date | null;
  ended: boolean;
  /**
   * Null: the link is this quotation's own. Links made before issue 1786 are one per package:
   * the number of other quotations with the same link (shoppers may have shared it as well).
   */
  other_quotations: number | null;
};

/** Each quotation's link by quotation id; none when it has no link that still exists. */
export async function staffShareLinks(scope: MedusaContainer, rows: Linked[], now = new Date()) {
  const out = new Map<string, StaffShareLink>();
  const codes = [...new Set(rows.flatMap((q) => (q.share_code ? [q.share_code] : [])))];
  if (!codes.length) return out;
  const svc = accountService(scope);
  const [links, holders, days] = await Promise.all([
    svc.listSharedPackages(
      { code: codes },
      { select: ["id", "code", "fingerprint", "created_at"], take: codes.length },
    ),
    scope
      .resolve(ContainerRegistrationKeys.PG_CONNECTION)("quotation")
      .whereIn("share_code", codes)
      .whereNull("deleted_at")
      .groupBy("share_code")
      .select("share_code")
      .count("id as n") as Promise<{ share_code: string; n: string }[]>,
    linkDays(scope),
  ]);
  const byCode = new Map(links.map((l) => [l.code, l]));
  const held = new Map(holders.map((h) => [h.share_code, Number(h.n)]));
  const storefront = process.env.STOREFRONT_URL || "http://localhost:3000";
  for (const q of rows) {
    const link = q.share_code ? byCode.get(q.share_code) : undefined;
    if (!link) continue;
    const own = isOwnLink(link.fingerprint);
    const ends_at = own && days !== null ? linkEndsAt(q.expires_at, link.created_at, days) : null;
    out.set(q.id, {
      url: shareLink(storefront, q.locale, link.code),
      ends_at,
      ended: ends_at !== null && ends_at <= now,
      other_quotations: own ? null : (held.get(link.code) ?? 1) - 1,
    });
  }
  return out;
}

/** A link can be made from a builder quotation; a staff quotation's PDF opens the account. */
export const canShare = (q: Pick<Linked, "source" | "request">) =>
  q.source === "builder" && !!q.request;

const notAllowed = (message: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, message);

/**
 * Withdraws the quotation's share link: `/b/{code}` is a 404 at once, and the code never works
 * again. The quotation itself does not change. Audited `quotation.share_link.withdraw`.
 */
export async function withdrawQuotationLink(scope: MedusaContainer, id: string, actor: AuditActor) {
  const svc = accountService(scope);
  const q = await svc.retrieveQuotation(id); // 404 when missing
  const holders = q.share_code ? await svc.withdrawShareLink(q.share_code) : [];
  if (!holders.includes(id)) throw notAllowed("This quotation has no share link.");
  await recordAudit(scope, {
    actor,
    action: "quotation.share_link.withdraw",
    entity_type: "quotation",
    entity_id: id,
    before: { number: q.number, share_link: true },
    after: { share_link: false, other_quotations: holders.filter((h) => h !== id) },
  });
  return svc.retrieveQuotation(id);
}

/**
 * Makes a new share link for a quotation whose link was withdrawn or has ended, from the parts and
 * prices of the quotation. A link that still works is kept. The PDF already made keeps its old QR
 * code. Audited `quotation.share_link.create`.
 */
export async function newQuotationLink(scope: MedusaContainer, id: string, actor: AuditActor) {
  const svc = accountService(scope);
  const q = await svc.retrieveQuotation(id); // 404 when missing
  if (!canShare(q)) throw notAllowed("Only a package builder quotation can have a share link.");
  const now = (await staffShareLinks(scope, [q])).get(id);
  if (now && !now.ended) return q;
  if (q.share_code) await svc.withdrawShareLink(q.share_code);
  const { code } = await storeShare(
    scope,
    q.request as unknown as ShareRequest,
    q.lines as unknown as StoredLine[],
    q.total,
    q.number,
  );
  // Two staff at once: both get the same new code, and only one of them writes it.
  const written = await scope
    .resolve(ContainerRegistrationKeys.PG_CONNECTION)("quotation")
    .where({ id })
    .whereNull("share_code")
    .whereNull("deleted_at")
    .update({ share_code: code, updated_at: new Date() });
  if (written) {
    await recordAudit(scope, {
      actor,
      action: "quotation.share_link.create",
      entity_type: "quotation",
      entity_id: id,
      before: { share_link: false },
      after: { number: q.number, share_link: true },
    });
  }
  return svc.retrieveQuotation(id);
}

/**
 * How many quotation links that work now would stop at once with this period: the settings form
 * says so before it is saved.
 */
export async function linksEndingNow(scope: MedusaContainer, days: number) {
  const current = await linkDays(scope);
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = await pg.raw(
    `select count(*)::int as n
       from quotation q
       join shared_package s on s.code = q.share_code and s.deleted_at is null
      where q.deleted_at is null and s.fingerprint like 'quotation:%'
        and greatest(q.expires_at, s.created_at) + make_interval(days => ?::int) <= now()
        and (?::int is null
             or greatest(q.expires_at, s.created_at) + make_interval(days => ?::int) > now())`,
    [days, current, current],
  );
  return (rows[0] as { n: number }).n;
}
