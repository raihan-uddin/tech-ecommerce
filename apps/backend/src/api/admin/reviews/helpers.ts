import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { publicCustomerName } from "../../../lib/customer-name";
import { plainText } from "../../../lib/reviews";
import { publicStaffName } from "../../../lib/staff-name";
import type ReviewsModuleService from "../../../modules/reviews/service";
import { REVIEW_CHANGED_MESSAGE } from "../../../modules/reviews/version";
import { isReviewChanged } from "../../../workflows/reviews/moderate";
import { seesContacts } from "../demand/helpers";

// Shared by the review and question moderation lists (issue 903).

/** The `updated_at` of the row as the staff member read it (issue 427). Optional: not compared. */
export const expectedVersion = z.string().min(1).max(40).optional();

/** The same for a DELETE, which has no body: `?expected_version=`. */
export function expectedVersionOf(req: MedusaRequest): string | undefined {
  const parsed = expectedVersion.safeParse(req.query.expected_version);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "expected_version: an updated_at as read",
    );
  }
  return parsed.data;
}

/** Answers 409 `review_changed` for a stale version; any other error is thrown on. */
export function answerChanged(res: MedusaResponse, err: unknown): void {
  if (!isReviewChanged(err)) throw err;
  res
    .status(409)
    .json({ type: "conflict", code: "review_changed", message: REVIEW_CHANGED_MESSAGE });
}

/** Adds `product_title` and `product_handle` from the catalogue to each row. */
export async function withProduct<T extends { product_id: string }>(
  container: MedusaContainer,
  rows: T[],
) {
  const ids = [...new Set(rows.map((r) => r.product_id))];
  const { data } = ids.length
    ? await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "product",
        fields: ["id", "title", "handle"],
        filters: { id: ids },
      })
    : { data: [] };
  const byId = new Map(
    (data as { id: string; title: string; handle: string }[]).map((p) => [p.id, p]),
  );
  return rows.map((r) => ({
    ...r,
    product_title: byId.get(r.product_id)?.title ?? null,
    product_handle: byId.get(r.product_id)?.handle ?? null,
  }));
}

/**
 * Replaces `customer_id` with `author_blocked` (issue 326): the lists say whether the author is on
 * the block list without naming the account.
 */
export async function withAuthorBlocked<T extends { customer_id: string }>(
  service: ReviewsModuleService,
  rows: T[],
) {
  const ids = [...new Set(rows.map((r) => r.customer_id))];
  const blocks = ids.length
    ? await service.listReviewBlocks({ customer_id: ids }, { select: ["customer_id"] })
    : [];
  const blocked = new Set(blocks.map((b) => b.customer_id));
  return rows.map(({ customer_id, ...row }) => ({
    ...row,
    author_blocked: blocked.has(customer_id),
  }));
}

/**
 * The author's name for this staff member (issue 1736). A saved name can be an email address, a
 * phone number or an account id. With `customers.view` it is returned as saved, and
 * `author_hidden` says that customers do not see it; without, `author_name` is null, as for an
 * author without a name. Any other name is returned to everyone. No filter reads `author_name`: a
 * search must not find a row by a name it does not show.
 */
export function staffAuthor<T extends object>(req: MedusaRequest, row: T) {
  const name = (row as { author_name?: string | null }).author_name ?? null;
  const hidden = !!name && publicCustomerName(name) === null;
  const sees = seesContacts(req);
  return {
    ...row,
    author_name: hidden && !sees ? null : name,
    author_hidden: hidden && sees,
  };
}

/** `answered_by` as customers see it: null (the shop) for a saved email or user id (issue 1736). */
export function publicAnswerer<T extends { answered_by?: unknown }>(row: T) {
  return { ...row, answered_by: publicStaffName(row.answered_by) };
}

const STAFF_NAME_MAX = 80;

/**
 * The name "Answer as: my name" shows: the signed-in staff member's first and last name from their
 * profile. Null, with the reason, when there is none or it cannot be public (`publicStaffName`).
 */
export async function ownAnswerName(
  req: MedusaRequest,
): Promise<{ name: string; problem: null } | { name: null; problem: string }> {
  const id = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
  const [user] = id
    ? await req.scope
        .resolve(Modules.USER)
        .listUsers({ id }, { select: ["first_name", "last_name"], take: 1 })
    : [];
  // Cleaned as any public text is (no control characters), since the product page prints it.
  const typed = plainText(1, STAFF_NAME_MAX).safeParse(
    [user?.first_name, user?.last_name].filter(Boolean).join(" ").replace(/\s+/g, " "),
  );
  if (!typed.success) {
    return {
      name: null,
      problem:
        "Add your name (up to 80 characters) in your profile first: the product page shows it with the answer.",
    };
  }
  const name = publicStaffName(typed.data);
  return name
    ? { name, problem: null }
    : {
        name: null,
        problem:
          "The name in your profile cannot be an email address or a user id: the product page shows it with the answer.",
      };
}

/** The name, or 400 with the reason: nothing else can stand in for it. */
export function requireAnswerName(own: Awaited<ReturnType<typeof ownAnswerName>>): string {
  if (own.name === null) throw new MedusaError(MedusaError.Types.INVALID_DATA, own.problem);
  return own.name;
}
