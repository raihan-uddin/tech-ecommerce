"use server";

import { FetchError } from "@medusajs/js-sdk";
import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";
import {
  isProductId,
  PAGE_SIZE,
  parseQuestion,
  parseReview,
  withPublicNames,
  type FieldError,
  type OwnReview,
  type Question,
  type Review,
} from "../reviews.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Server actions for the product page's reviews and questions (issue 903). Writes carry the
// shopper's session and IP (the backend limits per account and per IP); the backend decides who
// may review (403) and whether the session is valid (401).

export interface ReviewFormState {
  status: "idle" | "sent" | "invalid" | "signin" | "forbidden" | "limited" | "failed" | "bot";
  errors?: Record<string, FieldError>;
}

const statusOf = (err: unknown) => (err instanceof FetchError ? err.status : undefined);

function failure(err: unknown, what: string): ReviewFormState {
  const status = statusOf(err);
  if (isTurnstileFailure(status, (err as Error).message)) return { status: "bot" };
  if (status === 401) return { status: "signin" };
  if (status === 403) return { status: "forbidden" };
  if (status === 429) return { status: "limited" };
  console.error(`${what} failed`, err);
  return { status: "failed" };
}

async function post(path: string, body: object, form: FormData) {
  await medusa().client.fetch(path, {
    method: "POST",
    body,
    headers: { ...(await backendClientHeaders()), ...turnstileHeader(form) },
  });
}

export interface MyReview {
  signedIn: boolean;
  canReview: boolean;
  review: OwnReview | null;
}

/** Whether this shopper may review the product, and their own review in any status. */
export async function myReview(productId: string): Promise<MyReview> {
  const none = { signedIn: false, canReview: false, review: null };
  if (!isProductId(productId)) return none;
  try {
    const res = await medusa().client.fetch<{ can_review: boolean; review: OwnReview | null }>(
      `/store/products/${productId}/reviews/mine`,
      { method: "GET", cache: "no-store", headers: await backendClientHeaders() },
    );
    return { signedIn: true, canReview: res.can_review === true, review: res.review ?? null };
  } catch (err) {
    if (statusOf(err) !== 401) console.error("own review read failed", err);
    return none;
  }
}

export async function saveReview(_prev: ReviewFormState, form: FormData): Promise<ReviewFormState> {
  const productId = form.get("product_id");
  const parsed = parseReview(form);
  if (!isProductId(productId)) return { status: "failed" };
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    await post(`/store/products/${productId}/reviews`, parsed.body, form);
    return { status: "sent" };
  } catch (err) {
    return failure(err, "review POST");
  }
}

export async function askQuestion(
  _prev: ReviewFormState,
  form: FormData,
): Promise<ReviewFormState> {
  const productId = form.get("product_id");
  const parsed = parseQuestion(form);
  if (!isProductId(productId)) return { status: "failed" };
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    await post(`/store/products/${productId}/questions`, parsed.body, form);
    return { status: "sent" };
  } catch (err) {
    return failure(err, "question POST");
  }
}

async function more<T extends Review | Question>(
  productId: string,
  kind: "reviews" | "questions",
  offset: number,
) {
  if (!isProductId(productId) || !Number.isInteger(offset) || offset < 0 || offset > 10_000) {
    return [];
  }
  try {
    const res = await medusa().client.fetch<Record<string, T[]>>(
      `/store/products/${productId}/${kind}`,
      { method: "GET", query: { limit: PAGE_SIZE, offset }, cache: "no-store" },
    );
    return withPublicNames(res[kind] ?? []);
  } catch (err) {
    console.error(`${kind} page read failed`, err);
    return [];
  }
}

/** The next page of approved reviews. */
export async function moreReviews(productId: string, offset: number): Promise<Review[]> {
  return more<Review>(productId, "reviews", offset);
}

/** The next page of answered questions. */
export async function moreQuestions(productId: string, offset: number): Promise<Question[]> {
  return more<Question>(productId, "questions", offset);
}
