import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import type { AuditActor } from "./audit/record";
import { actorEmail, recordAuditInTransaction } from "./audit/record";
import { accountService } from "./builder/account";
import { builderOf, knownBuilder, type PackageRequest } from "./builder/kinds";
import { isOwnLink, shareLink, storeShare } from "./builder/share";
import { linkEndsAt, type StoredLine } from "./quotation";
import { linkDays } from "./quotation-settings";

/**
 * A quotation's share link for staff (issue 1786): shown, withdrawn, made anew. Whoever has the
 * code can open the package, so the code itself is never written to the audit log.
 */

type Linked = {
  id: string;
  source: string;
  status: string;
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

/**
 * A link can be made from a builder quotation, unless it is cancelled; a staff quotation's PDF
 * opens the account.
 */
export const canShare = (q: Pick<Linked, "source" | "request" | "status">) =>
  q.source === "builder" && !!q.request && q.status !== "cancelled";

const notAllowed = (message: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, message);

type Trx = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = Trx & { transaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T> };
const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * Ends a link: the row is soft-deleted and no quotation points at it. Its fingerprint is freed
 * too, so sharing the same package again makes a new row with a new code, whatever the unique
 * index covers. Returns the quotations that had the link; a second call finds none.
 */
async function endLink(trx: Trx, code: string): Promise<string[]> {
  await trx.raw(
    `update shared_package
        set deleted_at = now(), updated_at = now(), fingerprint = 'withdrawn:' || id
      where code = ? and deleted_at is null`,
    [code],
  );
  const { rows } = await trx.raw(
    `update quotation set share_code = null, updated_at = now()
      where share_code = ? and deleted_at is null returning id`,
    [code],
  );
  return rows.map((r) => String(r.id));
}

/**
 * Withdraws the quotation's share link: `/b/{code}` is a 404 at once, and the code never works
 * again. The quotation itself does not change. Audited `quotation.share_link.withdraw`, in the same
 * transaction: a withdrawal that cannot be recorded does not happen, and can be tried again.
 */
export async function withdrawQuotationLink(scope: MedusaContainer, id: string, actor: AuditActor) {
  const svc = accountService(scope);
  const q = await svc.retrieveQuotation(id); // 404 when missing
  const none = () => notAllowed("This quotation has no share link.");
  const code = q.share_code;
  if (!code) throw none();
  const email = await actorEmail(scope, actor.user_id);
  await pgOf(scope).transaction(async (trx) => {
    const holders = await endLink(trx, code);
    if (!holders.includes(id)) throw none();
    await recordAuditInTransaction(
      trx,
      {
        actor,
        action: "quotation.share_link.withdraw",
        entity_type: "quotation",
        entity_id: id,
        before: { number: q.number, share_link: true },
        after: { share_link: false, other_quotations: holders.filter((h) => h !== id) },
      },
      email,
    );
  });
  return svc.retrieveQuotation(id);
}

/**
 * Makes a new share link for a quotation whose link was withdrawn or has ended, from the parts and
 * prices of the quotation. A link that still works is kept. The PDF already made keeps its old QR
 * code. Audited `quotation.share_link.create`, in the transaction that gives the quotation its link.
 */
export async function newQuotationLink(scope: MedusaContainer, id: string, actor: AuditActor) {
  const svc = accountService(scope);
  const q = await svc.retrieveQuotation(id); // 404 when missing
  const cancelled = () => notAllowed("A cancelled quotation cannot have a new share link.");
  if (q.status === "cancelled") throw cancelled();
  if (!canShare(q)) throw notAllowed("Only a package builder quotation can have a share link.");
  const kind = knownBuilder(builderOf(q)!);
  const now = (await staffShareLinks(scope, [q])).get(id);
  if (now && !now.ended) return q;
  const pg = pgOf(scope);
  const old = q.share_code;
  if (old) await pg.transaction((trx) => endLink(trx, old));
  const { code } = await storeShare(
    scope,
    kind,
    q.request as unknown as PackageRequest,
    q.lines as unknown as StoredLine[],
    q.total,
    q.number,
  );
  // Two staff at once: both get the same new code, and only one of them writes it. Cancelled or
  // erased since it was read: no quotation has the new link, so it ends here, or it would work
  // with nobody able to see or withdraw it.
  const email = await actorEmail(scope, actor.user_id);
  const attached = await pg.transaction(async (trx) => {
    const { rows } = await trx.raw(
      `update quotation set share_code = ?, updated_at = now()
        where id = ? and share_code is null and deleted_at is null and status <> 'cancelled'
       returning id`,
      [code, id],
    );
    if (!rows.length) {
      const held = await trx.raw(
        `select 1 from quotation where share_code = ? and deleted_at is null`,
        [code],
      );
      if (!held.rows.length) await endLink(trx, code);
      return held.rows.length > 0;
    }
    await recordAuditInTransaction(
      trx,
      {
        actor,
        action: "quotation.share_link.create",
        entity_type: "quotation",
        entity_id: id,
        before: { share_link: false },
        after: { number: q.number, share_link: true },
      },
      email,
    );
    return true;
  });
  const row = await svc.retrieveQuotation(id); // 404 when erased since
  if (!attached) throw cancelled();
  return row;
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
