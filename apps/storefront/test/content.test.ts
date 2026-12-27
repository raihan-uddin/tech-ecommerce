import { readFileSync } from "node:fs";
import { listClients } from "@technova/clients";
import { marked } from "marked";
import { describe, expect, it } from "vitest";
import {
  contentIndexable,
  escapeMarkdown,
  fillMarkdown,
  fillText,
  numberPolicySections,
  parseContentDoc,
  parseFaq,
  splitPolicy,
  withoutTitle,
} from "../src/lib/content-doc.ts";
import { pageMarked } from "../src/lib/markdown.ts";
import { faqPageJsonLd } from "../src/lib/structured-data.ts";
import { jsonLdProblems } from "./jsonld-rules.ts";
import { loadContent } from "../src/lib/site-load.ts";

const PAGES = [
  "about",
  "contact",
  "delivery",
  "how-to-buy",
  "warranty",
  "terms",
  "privacy",
  "track-order",
  "help",
  "faq",
];

describe("parseContentDoc", () => {
  it("reads the front matter and body", () => {
    const doc = parseContentDoc(
      '---\ntitle: About us\nslug: about\nstatus: draft\nseo_title: "About | {{business.tradingName}}"\n---\n\n# About us\n',
      "about.en.md",
    );
    expect(doc).toEqual({
      title: "About us",
      status: "draft",
      seoTitle: "About | {{business.tradingName}}",
      body: "# About us",
    });
  });

  it("rejects a file without front matter or title", () => {
    expect(() => parseContentDoc("# Hi", "x.en.md")).toThrow(/front matter/);
    expect(() => parseContentDoc("---\nslug: x\n---\nHi", "x.en.md")).toThrow(/title/);
  });
});

describe("splitPolicy", () => {
  it("lifts the caption and the summary, and leaves other pages unchanged", () => {
    const parts = splitPolicy(
      "# Privacy policy\n\n## In short\n\n- We do not sell your information.\n- Analytics cookies need a yes.\n\n## What we collect\n\nName.\n\nLast updated: 4 December 2026\n",
    );
    expect(parts.updated).toBe("Last updated: 4 December 2026");
    expect(parts.summaryTitle).toBe("In short");
    expect(parts.summary).toEqual([
      "We do not sell your information.",
      "Analytics cookies need a yes.",
    ]);
    expect(parts.body).toBe("## What we collect\n\nName.");
  });

  it("reads the Bangla heading and caption", () => {
    const parts = splitPolicy(
      "# গোপনীয়তা নীতি\n\n## সংক্ষেপে\n\n- আমরা তথ্য বিক্রি করি না।\n\nসর্বশেষ আপডেট: 4 ডিসেম্বর 2026\n",
    );
    expect(parts.summaryTitle).toBe("সংক্ষেপে");
    expect(parts.summary).toEqual(["আমরা তথ্য বিক্রি করি না।"]);
    expect(parts.updated).toBe("সর্বশেষ আপডেট: 4 ডিসেম্বর 2026");
    expect(parts.body).toBe("");
  });

  it("returns a page with neither section unchanged", () => {
    const body = "# About us\n\nA shop.\n";
    expect(splitPolicy(body).body).toBe(body.trim());
    expect(splitPolicy(body).summary).toEqual([]);
    expect(splitPolicy(body).updated).toBeUndefined();
  });
});

