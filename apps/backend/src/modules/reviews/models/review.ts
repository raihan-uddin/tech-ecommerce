import { model } from "@medusajs/framework/utils";

// Product reviews and questions (issue 903). Both hold text typed by customers: it is stored as
// plain text, shown only after staff moderation, and never rendered as HTML. `author_name` is the
// public name ("Rahim U."), fixed when the row is written; the customer's contact details stay in
// the customer module.

export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const QUESTION_STATUSES = ["pending", "published", "rejected"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/**
 * One review per customer and product. Only a customer with a delivered order of the product can
 * write one, so every review is a verified purchase. Editing sends it back to `pending`.
 */
export const ProductReview = model
  .define("product_review", {
    id: model.id({ prefix: "prev" }).primaryKey(),
    product_id: model.text(),
    customer_id: model.text(),
    author_name: model.text().nullable(), // first name + last initial
    rating: model.number(), // 1–5
    title: model.text().nullable(),
    text: model.text(),
    status: model.enum([...REVIEW_STATUSES]).default("pending"),
    reply: model.text().nullable(), // public answer from staff
    replied_at: model.dateTime().nullable(),
  })
  .checks([{ name: "product_review_rating_check", expression: "rating between 1 and 5" }])
  .indexes([
    { on: ["product_id", "customer_id"], unique: true },
    { on: ["product_id", "status"] },
    { on: ["status"] },
  ]);

/** A customer's question on a product page. Shown once staff answered it (`published`). */
export const ProductQuestion = model
  .define("product_question", {
    id: model.id({ prefix: "pques" }).primaryKey(),
    product_id: model.text(),
    customer_id: model.text(),
    author_name: model.text().nullable(),
    question: model.text(),
    status: model.enum([...QUESTION_STATUSES]).default("pending"),
    answer: model.text().nullable(),
    answered_at: model.dateTime().nullable(),
  })
  .indexes([{ on: ["product_id", "status"] }, { on: ["status"] }]);
