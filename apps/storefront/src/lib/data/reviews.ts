import "server-only";
import {
  NO_QUESTIONS,
  NO_REVIEWS,
  PAGE_SIZE,
  type QuestionPage,
  type ReviewPage,
} from "../reviews.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// Approved reviews and answered questions of a product (issue 903). Cached under the product's
// tag: the backend revalidates it when staff approve, reject or answer. A backend without the
// routes (404) reads as "none".

export async function getReviews(productId: string, handle: string): Promise<ReviewPage> {
  const res = await storeGet<ReviewPage>(`/store/products/${productId}/reviews`, {
    query: { limit: PAGE_SIZE },
    tags: [tags.product(handle)],
  });
  return res?.summary ? res : NO_REVIEWS;
}

export async function getQuestions(productId: string, handle: string): Promise<QuestionPage> {
  const res = await storeGet<QuestionPage>(`/store/products/${productId}/questions`, {
    query: { limit: PAGE_SIZE },
    tags: [tags.product(handle)],
  });
  return res?.questions ? res : NO_QUESTIONS;
}
