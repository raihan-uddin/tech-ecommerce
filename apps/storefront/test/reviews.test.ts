import { describe, expect, it } from "vitest";
import {
  barPercent,
  initial,
  isProductId,
  NO_REVIEWS,
  parseQuestion,
  parseReview,
  ratedSummary,
  reviewJsonLd,
  type ReviewPage,
} from "../src/lib/reviews.ts";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const page: ReviewPage = {
  reviews: [
    {
      id: "prev_1",
      rating: 5,
      title: "Great at night",
      text: "Colour picture at night is excellent.",
      author: "Tanvir A.",
      verified_purchase: true,
      created_at: "2026-11-12T08:00:00.000Z",
      reply: null,
    },
    {
      id: "prev_2",
      rating: 4,
      title: null,
      text: "<b>Clear</b> video, see https://example.test",
      author: null,
      verified_purchase: true,
      created_at: "2026-11-03T08:00:00.000Z",
      reply: { text: "Thanks", at: null },
    },
  ],
  count: 2,
  summary: { average: 4.5, count: 2, distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 } },
};

describe("parseReview (the backend's strict body: rating, title?, text)", () => {
  it("accepts a rating with text; an empty title is left out", () => {
    expect(parseReview(form({ rating: "4", title: " ", text: "  Works well so far.  " }))).toEqual({
      ok: true,
      body: { rating: 4, text: "Works well so far." },
    });
    expect(
      parseReview(form({ rating: "5", title: "Good", text: "Works well so far." })),
    ).toMatchObject({ body: { title: "Good" } });
  });

  it("refuses a missing or odd rating and text outside 10 to 2,000 characters", () => {
    for (const rating of ["", "0", "6", "4.5", "x"]) {
      expect(parseReview(form({ rating, text: "Works well so far." }))).toEqual({
        ok: false,
        errors: { rating: "rating" },
      });
    }
    expect(parseReview(form({ rating: "3", text: "short" }))).toMatchObject({
      errors: { text: "short" },
    });
    expect(parseReview(form({ rating: "3", text: "x".repeat(2001) }))).toMatchObject({
      errors: { text: "long" },
    });
    expect(
      parseReview(form({ rating: "3", title: "t".repeat(101), text: "Works well so far." })),
    ).toMatchObject({ errors: { title: "long" } });
  });
});

describe("parseQuestion (10 to 500 characters)", () => {
  it("trims, and refuses short or long questions", () => {
    expect(parseQuestion(form({ question: " Does it have audio? " }))).toEqual({
      ok: true,
      body: { question: "Does it have audio?" },
    });
    expect(parseQuestion(form({ question: "Audio?" }))).toMatchObject({
      errors: { question: "short" },
    });
    expect(parseQuestion(form({ question: "q".repeat(501) }))).toMatchObject({
      errors: { question: "long" },
    });
  });
});

describe("review helpers", () => {
  it("bar width is the star's share of approved reviews", () => {
    expect(barPercent(page.summary, 5)).toBe(50);
    expect(barPercent(page.summary, 1)).toBe(0);
    expect(barPercent(NO_REVIEWS.summary, 5)).toBe(0);
  });

  it("avatar letter comes from the public name", () => {
    expect(initial("tanvir A.")).toBe("T");
    expect(initial("রহিম উ.")).toBe("র");
    expect(initial(null)).toBe("?");
    expect(initial("  ")).toBe("?");
  });

  it("only plain product ids reach a backend URL", () => {
    expect(isProductId("prod_01JABC")).toBe(true);
    for (const bad of ["", "../x", "prod 1", "a/b", "x".repeat(65), 5, null]) {
      expect(isProductId(bad)).toBe(false);
    }
  });
});

describe("reviewJsonLd (schema.org AggregateRating and Review)", () => {
  it("is empty without approved reviews: no rating is ever claimed", () => {
    expect(reviewJsonLd(NO_REVIEWS)).toEqual({});
    expect(reviewJsonLd({ ...page, summary: { ...page.summary, count: 0 } })).toEqual({});
  });

  it("carries the average, the count and each shown review as plain text", () => {
    const ld = reviewJsonLd(page);
    expect(ld.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: 4.5,
      reviewCount: 2,
      bestRating: 5,
      worstRating: 1,
    });
    expect(ld.review).toEqual([
      {
        "@type": "Review",
        reviewRating: { "@type": "Rating", ratingValue: 5, bestRating: 5, worstRating: 1 },
        author: { "@type": "Person", name: "Tanvir A." },
        datePublished: "2026-11-12",
        name: "Great at night",
        reviewBody: "Colour picture at night is excellent.",
      },
      {
        "@type": "Review",
        reviewRating: { "@type": "Rating", ratingValue: 4, bestRating: 5, worstRating: 1 },
        author: { "@type": "Person", name: "Customer" },
        datePublished: "2026-11-03",
        reviewBody: "<b>Clear</b> video, see https://example.test",
      },
    ]);
  });
});

describe("ratedSummary (quick view stars, issue 849)", () => {
  it("only with an average and at least one review", () => {
    expect(ratedSummary({ average: 4.5, count: 2, distribution: {} })).toEqual({
      average: 4.5,
      count: 2,
    });
    expect(ratedSummary({ average: null, count: 0, distribution: {} })).toBeNull();
    expect(ratedSummary({ average: 4, count: 0, distribution: {} })).toBeNull();
    expect(ratedSummary(undefined)).toBeNull();
  });
});
