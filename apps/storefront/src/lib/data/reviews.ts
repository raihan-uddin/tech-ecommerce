import "server-only";
import {
  FAQ_MAX,
  NO_QUESTIONS,
  NO_REVIEWS,
  PAGE_SIZE,
  withPublicNames,
  type Question,
  type QuestionPage,
  type ReviewPage,
} from "../reviews.ts";
import { themeFlags } from "../theme-preview.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// Approved reviews and answered questions of a product (issue 903). Cached under the product's
// tag: the backend revalidates it when staff approve, reject or answer. A backend without the
// routes (404) reads as "none". While the shop has reviews or questions off (Theme & layout,
// issues 1428, 1429) they read as "none" before any request, so a cached list never shows.

export async function getReviews(productId: string, handle: string): Promise<ReviewPage> {
  if (!(await themeFlags()).reviews) return NO_REVIEWS;
  const res = await storeGet<ReviewPage>(`/store/products/${productId}/reviews`, {
    query: { limit: PAGE_SIZE },
    tags: [tags.product(handle)],
  });
  return res?.summary ? { ...res, reviews: withPublicNames(res.reviews) } : NO_REVIEWS;
}

export async function getQuestions(productId: string, handle: string): Promise<QuestionPage> {
  if (!(await themeFlags()).qna) return NO_QUESTIONS;
  const res = await storeGet<QuestionPage>(`/store/products/${productId}/questions`, {
    query: { limit: PAGE_SIZE },
    tags: [tags.product(handle)],
  });
  return res?.questions
    ? { ...res, questions: withPublicNames(res.questions) }
    : NO_QUESTIONS;
}

/** The answered questions staff marked "Show in product FAQ" (issue 327), cached as the lists. */
export async function getProductFaq(productId: string, handle: string): Promise<Question[]> {
  if (!(await themeFlags()).qna) return [];
  const res = await storeGet<QuestionPage>(`/store/products/${productId}/questions`, {
    query: { faq: 1, limit: FAQ_MAX },
    tags: [tags.product(handle)],
  });
  return withPublicNames(res?.questions ?? []);
}
