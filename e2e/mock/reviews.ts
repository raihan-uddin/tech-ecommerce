// Product reviews and questions (issue 903), as the backend serves them (apps/backend
// src/api/store/products/[id]): public lists hold approved reviews and answered questions with
// the public name only; writing needs a session (401), a review also needs a delivered order of
// the product (403); bodies are strict (400). Nothing is seeded: a shop starts with no reviews.
//
// Test hooks (what an order delivery and staff do):
//   POST /__mock/reviews/reset {product_id}             (that product starts with nothing)
//   POST /__mock/reviews/delivered {product_id}        (bearer: that customer received it)
//   POST /__mock/reviews/seed {product_id, reviews?, questions?}  (approved / answered rows; a
//        question may carry `faq: true` and `answered_by`, issue 327)
//   POST /__mock/reviews/approve {product_id, reply?}   (staff approve the waiting reviews)
//   POST /__mock/questions/answer {product_id, answer}  (staff answer the waiting questions)
import type { IncomingMessage, ServerResponse } from "node:http";
import { customerFor } from "./auth.ts";
import { products } from "./fixtures.ts";

type Json = Record<string, unknown>;
type Review = {
  id: string;
  product_id: string;
  customer: string | null;
  author: string | null;
  rating: number;
  title: string | null;
  text: string;
  status: "pending" | "approved" | "rejected";
  reply: { text: string; at: string } | null;
  created_at: string;
  updated_at: string;
};
type Question = {
  id: string;
  product_id: string;
  customer: string | null;
  author: string | null;
  question: string;
  status: "pending" | "published" | "rejected";
  answer: string | null;
  answered_at: string | null;
  /** A staff display name; null = the shop (issue 327). */
  answered_by: string | null;
  /** Staff marked it "Show in product FAQ". */
  faq: boolean;
  created_at: string;
};

let reviews: Review[] = [];
let questions: Question[] = [];
/** `${customer id}:${product id}` of delivered orders. */
const delivered = new Set<string>();
let seq = 0;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const refuse = (res: ServerResponse, status: number, type: string, message: string) => (
  json(res, status, { type, message }),
  true
);

function readBody(req: IncomingMessage): Promise<Json> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try {
        resolve(raw ? (JSON.parse(raw) as Json) : {});
      } catch {
        resolve({});
      }
    });
  });
}

/** "Karim Ahmed" → "Karim A.", as the backend's `publicName`. */
function publicName(c: { first_name?: unknown; last_name?: unknown }) {
  const first = typeof c.first_name === "string" ? c.first_name.trim().split(/\s+/)[0] : "";
  if (!first) return null;
  const last = typeof c.last_name === "string" ? [...c.last_name.trim()][0] : undefined;
  return last ? `${first} ${last.toUpperCase()}.` : first;
}

const reviewView = (r: Review) => ({
  id: r.id,
  rating: r.rating,
  title: r.title,
  text: r.text,
  author: r.author,
  verified_purchase: true,
  created_at: r.created_at,
  updated_at: r.updated_at,
  reply: r.reply,
});
const questionView = (q: Question) => ({
  id: q.id,
  question: q.question,
  author: q.author,
  created_at: q.created_at,
  answer: q.answer,
  answered_at: q.answered_at,
  answered_by: q.answered_by,
});

function summary(productId: string) {
  const approved = reviews.filter((r) => r.product_id === productId && r.status === "approved");
  const distribution: Record<string, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of approved) distribution[r.rating] = (distribution[r.rating] ?? 0) + 1;
  const sum = approved.reduce((n, r) => n + r.rating, 0);
  return {
    average: approved.length ? Math.round((sum / approved.length) * 10) / 10 : null,
    count: approved.length,
    distribution,
  };
}

function page(url: URL): { limit: number; offset: number } | null {
  const limit = Number(url.searchParams.get("limit") ?? 10);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const ok = Number.isInteger(limit) && limit >= 1 && limit <= 50 && Number.isInteger(offset);
  return ok && offset >= 0 ? { limit, offset } : null;
}

const strictKeys = (body: Json, keys: string[]) => Object.keys(body).every((k) => keys.includes(k));
const textOf = (v: unknown, min: number, max: number) =>
  typeof v === "string" && v.trim().length >= min && v.trim().length <= max ? v.trim() : null;

