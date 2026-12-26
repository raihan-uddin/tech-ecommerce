// Product reviews and questions (issue 903), as the backend's store routes return them
// (apps/backend src/api/store/products/[id]). User text is plain text: it is printed as text,
// never as HTML, and links in it are never made clickable.

import { publicCustomerName } from "@technova/clients/customer-name";
import { publicStaffName } from "@technova/clients/staff-name";

export interface Review {
  id: string;
  rating: number;
  title: string | null;
  text: string;
  /** Public name ("Rahim U."); null when there is none that can be shown (`withPublicNames`). */
  author: string | null;
  verified_purchase: boolean;
  created_at: string;
  reply: { text: string; at: string | null } | null;
}

export interface OwnReview extends Review {
  status: "pending" | "approved" | "rejected";
}

export interface RatingSummary {
  /** One decimal; null when there are no approved reviews. */
  average: number | null;
  count: number;
  /** Approved reviews per star, keys "1" to "5". */
  distribution: Record<string, number>;
}

export interface Question {
  id: string;
  question: string;
  author: string | null;
  created_at: string;
  answer: string;
  answered_at: string | null;
  /** The staff member's display name; null or absent when the shop answered (issue 327). */
  answered_by?: string | null;
}

export interface ReviewPage {
  reviews: Review[];
  count: number;
  summary: RatingSummary;
}

export interface QuestionPage {
  questions: Question[];
  count: number;
}

/** Questions in the product FAQ block (issue 327). */
export const FAQ_MAX = 20;

/** Reviews and questions shown at first and added by each "Show more". */
export const PAGE_SIZE = 5;

/** The backend's limits (apps/backend src/lib/reviews.ts). */
export const REVIEW_LIMITS = {
  title: 100,
  textMin: 10,
  text: 2000,
  questionMin: 10,
  question: 500,
};

export const NO_REVIEWS: ReviewPage = {
  reviews: [],
  count: 0,
  summary: { average: null, count: 0, distribution: {} },
};
export const NO_QUESTIONS: QuestionPage = { questions: [], count: 0 };

export const STARS = [5, 4, 3, 2, 1] as const;

/** Width of a star's bar in the distribution: its share of all approved reviews, 0 to 100. */
export function barPercent(summary: RatingSummary, star: number): number {
  const n = summary.distribution[String(star)] ?? 0;
  return summary.count > 0 ? Math.round((n / summary.count) * 100) : 0;
}

/**
 * The rows with only names that can be public (issue 1736): run on everything read from the
 * backend, before it reaches the page's HTML, its data or the JSON-LD, so a cached answer from
 * before the rule is covered too.
 */
export function withPublicNames<T extends { author: string | null; answered_by?: string | null }>(
  rows: T[],
): T[] {
  return rows.map((r) => ({
    ...r,
    author: publicCustomerName(r.author),
    ...("answered_by" in r ? { answered_by: publicStaffName(r.answered_by) } : {}),
  }));
}

/** First letter of the public name for the avatar; "?" when there is no name. */
export function initial(author: string | null): string {
  return [...(author?.trim() ?? "")][0]?.toUpperCase() ?? "?";
}

export type FieldError = "rating" | "short" | "long";
type Parsed<T> = { ok: true; body: T } | { ok: false; errors: Record<string, FieldError> };

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Product ids come from the page; anything else is refused before it reaches a URL. */
export const isProductId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_]{1,64}$/.test(id);

export interface ReviewBody {
  rating: number;
  title?: string;
  text: string;
}

export function parseReview(form: FormData): Parsed<ReviewBody> {
  const errors: Record<string, FieldError> = {};
  const rating = Number(text(form, "rating"));
  const title = text(form, "title");
  const body = text(form, "text");
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.rating = "rating";
  if (title.length > REVIEW_LIMITS.title) errors.title = "long";
  if (body.length < REVIEW_LIMITS.textMin) errors.text = "short";
  else if (body.length > REVIEW_LIMITS.text) errors.text = "long";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, body: { rating, ...(title ? { title } : {}), text: body } };
}

export function parseQuestion(form: FormData): Parsed<{ question: string }> {
  const question = text(form, "question");
  if (question.length < REVIEW_LIMITS.questionMin)
    return { ok: false, errors: { question: "short" } };
  if (question.length > REVIEW_LIMITS.question) return { ok: false, errors: { question: "long" } };
  return { ok: true, body: { question } };
}

/**
 * schema.org `aggregateRating` and `review` for the Product JSON-LD, or nothing when the product
 * has no approved review (never a rating without reviews behind it). `customer` is the word for a
 * reviewer without a public name, in the page's language.
 */
export function reviewJsonLd(
  { reviews, summary }: ReviewPage,
  customer = "Customer",
): {
  aggregateRating?: Record<string, unknown>;
  review?: Record<string, unknown>[];
} {
  if (!summary.count || summary.average === null) return {};
  return {
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: summary.average,
      reviewCount: summary.count,
      bestRating: 5,
      worstRating: 1,
    },
    ...(reviews.length
      ? {
          review: reviews.map((r) => ({
            "@type": "Review",
            reviewRating: {
              "@type": "Rating",
              ratingValue: r.rating,
              bestRating: 5,
              worstRating: 1,
            },
            author: { "@type": "Person", name: r.author ?? customer },
            datePublished: r.created_at.slice(0, 10),
            ...(r.title ? { name: r.title } : {}),
            reviewBody: r.text,
          })),
        }
      : {}),
  };
}

/** One row of the product FAQ block (issue 327): exactly the text the page prints. */
export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
  /** The staff member's display name, or the shop's name. */
  answeredBy: string;
  byStaff: boolean;
}

/**
 * The product FAQ rows from the questions staff marked for it. `store` is the shop's name, shown
 * when the shop itself answered. A row without a question or an answer is left out.
 */
export function productFaq(questions: Question[], store: string): FaqEntry[] {
  return questions.slice(0, FAQ_MAX).flatMap((q) => {
    const question = q.question?.trim();
    const answer = q.answer?.trim();
    if (!question || !answer) return [];
    const staff = publicStaffName(q.answered_by);
    return [{ id: q.id, question, answer, answeredBy: staff || store, byStaff: !!staff }];
  });
}

/**
 * schema.org FAQPage for the product FAQ block, or null without rows. Built from the rows the
 * block prints and nothing else, so the markup never says more than the page. The values are
 * plain text; the page escapes "<" when it writes the script element.
 */
export function productFaqJsonLd(entries: FaqEntry[]): Record<string, unknown> | null {
  if (!entries.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: entries.map((e) => ({
      "@type": "Question",
      name: e.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: e.answer,
        author: { "@type": e.byStaff ? "Person" : "Organization", name: e.answeredBy },
      },
    })),
  };
}

/**
 * The stars a quick view shows (issue 849): the product page's average and count, only when at
 * least one approved review has a rating, as the product page's rating row does.
 */
export function ratedSummary(
  summary: RatingSummary | undefined,
): { average: number; count: number } | null {
  const average = summary?.average;
  const count = summary?.count ?? 0;
  return typeof average === "number" && Number.isFinite(average) && count > 0
    ? { average, count }
    : null;
}
