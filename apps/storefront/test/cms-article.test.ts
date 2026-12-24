import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  articleHeadings,
  articleJsonLd,
  articleView,
  articleWithoutBangla,
  internalGuideHref,
  safePublicHref,
} from "../src/lib/cms/article.ts";
import { fixtureCatalogue } from "./fixtures/cms-catalogue.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("article page, issue 522", () => {
  const catalogue = fixtureCatalogue();

  it("allows only http(s) and site paths", () => {
    expect(safePublicHref("javascript:alert(1)")).toBeNull();
    expect(safePublicHref("data:text/html,hi")).toBeNull();
    expect(safePublicHref("//evil.test")).toBeNull();
    expect(safePublicHref("/guides/best-2mp-cameras")).toBe("/guides/best-2mp-cameras");
    expect(safePublicHref("https://example.com/a")).toBe("https://example.com/a");
    expect(
      internalGuideHref({
        fields: {
          linkType: "internal",
          doc: { relationTo: "posts", value: { slug: "nvr-vs-xvr" } },
        },
      }),
    ).toBe("/guides/nvr-vs-xvr");
    const toAuthor = (name: string) =>
      internalGuideHref({
        fields: {
          linkType: "internal",
          doc: { relationTo: "authors", value: { slug: "staff", name } },
        },
      });
    expect(toAuthor("Staff Writer")).toBe("/author/staff");
    // Issue 1736: that author has no page, so a link would be a 404.
    expect(toAuthor("staff@example.test")).toBeNull();
  });

  it("publishes a translated article and hides a missing language", () => {
    const article = articleView(catalogue, "best-2mp-cameras", "en");
    expect(article.kind).toBe("article");
    if (article.kind !== "article") return;
    expect(article.headings.map((heading) => heading.text)).toEqual(["What to check"]);
    expect(article.headings[0]?.level).toBe(2);
    expect(article.faqs).toHaveLength(1);
    expect(article.post.relatedHandles).toEqual(["dahua-ipc2100-2mp"]);
    expect(article.card.minutes).toBeGreaterThan(0);
    expect(articleView(catalogue, "night-vision", "bn").kind).toBe("untranslated");
    expect(articleView(null, "best-2mp-cameras", "en").kind).toBe("off");
    expect(articleView(catalogue, "no-such-guide", "en").kind).toBe("missing");
  });

  it("Bangla site off (issue 1435): /bn goes to English when there is one; Bangla-only stays", () => {
    const en = articleView(catalogue, "best-2mp-cameras", "en");
    const bn = articleView(catalogue, "best-2mp-cameras", "bn");
    if (en.kind !== "article" || bn.kind !== "article") throw new Error("fixture");
    // Both languages: the Bangla page goes to English, the English one links to no /bn.
    expect(articleWithoutBangla(bn, "bn")).toEqual({ redirect: "/guides/best-2mp-cameras" });
    expect(articleWithoutBangla(en, "en")).toMatchObject({ kind: "article", otherLocale: null });
    // English only: its /bn page ("not translated") goes to English too.
    const untranslated = articleView(catalogue, "night-vision", "bn");
    if (untranslated.kind !== "untranslated") throw new Error("fixture");
    expect(articleWithoutBangla(untranslated, "bn")).toEqual({ redirect: "/guides/night-vision" });
    // Bangla only: readable at /bn, and the English page still points to it.
    const bnOnly = { ...bn, otherLocale: null };
    expect(articleWithoutBangla(bnOnly, "bn")).toBe(bnOnly);
    const enPage = { kind: "untranslated" as const, path: "/guides/x", otherLocale: "bn" as const };
    expect(articleWithoutBangla(enPage, "en")).toBe(enPage);
  });

  it("demotes a body h1 and emits BlogPosting", () => {
    const headings = articleHeadings({
      type: "root",
      children: [{ type: "heading", tag: "h1", children: [{ type: "text", text: "Demoted" }] }],
    });
    expect(headings[0]).toMatchObject({ level: 2, text: "Demoted", id: "demoted" });
    const data = articleJsonLd({
      headline: "Best 2MP cameras",
      description: "A short answer.",
      path: "/guides/best-2mp-cameras",
      locale: "en",
      origin: "https://shop.test",
      publishedAt: "2026-12-10T12:00:00.000+06:00",
      updatedAt: "2026-12-10T12:00:00.000+06:00",
      authorName: "Staff Writer",
      authorSlug: "staff",
      image: "/media/cover.jpg",
      publisher: "Example Shop",
    });
    expect(data["@type"]).toBe("BlogPosting");
    expect(data.headline).toBe("Best 2MP cameras");
    expect(data.image).toBe("https://shop.test/media/cover.jpg");
  });

  it("renders the body through the lexical serializer", () => {
    const source = read("../src/components/guides/GuideRichText.tsx");
    expect(source).toContain("@payloadcms/richtext-lexical/react");
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toMatch(/from ["']payload["']/);
    const page = read("../src/app/[locale]/guides/[slug]/page.tsx");
    expect(page).not.toMatch(/searchParams/);
    expect(page).toContain("revalidate = 600");
  });
});