async function hooks(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (req.method !== "POST") return false;
  const body = await readBody(req);
  if (path === "/__mock/reviews/reset") {
    reviews = reviews.filter((r) => r.product_id !== body.product_id);
    questions = questions.filter((q) => q.product_id !== body.product_id);
    for (const key of delivered)
      if (key.endsWith(`:${String(body.product_id)}`)) delivered.delete(key);
    return (json(res, 200, { ok: true }), true);
  }
  const now = new Date().toISOString();
  if (path === "/__mock/reviews/delivered") {
    const customer = customerFor(req)?.id;
    if (!customer) return refuse(res, 401, "unauthorized", "Unauthorized");
    delivered.add(`${customer}:${String(body.product_id)}`);
    return (json(res, 200, { ok: true }), true);
  }
  if (path === "/__mock/reviews/seed") {
    const product_id = String(body.product_id);
    // Seeding again replaces the product's seeded rows (they have no customer).
    reviews = reviews.filter((r) => r.product_id !== product_id || r.customer);
    questions = questions.filter((q) => q.product_id !== product_id || q.customer);
    const base = { product_id, customer: null, created_at: now };
    for (const r of (body.reviews ?? []) as Json[]) {
      reviews.unshift({
        ...base,
        id: `prev_${++seq}`,
        author: (r.author as string | undefined) ?? null,
        rating: Number(r.rating),
        title: (r.title as string | undefined) ?? null,
        text: String(r.text),
        status: "approved",
        reply: r.reply ? { text: String(r.reply), at: now } : null,
        updated_at: now,
      });
    }
    for (const q of (body.questions ?? []) as Json[]) {
      questions.unshift({
        ...base,
        id: `pques_${++seq}`,
        author: (q.author as string | undefined) ?? null,
        question: String(q.question),
        status: "published",
        answer: String(q.answer),
        answered_at: now,
        answered_by: (q.answered_by as string | undefined) ?? null,
        faq: q.faq === true,
      });
    }
    return (json(res, 200, { ok: true }), true);
  }
  if (path === "/__mock/reviews/approve") {
    for (const r of reviews) {
      if (r.product_id !== body.product_id || r.status !== "pending") continue;
      r.status = "approved";
      r.reply = body.reply ? { text: String(body.reply), at: now } : null;
    }
    return (json(res, 200, { ok: true }), true);
  }
  if (path === "/__mock/questions/answer") {
    for (const q of questions) {
      if (q.product_id !== body.product_id || q.status !== "pending") continue;
      q.status = "published";
      q.answer = String(body.answer);
      q.answered_at = now;
    }
    return (json(res, 200, { ok: true }), true);
  }
  return false;
}

/** Handles a reviews or questions route; resolves false for any other path. */
export async function handleReviews(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const path = url.pathname;
  if (path.startsWith("/__mock/reviews") || path.startsWith("/__mock/questions")) {
    return hooks(req, res, path);
  }
  const match = /^\/store\/products\/([^/]+)\/(reviews|reviews\/mine|questions)$/.exec(path);
  if (!match) return false;
  const [, productId, kind] = match as unknown as [string, string, string];
  const customer = customerFor(req);

  if (req.method === "GET" && kind === "reviews/mine") {
    if (!customer) return refuse(res, 401, "unauthorized", "Unauthorized");
    const own = reviews.find((r) => r.product_id === productId && r.customer === customer.id);
    return (
      json(res, 200, {
        can_review: delivered.has(`${customer.id}:${productId}`),
        review: own ? { ...reviewView(own), status: own.status } : null,
      }),
      true
    );
  }
  if (req.method === "GET") {
    const p = page(url);
    if (!p) return refuse(res, 400, "invalid_data", "limit: 1–50; offset: 0 or more");
    if (kind === "reviews") {
      const rows = reviews.filter((r) => r.product_id === productId && r.status === "approved");
      json(res, 200, {
        reviews: rows.slice(p.offset, p.offset + p.limit).map(reviewView),
        count: rows.length,
        ...p,
        summary: summary(productId),
      });
    } else {
      // `faq=1`: only the ones staff marked for the product FAQ.
      const faqOnly = url.searchParams.get("faq") === "1";
      const rows = questions.filter(
        (q) => q.product_id === productId && q.status === "published" && (!faqOnly || q.faq),
      );
      json(res, 200, {
        questions: rows.slice(p.offset, p.offset + p.limit).map(questionView),
        count: rows.length,
        ...p,
      });
    }
    return true;
  }
  if (req.method !== "POST" || kind === "reviews/mine") return false;

  if (!customer) return refuse(res, 401, "unauthorized", "Unauthorized");
  const body = await readBody(req);
  const now = new Date().toISOString();
  if (kind === "questions") {
    const question = textOf(body.question, 10, 500);
    if (!strictKeys(body, ["question"]) || !question) {
      return refuse(res, 400, "invalid_data", "Invalid request");
    }
    if (!products.some((p) => p.id === productId)) {
      return refuse(res, 404, "not_found", "Product not found");
    }
    questions.unshift({
      id: `pques_${++seq}`,
      product_id: productId,
      customer: customer.id,
      author: publicName(customer),
      question,
      status: "pending",
      answer: null,
      answered_at: null,
      answered_by: null,
      faq: false,
      created_at: now,
    });
    return (json(res, 201, { ok: true }), true);
  }
  const text = textOf(body.text, 10, 2000);
  const rating = body.rating;
  const title = body.title === undefined ? "" : textOf(body.title, 0, 100);
  const valid =
    strictKeys(body, ["rating", "title", "text"]) &&
    text !== null &&
    title !== null &&
    typeof rating === "number" &&
    Number.isInteger(rating) &&
    rating >= 1 &&
    rating <= 5;
  if (!valid) return refuse(res, 400, "invalid_data", "Invalid request");
  if (!delivered.has(`${customer.id}:${productId}`)) {
    return refuse(res, 403, "forbidden", "Only customers who received this product can review it.");
  }
  const change = {
    rating,
    title: title || null,
    text,
    author: publicName(customer),
    status: "pending" as const,
    reply: null,
    updated_at: now,
  };
  let row = reviews.find((r) => r.product_id === productId && r.customer === customer.id);
  const created = !row;
  if (row) Object.assign(row, change);
  else {
    row = {
      id: `prev_${++seq}`,
      product_id: productId,
      customer: customer.id,
      created_at: now,
      ...change,
    };
    reviews.unshift(row);
  }
  json(res, created ? 201 : 200, { review: { ...reviewView(row), status: row.status } });
  return true;
}
