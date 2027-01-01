import { ApiError } from "./api-state.ts";

/**
 * Reviews & Q&A (issue 427, A11 145:1163) on the routes of the old admin's Reviews & questions
 * page: what each tab asks the API for, and what each action sends. Who may do what, and what a
 * change does, is decided and audited there.
 *
 * Every action sends the `updated_at` of the row as it is on the screen (`expected_version`): one a
 * colleague or the author changed since is refused (409 `review_changed`), nothing written.
 */

export type Author = {
  author_name: string | null;
  /** The name shown here is an email, a phone or an id: customers do not see it (issue 1736). */
  author_hidden?: boolean;
  author_blocked?: boolean;
};
type Product = { product_id: string; product_title: string | null };

export type Review = Author &
  Product & {
    id: string;
    rating: number;
    title: string | null;
    text: string;
    status: "pending" | "approved" | "rejected" | "hidden";
    reply: string | null;
    created_at: string;
    updated_at: string;
  };

export type Question = Author &
  Product & {
    id: string;
    question: string;
    status: "pending" | "published" | "rejected" | "hidden";
    answer: string | null;
    /** The staff name customers see with the answer; null = the shop. */
    answered_by: string | null;
    show_in_faq: boolean;
    created_at: string;
    updated_at: string;
  };

/** The name an answer saved now would get; `staff` null = this person has none that can be shown. */
export type AnswerNames = { shop: { en: string }; staff: string | null };

export type Block = {
  id: string;
  customer_id: string;
  customer_name: string | null;
  created_at: string;
};

export type Listed = {
  reviews?: Review[];
  questions?: Question[];
  blocks?: Block[];
  count: number;
  answer_names?: AnswerNames;
};

/** The API's limits. */
export const BULK_MAX = 10;
export const STAFF_TEXT_MAX = 2000;
export const PAGE_SIZE = 20;

export const TABS = ["pending", "unanswered", "published", "hidden", "blocked"] as const;
export type Tab = (typeof TABS)[number];
export type Kind = "reviews" | "questions";

export type ListParams = { tab: Tab; kind: Kind; page: number };

/**
 * Tab, kind and page from the address; anything unknown is the default. What is searched for stays
 * out of it, as on Customers: it can be a person's name.
 */
export function parseParams(search: URLSearchParams): ListParams {
  const tab = search.get("tab") as Tab;
  const page = Number(search.get("page"));
  return {
    tab: TABS.includes(tab) ? tab : "pending",
    kind: search.get("kind") === "questions" ? "questions" : "reviews",
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  };
}

export function toSearch(p: ListParams): string {
  const out = new URLSearchParams();
  if (p.tab !== "pending") out.set("tab", p.tab);
  if (hasKinds(p.tab) && p.kind === "questions") out.set("kind", p.kind);
  if (p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

/** These two tabs hold reviews and questions, one kind at a time. */
export const hasKinds = (tab: Tab) => tab === "published" || tab === "hidden";

/** What the tab lists: the pending tab reviews, the unanswered one questions. */
export function kindOf(p: Pick<ListParams, "tab" | "kind">): Kind | "blocks" {
  if (p.tab === "blocked") return "blocks";
  if (p.tab === "pending") return "reviews";
  if (p.tab === "unanswered") return "questions";
  return p.kind;
}

/** What the old admin rejected is off the page too, so it is under Hidden. */
const STATUS: Record<Kind, Record<Exclude<Tab, "blocked">, string>> = {
  reviews: {
    pending: "pending",
    unanswered: "pending",
    published: "approved",
    hidden: "hidden,rejected",
  },
  questions: {
    pending: "pending",
    unanswered: "pending",
    published: "published",
    hidden: "hidden,rejected",
  },
};

export function listPath(
  p: ListParams,
  q = "",
  limit: number = PAGE_SIZE,
): `/admin/${"reviews" | "questions" | "review-blocks"}?${string}` {
  const kind = kindOf(p);
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String((p.page - 1) * PAGE_SIZE),
  });
  if (kind === "blocks") return `/admin/review-blocks?${query.toString()}`;
  query.set("status", STATUS[kind][p.tab as Exclude<Tab, "blocked">]);
  if (q) query.set("q", q);
  return `/admin/${kind}?${query.toString()}`;
}

export const pageCount = (count: number) => Math.max(1, Math.ceil(count / PAGE_SIZE));

/** What a role may do beside `reviews.moderate`. Only what is drawn: the route table decides. */
export function reviewRights(permissions: readonly string[]) {
  const can = (right: string) => permissions.includes(right);
  return {
    remove: can("content.publish"),
    /** Blocking acts on a customer's account, and the blocked list names it. */
    block: can("customers.view"),
    product: can("catalogue.view"),
    settings: can("theme.view"),
  };
}
export type ReviewRights = ReturnType<typeof reviewRights>;

// --- what an action sends ---

export type Write = {
  path: `/admin/${string}`;
  method: "POST" | "DELETE";
  body?: Record<string, unknown>;
};

type Versioned = { id: string; updated_at: string };

export const reviewWrite = (
  r: Versioned,
  change: { status?: "approved" | "hidden"; reply?: string | null },
): Write => ({
  path: `/admin/reviews/${r.id}`,
  method: "POST",
  body: { ...change, expected_version: r.updated_at },
});

