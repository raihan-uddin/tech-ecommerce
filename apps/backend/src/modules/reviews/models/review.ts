import { model } from "@medusajs/framework/utils";

// Product reviews and questions (issue 903). Both hold text typed by customers: it is stored as
// plain text, shown only after staff moderation, and never rendered as HTML. `author_name` is the
// public name ("Rahim U."), fixed when the row is written; the customer's contact details stay in
// the customer module.

// `hidden` (issue 326): staff took a published item off the page. It is kept and can be shown
// again; a store route never returns it and never names the status.
export const REVIEW_STATUSES = ["pending", "approved", "rejected", "hidden"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const QUESTION_STATUSES = ["pending", "published", "rejected", "hidden"] as const;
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
    // Issue 327. The name shown with the answer: a staff member's display name, fixed when they
    // answer; null = the shop itself. Never an email or a user id.
    answered_by: model.text().nullable(),
    // Staff chose to show this answered question in the product page's FAQ block and FAQ schema.
    show_in_faq: model.boolean().default(false),
  })
  // The FAQ rule lives in the table too, not only in the workflow that checks before it writes.
  .checks([
    {
      name: "product_question_faq_published_check",
      expression: "not show_in_faq or (status = 'published' and answer is not null)",
    },
  ])
  .indexes([{ on: ["product_id", "status"] }, { on: ["status"] }]);

/**
 * A customer staff stopped from writing reviews and asking questions (issue 326). What they wrote
 * before stays for staff to moderate. Unblocking deletes the row; the audit log keeps the history.
 */
export const ReviewBlock = model
  .define("review_block", {
    id: model.id({ prefix: "rblk" }).primaryKey(),
    customer_id: model.text(),
  })
  .indexes([{ on: ["customer_id"], unique: true }]);