describe("placeholders", () => {
  it("fills text, or gives undefined when a value is missing", () => {
    expect(fillText("Call {{contact.hotline}}", { "contact.hotline": "01700" })).toBe("Call 01700");
    expect(fillText("Call {{contact.hotline}}", { "contact.hotline": " " })).toBeUndefined();
  });

  it("drops only the lines whose setting is empty", () => {
    const md = "## Phone\n- Hotline: {{contact.hotline}}\n- TIN: {{legal.tin}}\nEnd";
    expect(fillMarkdown(md, { "contact.hotline": "01700" })).toBe(
      "## Phone\n- Hotline: 01700\nEnd",
    );
  });

  it("escapes setting values: no HTML, links or emphasis from admin input", () => {
    const html = marked.parse(
      fillMarkdown("Shop: {{address.full}}", {
        "address.full": "<img src=x onerror=alert(1)> [x](javascript:alert(1)) *a_b*",
      }),
      { async: false },
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a");
    expect(html).not.toContain("<em>");
    expect(html).toContain("&lt;img");
  });

  it("keeps a map URL with a query string working as a link target", () => {
    const html = marked.parse(
      fillMarkdown("[Get directions]({{address.mapUrl}})", {
        "address.mapUrl": "https://maps.google.com/?q=a&b=(c)",
      }),
      { async: false },
    );
    expect(html).toContain('href="https://maps.google.com/?q=a&amp;b=(c)"');
    expect(escapeMarkdown("a_b")).toBe("a\\_b");
  });
});

describe("withoutTitle (pages that print their own h1: about, contact)", () => {
  it("drops only the `# Title` line and keeps every other line", () => {
    const body = "# About us\n\nIntro text.\n\n## Why\n\n- One\n- Two\n\nTrade licence: 1";
    expect(withoutTitle(body)).toBe("Intro text.\n\n## Why\n\n- One\n- Two\n\nTrade licence: 1");
  });

  it("leaves a body with no title, and later headings, alone", () => {
    expect(withoutTitle("Intro.\n\n# Not the title\n\n## Section")).toBe(
      "Intro.\n\n# Not the title\n\n## Section",
    );
    expect(withoutTitle("## Section\n\nText")).toBe("## Section\n\nText");
    expect(withoutTitle("# Only a title")).toBe("");
  });

  it("every client's about and contact text survives in full", () => {
    for (const client of listClients()) {
      const set = loadContent(client);
      for (const slug of ["about", "contact"]) {
        for (const doc of Object.values(set[slug] ?? {})) {
          const rest = withoutTitle(doc!.body);
          expect(rest).not.toMatch(/^#\s/);
          expect(doc!.body.endsWith(rest)).toBe(true);
          expect(doc!.body.split("\n").length - rest.split("\n").length).toBeLessThanOrEqual(2);
        }
      }
    }
  });
});

describe("loadContent (clients/<id>/content)", () => {
  it("the return form repeats the unboxing-video condition exactly where the policy page has it", () => {
    for (const id of listClients()) {
      const page = loadContent(id).warranty;
      if (!page) continue;
      const asks = /unboxing video/i.test(page.en?.body ?? "");
      expect([id, page.en?.returnFormNote ?? ""]).toEqual([
        id,
        asks ? expect.stringMatching(/unboxing video/i) : "",
      ]);
      expect([id, !!page.bn?.returnFormNote]).toEqual([id, asks && !!page.bn]);
    }
  });

  it("a client with content has every launch page in English and Bangla", () => {
    const withContent = listClients().filter((id) => Object.keys(loadContent(id)).length > 0);
    expect(withContent.length).toBeGreaterThan(0);
    for (const id of withContent) {
      const set = loadContent(id);
      for (const page of PAGES) {
        expect(set[page]?.en?.title, `${id}/${page}.en.md`).toBeTruthy();
        expect(set[page]?.bn?.title, `${id}/${page}.bn.md`).toBeTruthy();
      }
    }
  });

  it("every client's pages parse, and a client without the folder has none", () => {
    for (const id of listClients()) expect(() => loadContent(id)).not.toThrow();
    expect(loadContent("no-such-client")).toEqual({});
  });

  it("an approved page has no review note left, and Bangla pages use Latin digits", () => {
    for (const id of listClients()) {
      for (const [slug, locales] of Object.entries(loadContent(id))) {
        for (const [locale, doc] of Object.entries(locales)) {
          const where = `${id}/${slug}.${locale}.md`;
          // Drafts mark open points as "[<client> to confirm …]" / "[<client> নিশ্চিত করবে …]".
          if (doc!.status === "approved")
            expect(doc!.body, where).not.toMatch(/\[[^\]]*(to confirm|নিশ্চিত করবে)/i);
          expect(doc!.body, where).not.toMatch(/[০-৯]/);
        }
      }
    }
  });

  it("every page has a known status, the same in both languages; only approved is indexable", () => {
    // A typo ("aproved") would quietly make the page noindex, so the values are checked.
    for (const id of listClients()) {
      for (const [slug, locales] of Object.entries(loadContent(id))) {
        const statuses = Object.values(locales).map((doc) => doc!.status);
        for (const status of statuses) {
          expect(["approved", "draft", "placeholder"], `${id}/${slug}`).toContain(status);
        }
        expect(new Set(statuses).size, `${id}/${slug}`).toBe(1);
      }
    }
    const doc = (status: string) => ({ title: "T", status, body: "" });
    expect(contentIndexable(doc("approved"))).toBe(true);
    expect(contentIndexable(doc("placeholder"))).toBe(false);
    expect(contentIndexable(doc("draft"))).toBe(false);
  });

  it("the FAQ and How to buy send the shopper to checkout for the payment methods (issue 863)", () => {
    // No gateway name and no fixed count: a method switched on or off in admin must not make them wrong.
    for (const id of listClients()) {
      const set = loadContent(id);
      for (const slug of ["faq", "how-to-buy"]) {
        for (const [locale, line] of [
          ["en", /shown at checkout/],
          ["bn", /চেকআউটে দেখানো হয়/],
        ] as const) {
          const body = set[slug]?.[locale]?.body ?? "";
          const where = `${id}/${slug}.${locale}.md`;
          expect(body, where).toMatch(line);
          expect(body, where).not.toMatch(/bkash|sslcommerz|nagad|two ways|দুইভাবে/i);
        }
      }
    }
  });

  it("pages use placeholders, not typed-in contact details", () => {
    for (const id of listClients()) {
      for (const [slug, locales] of Object.entries(loadContent(id))) {
        for (const doc of Object.values(locales)) {
          // Bangladeshi mobile numbers and e-mail addresses belong in admin settings (#367).
          expect(doc!.body, `${id}/${slug}`).not.toMatch(/\b01\d{3}-?\d{6}\b|[\w.]+@[\w-]+\.\w+/);
        }
      }
    }
  });
});

describe("parseFaq (## topic, ### question)", () => {
  const md = [
    "# FAQ",
    "Intro line.",
    "## Orders",
    "### How?",
    "Click **Buy**.",
    "",
    "- one",
    "### Why call?",
    "To confirm.",
    "## Empty topic",
    "### Dropped?",
    "## Delivery",
    "### Cost?",
  ].join("\n");

  it("splits the intro, topics and questions; the answer runs to the next heading", () => {
    const faq = parseFaq(md);
    expect(faq.intro).toBe("# FAQ\nIntro line.");
    expect(faq.groups.map((g) => g.title)).toEqual(["Orders"]);
    expect(faq.groups[0]!.items).toEqual([
      { question: "How?", answer: "Click **Buy**.\n\n- one" },
      { question: "Why call?", answer: "To confirm." },
    ]);
  });

  it("drops a question whose answer was removed (empty setting), and a topic with none left", () => {
    const filled = fillMarkdown(
      "## T\n### Fee?\nIt costs {{delivery.insideDhaka}}.\n### Ok?\nYes.",
      {},
    );
    expect(parseFaq(filled).groups[0]!.items.map((i) => i.question)).toEqual(["Ok?"]);
    expect(parseFaq("## T\n### Fee?\n").groups).toEqual([]);
  });

  it("questions before any topic go in an untitled group", () => {
    expect(parseFaq("### Q?\nA.").groups).toEqual([
      { title: "", items: [{ question: "Q?", answer: "A." }] },
    ]);
  });
});

describe("FAQ page content", () => {
  const faqs = listClients().flatMap((id) =>
    (["en", "bn"] as const).flatMap((l) => {
      const doc = loadContent(id)["faq"]?.[l];
      return doc ? [{ id, where: `${id}/faq.${l}.md`, l, doc }] : [];
    }),
  );

  it("has questions with answers, in English and Bangla alike", () => {
    expect(faqs.length).toBeGreaterThan(0);
    const counts: Record<string, number> = {};
    for (const { id, where, doc, l } of faqs) {
      const { groups } = parseFaq(doc.body);
      const n = groups.flatMap((g) => g.items).length;
      expect(n, where).toBeGreaterThanOrEqual(10);
      counts[id + l] = n;
      for (const g of groups) {
        expect(g.title, where).toBeTruthy();
        for (const i of g.items) {
          // Headings are plain text; answers avoid tables (not allowed in FAQPage answers).
          expect(i.question, where).not.toMatch(/[*_`[\]{}<>]/);
          expect(i.answer, where).not.toMatch(/^\s*\|/m);
        }
      }
    }
    for (const id of listClients()) {
      if (counts[id + "en"] !== undefined) expect(counts[id + "bn"], id).toBe(counts[id + "en"]);
    }
  });

  it("charges come from placeholders, never typed in", () => {
    for (const { where, doc } of faqs) expect(doc.body, where).not.toMatch(/৳\s?\d/);
  });

  it("builds a FAQPage that passes the JSON-LD rules", () => {
    for (const { where, doc } of faqs) {
      const items = parseFaq(doc.body).groups.flatMap((g) =>
        g.items.map((i) => ({
          question: i.question,
          answerHtml: marked.parse(i.answer, { async: false }),
        })),
      );
      expect(jsonLdProblems(faqPageJsonLd(items)), where).toEqual([]);
    }
  });

  it("the FAQ rule rejects an answer with a disallowed tag", () => {
    expect(
      jsonLdProblems(faqPageJsonLd([{ question: "Q?", answerHtml: "<table><tr></tr></table>" }])),
    ).toEqual([
      "FAQPage.mainEntity[0] answer uses <table>",
      "FAQPage.mainEntity[0] answer uses <tr>",
    ]);
  });
});

describe("heading anchors (issue 1549)", () => {
  it("gives a heading ending in {#id} that id and drops the marker", () => {
    const html = pageMarked.parse("## Refunds {#refund}\n\n## রিফান্ড **নীতি** {#refund}", {
      async: false,
    });
    expect(html).toContain('<h2 id="refund">Refunds</h2>');
    expect(html).toContain('<h2 id="refund">রিফান্ড <strong>নীতি</strong></h2>');
  });

  it("leaves other headings without an id", () => {
    expect(pageMarked.parse("## Warranty", { async: false })).toContain("<h2>Warranty</h2>");
  });

  it("survives the policy numbering", () => {
    const html = pageMarked.parse(numberPolicySections("## Refunds {#refund}"), { async: false });
    expect(html).toContain('<h2 id="refund">1. Refunds</h2>');
  });

  it("every client's warranty page, in both languages, has the #refund section", () => {
    for (const client of listClients()) {
      for (const locale of ["en", "bn"]) {
        const md = readFileSync(
          new URL(`../../../clients/${client}/content/warranty.${locale}.md`, import.meta.url),
          "utf8",
        );
        expect(md, `${client} ${locale}`).toMatch(/^## .+ \{#refund\}$/m);
      }
    }
  });
});
