import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { REVIEWS_MODULE } from "../modules/reviews";
import type ReviewsModuleService from "../modules/reviews/service";
import { publicCustomerName } from "./customer-name";
import { publicStaffName } from "./staff-name";

// Product reviews and questions, store side (issue 903). What leaves a store route is built here:
// the public name and the text, never a customer id, email, phone or full name.

/** Characters a customer may send in one review, question, staff reply or answer. */
export const REVIEW_TITLE_MAX = 100;
export const REVIEW_TEXT_MAX = 2000;
export const QUESTION_MAX = 500;
export const STAFF_TEXT_MAX = 2000;

/** Control characters other than a line break and a tab: never part of typed text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

/** Plain user text: control characters removed, trimmed, at most two blank lines in a row. */
export const plainText = (min: number, max: number) =>
  z
    .string()
    .max(max * 2) // before cleaning, so a huge body is refused early
    .transform((s) =>
      s
        .replace(CONTROL, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    )
    .pipe(z.string().min(min).max(max));

export const StoreReviewBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    title: plainText(0, REVIEW_TITLE_MAX).optional(),
    text: plainText(10, REVIEW_TEXT_MAX),
  })
  .strict();

export const StoreQuestionBody = z.object({ question: plainText(10, QUESTION_MAX) }).strict();

export function pageParams(query: unknown) {
  const parsed = z
    .object({
      limit: z.coerce.number().int().min(1).max(50).default(10),
      offset: z.coerce.number().int().min(0).default(0),
      faq: z.enum(["1"]).optional(), // questions only (issue 327)
    })
    .safeParse(query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "limit: 1–50; offset: 0 or more");
  }
  return parsed.data;
}

/** "Rahim Uddin" → "Rahim U."; null when the account has no first name. */
export function publicName(first?: string | null, last?: string | null): string | null {
  const f = first?.trim().split(/\s+/)[0];
  if (!f) return null;
  const initial = [...(last?.trim() ?? "")][0];
  return initial ? `${f} ${initial.toUpperCase()}.` : f;
}

export async function customerPublicName(container: MedusaContainer, customerId: string) {
  const [c] = await container
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id: customerId }, { select: ["first_name", "last_name"], take: 1 });
  return publicName(c?.first_name, c?.last_name);
}

/**
 * True when one of the customer's own orders that holds the product was delivered (a fulfilment
 * marked delivered, which is also how a showroom pickup is closed) or completed, and is not
 * cancelled. Orders are matched on the account id only, never on an email or phone.
 */
export async function hasBought(container: MedusaContainer, customerId: string, productId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
      "status",
      "items.product_id",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
    ],
    filters: { customer_id: customerId },
  });
  type Row = {
    status: string;
    items?: ({ product_id?: string | null } | null)[];
    fulfillments?: ({ delivered_at?: unknown; canceled_at?: unknown } | null)[];
  };
  return (data as Row[]).some(
    (o) =>
      o.status !== "canceled" &&
      (o.status === "completed" ||
        (o.fulfillments ?? []).some((f) => f?.delivered_at && !f.canceled_at)) &&
      (o.items ?? []).some((i) => i?.product_id === productId),
  );
}

/**
 * Refuses a review or question from a customer staff blocked (issue 326). The answer is the same
 * for both forms and does not say why: it reads as an ordinary failure, so it gives no hint that
 * a new account would get through. 400, which the storefront shows as "We could not send this".
 */
export async function assertNotBlocked(container: MedusaContainer, customerId: string) {
  const [block] = await reviewsService(container).listReviewBlocks(
    { customer_id: customerId },
    { select: ["id"], take: 1 },
  );
  if (block) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "We could not accept this.");
  }
}

/** The status a customer is told for their own review: a hidden one reads as not published. */
export const ownStatus = (status: string) => (status === "hidden" ? "rejected" : status);

export async function assertPublishedProduct(container: MedusaContainer, productId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "status"],
    filters: { id: productId },
  });
  if ((data[0] as { status?: string } | undefined)?.status !== ProductStatus.PUBLISHED) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");
  }
}

type ReviewRow = {
  id: string;
  rating: number;
  title: string | null;
  text: string;
  author_name: string | null;
  reply: string | null;
  replied_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

/** A review as the product page shows it. `author` null = a neutral "Customer" (lib/customer-name). */
export function reviewView(r: ReviewRow) {
  return {
    id: r.id,
    rating: r.rating,
    title: r.title,
    text: r.text,
    author: publicCustomerName(r.author_name),
    verified_purchase: true, // only buyers can write one
    created_at: r.created_at,
    updated_at: r.updated_at,
    reply: r.reply ? { text: r.reply, at: r.replied_at } : null,
  };
}

type QuestionRow = {
  id: string;
  question: string;
  author_name: string | null;
  answer: string | null;
  answered_at: Date | string | null;
  answered_by?: string | null;
  created_at: Date | string;
};

/**
 * An answered question as the product page shows it. `answered_by` is the staff member's display
 * name, or null when the shop answered (issue 327) or the saved name is an email or an id (issue 1736).
 */
export function questionView(q: QuestionRow) {
  return {
    id: q.id,
    question: q.question,
    author: publicCustomerName(q.author_name),
    created_at: q.created_at,
    answer: q.answer,
    answered_at: q.answered_at,
    answered_by: publicStaffName(q.answered_by),
  };
}

export const reviewsService = (container: MedusaContainer) =>
  container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
