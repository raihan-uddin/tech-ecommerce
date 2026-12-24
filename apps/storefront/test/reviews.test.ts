import { describe, expect, it } from "vitest";
import {
  barPercent,
  initial,
  isProductId,
  NO_REVIEWS,
  parseQuestion,
  parseReview,
  productFaq,
  productFaqJsonLd,
  type Question,
  ratedSummary,
  reviewJsonLd,
  withPublicNames,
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

describe("withPublicNames (issue 1736 follow-up)", () => {
  const named = (author: string | null) => ({ ...page.reviews[0]!, author });

  it("hides an email, a phone or an id, keeps a name, and changes nothing else", () => {
    const rows = ["buyer@example.test", "+880 1711 000100", "০১৭১১০০০১০০", "Tanvir A."].map(named);
    expect(withPublicNames(rows)).toEqual([null, null, null, "Tanvir A."].map(named));
    expect(withPublicNames([named(null)])[0]).not.toHaveProperty("answered_by");
    const question = { author: "01711000100", answered_by: "staff@example.test" };
    expect(withPublicNames([question])).toEqual([{ author: null, answered_by: null }]);
  });

  it("JSON-LD then names a neutral customer in the page's language", () => {
    const reviews = withPublicNames([named("buyer@example.test")]);
    expect(reviewJsonLd({ ...page, reviews }, "ক্রেতা").review).toMatchObject([
      { author: { "@type": "Person", name: "ক্রেতা" } },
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

describe("product FAQ (issue 327)", () => {
  const question = (over: Partial<Question>): Question => ({
    id: "pques_1",
    question: "Does it work with a Dahua NVR?",
    author: "Salma K.",
    created_at: "2026-12-01T08:00:00.000Z",
    answer: "Yes, over ONVIF.",
    answered_at: "2026-12-02T08:00:00.000Z",
    ...over,
  });

  it("rows carry the question, the answer and who answered: the staff name, else the shop", () => {
    const rows = productFaq(
      [
        question({ answered_by: "Tania Rahman" }),
        question({ id: "pques_2", answered_by: null }),
        question({ id: "pques_3", answered_by: "  " }),
        question({ id: "pques_4" }),
      ],
      "Demo Store",
    );
    expect(rows.map((r) => [r.id, r.answeredBy, r.byStaff])).toEqual([
      ["pques_1", "Tania Rahman", true],
      ["pques_2", "Demo Store", false],
      ["pques_3", "Demo Store", false],
      ["pques_4", "Demo Store", false],
    ]);
    expect(rows[0]).toMatchObject({
      question: "Does it work with a Dahua NVR?",
      answer: "Yes, over ONVIF.",
    });
  });

  it("an email or user id as the saved name reads as the shop, in the rows and in FAQPage (issue 1736)", () => {
    const rows = productFaq(
      ["staff@example.test", "Tania (staff@example.test)", "user_01JABCDEFGHJKMNPQRSTVWXYZ0"].map(
        (answered_by, i) => question({ id: `q${i}`, answered_by }),
      ),
      "স্যাম্পল স্টোর",
    );
    expect(rows.map((r) => [r.answeredBy, r.byStaff])).toEqual(
      Array(3).fill(["স্যাম্পল স্টোর", false]),
    );
    expect(JSON.stringify(productFaqJsonLd(rows))).not.toMatch(/@example|user_|Person/);
  });

  it("leaves out a row without a question or an answer, and stops at 20", () => {
    const rows = productFaq(
      [
        question({ id: "a", answer: "   " }),
        question({ id: "b", question: "" }),
        question({ id: "c", answer: null as unknown as string }),
        question({ id: "d" }),
      ],
      "Demo Store",
    );
    expect(rows.map((r) => r.id)).toEqual(["d"]);
    const many = Array.from({ length: 30 }, (_, i) => question({ id: `q${i}` }));
    expect(productFaq(many, "Demo Store")).toHaveLength(20);
  });

  it("no rows, no markup", () => {
    expect(productFaqJsonLd([])).toBeNull();
    expect(productFaqJsonLd(productFaq([], "Demo Store"))).toBeNull();
  });

  it("FAQPage says exactly what the rows show, and nothing about the customer or staff account", () => {
    const rows = productFaq(
      [
        question({ answered_by: "Tania Rahman" }),
        question({ id: "pques_2", question: "Is the adapter in the box?", answer: "Yes." }),
      ],
      "Demo Store",
    );
    const ld = productFaqJsonLd(rows);
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Does it work with a Dahua NVR?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes, over ONVIF.",
            author: { "@type": "Person", name: "Tania Rahman" },
          },
        },
        {
          "@type": "Question",
          name: "Is the adapter in the box?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes.",
            author: { "@type": "Organization", name: "Demo Store" },
          },
        },
      ],
    });
    // The asker's name and the ids are not part of the FAQ.
    expect(JSON.stringify(ld)).not.toMatch(/Salma|pques_/);
  });

  it("markup in a question or answer stays text, and cannot close the script element once written", () => {
    const attack = "</script><script>alert(1)</script>";
    const rows = productFaq([question({ question: `Is it ${attack} safe?`, answer: attack })], "S");
    const ld = productFaqJsonLd(rows)!;
    const entity = (ld.mainEntity as { name: string; acceptedAnswer: { text: string } }[])[0]!;
    expect(entity.name).toBe(`Is it ${attack} safe?`);
    expect(entity.acceptedAnswer.text).toBe(attack);
    // As the product page writes every JSON-LD block: "<" escaped.
    const written = JSON.stringify(ld).replace(/</g, "\\u003c");
    expect(written).not.toContain("<");
    expect(written.toLowerCase()).not.toContain("</script");
    expect(JSON.parse(written)).toEqual(ld);
  });
});