export const questionWrite = (q: Versioned, change: AnswerChange): Write => ({
  path: `/admin/questions/${q.id}`,
  method: "POST",
  body: { ...change, expected_version: q.updated_at },
});

/** A DELETE has no body, so its version goes in the address. */
export const removeWrite = (kind: Kind, row: Versioned): Write => ({
  path: `/admin/${kind}/${row.id}?${new URLSearchParams({ expected_version: row.updated_at })}`,
  method: "DELETE",
});

export const blockWrite = (kind: Kind, id: string): Write => ({
  path: "/admin/review-blocks",
  method: "POST",
  body: { [kind === "reviews" ? "review_id" : "question_id"]: id },
});

export const unblockWrite = (id: string): Write => ({
  path: `/admin/review-blocks/${id}`,
  method: "DELETE",
});

/** The ticked reviews, each with its version when it was ticked. */
export type Ticked = ReadonlyMap<string, string>;

/**
 * The ticked reviews that are still on the screen as they were when they were ticked: one whose
 * text changed since has to be read, and ticked, again.
 */
export const stillTicked = (ticked: Ticked, rows: readonly Versioned[]): Versioned[] =>
  rows.filter((r) => ticked.get(r.id) === r.updated_at);

export const bulkBody = (rows: readonly Versioned[]) => ({
  ids: rows.map((r) => r.id),
  expected_versions: Object.fromEntries(rows.map((r) => [r.id, r.updated_at])),
});

export type BulkAnswer = {
  approved: number;
  results: { id: string; ok: boolean; code?: string }[];
};

/** Unsaved text of a row, and the ids of the rows before it when it was begun. */
export type Held<Row> = { row: Row; before: readonly string[] };

/**
 * The rows to draw: the list's, and in their old place those with unsaved text that left it
 * meanwhile (`gone`): what was typed is not lost with the card, and does not jump away.
 */
export function withHeld<Row extends { id: string }>(
  rows: readonly Row[],
  held: readonly Held<Row>[],
): { row: Row; gone: boolean }[] {
  const shown = rows.map((row) => ({ row, gone: false }));
  for (const { row, before } of held) {
    if (shown.some((s) => s.row.id === row.id)) continue;
    const after = shown.findLastIndex((s) => before.includes(s.row.id));
    shown.splice(after + 1, 0, { row, gone: true });
  }
  return shown;
}

// --- the answer form ---

export type AnswerAs = "shop" | "staff";
export type AnswerChange = {
  status?: "published" | "hidden";
  answer?: string;
  answer_as?: AnswerAs;
  show_in_faq?: boolean;
};
/** `as` null = the person did not touch the choice. */
export type AnswerForm = { text: string; as: AnswerAs | null; faq: boolean };

export const answerForm = (q: Question): AnswerForm => ({
  text: q.answer ?? "",
  as: null,
  faq: q.show_in_faq,
});

/** The choice shown: your own name only while it is already on the answer. */
export const answerAs = (q: Question, form: AnswerForm, names: AnswerNames | undefined): AnswerAs =>
  form.as ?? (q.answered_by && q.answered_by === names?.staff ? "staff" : "shop");

/**
 * What saving the form sends, or null when it would change nothing or the text does not fit. A name
 * goes only with an answer its owner sends (the API's rule): a colleague's answer published again as
 * it is keeps their name, and once its text or name is changed it goes out under the one chosen.
 */
export function answerChange(
  q: Question,
  form: AnswerForm,
  names: AnswerNames | undefined,
): AnswerChange | null {
  const answer = form.text.trim();
  if (!answer || answer.length > STAFF_TEXT_MAX) return null;
  const as = answerAs(q, form, names);
  if (as === "staff" && !names?.staff) return null;
  const name = as === "staff" ? names!.staff : null;
  const resend = answer !== (q.answer ?? "") || (form.as !== null && name !== q.answered_by);
  const change: AnswerChange = {
    ...(q.status !== "published" ? { status: "published" } : {}),
    ...(resend ? { answer, answer_as: as } : {}),
    ...(form.faq !== q.show_in_faq ? { show_in_faq: form.faq } : {}),
  };
  return Object.keys(change).length ? change : null;
}

/** The name customers read with the answer once the form is saved; null = the shop. */
export function shownAs(q: Question, form: AnswerForm, names: AnswerNames | undefined) {
  const untouched = form.as === null && form.text.trim() === (q.answer ?? "") && !!q.answer;
  if (untouched) return q.answered_by;
  return answerAs(q, form, names) === "staff" ? (names?.staff ?? null) : null;
}

// --- what a refused action says ---

export type ReviewError = "session" | "changed" | "gone" | "forbidden" | "invalid" | "unavailable";

/** The API's own message is never shown (api-state.ts). */
export function reviewError(err: unknown): ReviewError {
  if (!(err instanceof ApiError)) return "unavailable";
  if (err.status === 401) return "session";
  if (err.status === 409 && err.code === "review_changed") return "changed";
  if (err.status === 404) return "gone";
  if (err.status === 403) return "forbidden";
  if (err.status === 400) return "invalid";
  return "unavailable";
}
