import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api-state.ts";
import {
  answerChange,
  answerForm,
  bulkBody,
  listPath,
  parseParams,
  removeWrite,
  reviewError,
  reviewRights,
  reviewWrite,
  shownAs,
  stillTicked,
  toSearch,
  withHeld,
  type AnswerNames,
  type Question,
} from "../src/lib/reviews.ts";

const params = (qs: string) => parseParams(new URLSearchParams(qs));
const names: AnswerNames = { shop: { en: "Test Shop" }, staff: "Nadia Karim" };
const question = (over: Partial<Question> = {}): Question => ({
  id: "pques_1",
  product_id: "prod_1",
  product_title: "Dome camera",
  author_name: "Imran H.",
  question: "Can it record sound?",
  status: "pending",
  answer: null,
  answered_by: null,
  show_in_faq: false,
  created_at: "2027-01-01T06:00:00.000Z",
  updated_at: "2027-01-01T06:00:00.000Z",
  ...over,
});

describe("the address", () => {
  it("round-trips tab, kind and page, and drops what it does not know", () => {
    expect(params("")).toEqual({ tab: "pending", kind: "reviews", page: 1 });
    expect(params("tab=reported&kind=x&page=-2")).toEqual(params(""));
    for (const qs of ["", "tab=unanswered", "tab=published&kind=questions&page=3", "tab=blocked"]) {
      expect(toSearch(params(qs))).toBe(qs);
    }
    // A kind means nothing on a tab of one kind.
    expect(toSearch(params("tab=unanswered&kind=questions"))).toBe("tab=unanswered");
  });
});

describe("listPath", () => {
  it("asks each tab's list, a page of 20, with the search", () => {
    expect(listPath(params(""))).toBe("/admin/reviews?limit=20&offset=0&status=pending");
    expect(listPath(params("tab=unanswered"), "sound & light")).toBe(
      "/admin/questions?limit=20&offset=0&status=pending&q=sound+%26+light",
    );
    expect(listPath(params("tab=published&page=2"))).toContain("offset=20&status=approved");
    expect(listPath(params("tab=published&kind=questions"))).toContain("status=published");
    // What the old admin rejected can be found, and approved after all.
    expect(listPath(params("tab=hidden"))).toContain("status=hidden%2Crejected");
    expect(listPath(params("tab=blocked"), "x")).toBe("/admin/review-blocks?limit=20&offset=0");
  });
});

describe("what an action sends", () => {
  const row = { id: "prev_1", updated_at: "2027-01-01T06:00:00.000Z" };
  it("always carries the version of the row on the screen", () => {
    expect(reviewWrite(row, { status: "hidden" }).body).toEqual({
      status: "hidden",
      expected_version: row.updated_at,
    });
    expect(removeWrite("reviews", row)).toEqual({
      path: "/admin/reviews/prev_1?expected_version=2027-01-01T06%3A00%3A00.000Z",
      method: "DELETE",
    });
    expect(bulkBody([row])).toEqual({
      ids: ["prev_1"],
      expected_versions: { prev_1: row.updated_at },
    });
  });

  it("unticks a review that changed after it was ticked", () => {
    const ticked = new Map([
      ["prev_1", row.updated_at],
      ["prev_2", "old"],
      ["prev_gone", "x"],
    ]);
    const now = [row, { id: "prev_2", updated_at: "new" }, { id: "prev_3", updated_at: "y" }];
    expect(stillTicked(ticked, now)).toEqual([row]);
  });
});

describe("withHeld", () => {
  it("keeps a card with unsaved text in its place when it leaves the list", () => {
    const row = (id: string) => ({ id });
    const ids = (now: string, before: string[]) =>
      withHeld([...now].map(row), [{ row: row("b"), before }])
        .map((s) => s.row.id + (s.gone ? "*" : ""))
        .join("");
    expect(ids("acd", ["a"])).toBe("ab*cd");
    expect(ids("abcd", ["a"])).toBe("abcd");
    // The card above it left as well; a newer one came.
    expect(ids("cd", ["a"])).toBe("b*cd");
    expect(ids("nacd", ["a"])).toBe("nab*cd");
  });
});

describe("the answer form", () => {
  it("publishes a new answer as the shop, or under the person's own name", () => {
    const q = question();
    const form = { ...answerForm(q), text: "  Yes, with a built-in mic. " };
    expect(answerChange(q, answerForm(q), names)).toBeNull();
    expect(answerChange(q, form, names)).toEqual({
      status: "published",
      answer: "Yes, with a built-in mic.",
      answer_as: "shop",
    });
    expect(answerChange(q, { ...form, as: "staff", faq: true }, names)).toEqual({
      status: "published",
      answer: "Yes, with a built-in mic.",
      answer_as: "staff",
      show_in_faq: true,
    });
    expect(shownAs(q, form, names)).toBeNull();
    expect(shownAs(q, { ...form, as: "staff" }, names)).toBe("Nadia Karim");
    // No name that can be shown, or too long: nothing is sent.
    expect(answerChange(q, { ...form, as: "staff" }, { ...names, staff: null })).toBeNull();
    expect(answerChange(q, { ...form, text: "x".repeat(2001) }, names)).toBeNull();
  });

  it("shows a hidden answer again as it is, with the colleague's name", () => {
    const q = question({ status: "hidden", answer: "Yes.", answered_by: "Rafi Hasan" });
    expect(answerChange(q, answerForm(q), names)).toEqual({ status: "published" });
    expect(shownAs(q, answerForm(q), names)).toBe("Rafi Hasan");
  });

  it("never leaves a colleague's name on text they did not write", () => {
    const q = question({ status: "published", answer: "Yes.", answered_by: "Rafi Hasan" });
    expect(answerChange(q, answerForm(q), names)).toBeNull();
    const form = { ...answerForm(q), text: "Yes, in MP4." };
    expect(answerChange(q, form, names)).toEqual({ answer: "Yes, in MP4.", answer_as: "shop" });
    expect(shownAs(q, form, names)).toBeNull();
  });

  it("keeps the person's own name on their own answer, and can change only the FAQ", () => {
    const q = question({ status: "published", answer: "Yes.", answered_by: "Nadia Karim" });
    expect(answerChange(q, { ...answerForm(q), text: "No." }, names)).toEqual({
      answer: "No.",
      answer_as: "staff",
    });
    expect(answerChange(q, { ...answerForm(q), faq: true }, names)).toEqual({ show_in_faq: true });
    expect(answerChange(q, { ...answerForm(q), as: "shop" }, names)).toEqual({
      answer: "Yes.",
      answer_as: "shop",
    });
  });
});

describe("rights and refusals", () => {
  it("draws Delete with content.publish and Block with customers.view", () => {
    expect(reviewRights(["reviews.moderate"])).toEqual({
      remove: false,
      block: false,
      product: false,
      settings: false,
    });
    expect(reviewRights(["content.publish", "customers.view"])).toMatchObject({
      remove: true,
      block: true,
    });
  });

  it("tells a change meanwhile from other refusals", () => {
    expect(reviewError(new ApiError(409, null, "review_changed"))).toBe("changed");
    expect(reviewError(new ApiError(404))).toBe("gone");
    expect(reviewError(new ApiError(401))).toBe("session");
    expect(reviewError(new ApiError(403))).toBe("forbidden");
    expect(reviewError(new ApiError(400))).toBe("invalid");
    for (const err of [new ApiError(503), new ApiError(409), new Error("x")]) {
      expect(reviewError(err)).toBe("unavailable");
    }
  });
});
