import { listClients } from "@technova/clients";
import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { escapeMarkdown, fillMarkdown, fillText, parseContentDoc } from "../src/lib/content-doc.ts";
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

describe("loadContent (clients/<id>/content)", () => {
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
