import { afterEach, describe, expect, it, vi } from "vitest";
import { INFO_PAGES } from "../src/lib/cms/info-pages.ts";
import { mapPublishedPages } from "../src/lib/cms/page-map.ts";
import { draftFromMarkdown, pagesToSeed } from "../src/lib/cms/page-seed.ts";
import {
  asContentDoc,
  pageStatuses,
  resolvePage,
  showsPage,
  sitemapRule,
} from "../src/lib/cms/page-source.ts";
import {
  changesPublicState,
  noteDraftSave,
  revalidatePages,
} from "../src/payload/revalidate-content.ts";
import { signalTimes } from "../src/payload/shop-signal.ts";
import { numberPolicySections, type ContentDoc } from "../src/lib/content-doc.ts";

const doc = (title: string, body: string): ContentDoc => ({
  title,
  status: "approved",
  body,
});

const privacyBody = [
  "# Privacy policy",
  "",
  "## In short",
  "",
  "- We do not sell your information.",
  "- Analytics cookies need a yes.",
  "",
  "## What we collect",
  "",
  "Name.",
  "",
  "## 2. Already numbered",
  "",
  "Kept.",
  "",
  "Last updated: 1 December 2026",
].join("\n");

describe("numberPolicySections", () => {
  it("numbers ## headings with Latin digits and does not number twice", () => {
    const out = numberPolicySections("## What we collect\n\nName.\n\n## 2. Already numbered\n");
    expect(out).toBe("## 1. What we collect\n\nName.\n\n## 2. Already numbered\n");
    expect(out).not.toMatch(/[০-৯]/);
  });

  it("leaves FAQ-style ### questions alone", () => {
    const body = "### Which one?\n\nThe 4MP.\n";
    expect(numberPolicySections(body)).toBe(body);
  });
});

describe("draftFromMarkdown", () => {
  const page = INFO_PAGES.find((item) => item.slug === "privacy")!;

  it("turns a policy file into an In short block and numbered sections", () => {
    const draft = draftFromMarkdown(page, doc("Privacy policy", privacyBody), "en");
    expect(draft?.title).toBe("Privacy policy");
    expect(draft?.updatedLine).toBe("Last updated: 1 December 2026");
    expect(draft?.layout[0]).toEqual({
      blockType: "inShort",
      title: "In short",
      items: [
        { text: "We do not sell your information." },
        { text: "Analytics cookies need a yes." },
      ],
    });
    const sections = draft?.layout.filter((block) => block.blockType === "section");
    expect(sections).toEqual([
      { blockType: "section", heading: "What we collect", body: "Name." },
      { blockType: "section", heading: "2. Already numbered", body: "Kept." },
    ]);
  });

  it("keeps FAQ text in the body, including its ## topics", () => {
    const faq = INFO_PAGES.find((item) => item.slug === "faq")!;
    const body = "# FAQ\n\n## Orders\n\n### Where is it?\n\nOn the way.\n";
    const draft = draftFromMarkdown(faq, doc("FAQ", body), "en");
    expect(draft?.layout).toEqual([]);
    expect(draft?.body).toContain("## Orders");
    expect(draft?.body).not.toMatch(/^#\s/m);
  });

  it("an empty English draft is only the label, and a missing Bangla file is null", () => {
    const returns = INFO_PAGES.find((item) => item.slug === "returns")!;
    expect(draftFromMarkdown(returns, undefined, "en")).toEqual({
      title: "Return and replacement",
      slug: "returns",
      pageType: "policy",
      layout: [],
    });
    expect(draftFromMarkdown(returns, undefined, "bn")).toBeNull();
  });
});

describe("pagesToSeed", () => {
  it("creates every listed page once and never replaces an existing slug", () => {
    const content = {
      privacy: {
        en: doc("Privacy from this shop", privacyBody),
        bn: doc("গোপনীয়তা", "# গোপনীয়তা\n\n## সংক্ষেপে\n\n- একটি।\n"),
      },
    };
    const first = pagesToSeed(new Set(), content);
    expect(first.map((page) => page.slug).sort()).toEqual(
      INFO_PAGES.map((page) => page.slug).sort(),
    );
    const privacy = first.find((page) => page.slug === "privacy")!;
    expect(privacy.en.title).toBe("Privacy from this shop");
    expect(privacy.bn?.title).toBe("গোপনীয়তা");
    const returns = first.find((page) => page.slug === "returns")!;
    expect(returns.en.body).toBeUndefined();
    expect(returns.bn).toBeUndefined();
    expect(JSON.stringify(returns)).not.toMatch(/We do not sell/);

    const again = pagesToSeed(new Set(["privacy", "returns"]), content);
    expect(again.find((page) => page.slug === "privacy")).toBeUndefined();
    expect(again.find((page) => page.slug === "returns")).toBeUndefined();
    expect(again).toHaveLength(INFO_PAGES.length - 2);
  });
});

describe("mapPublishedPages", () => {
  it("keeps Bangla empty when the published document has no Bangla title", () => {
    const [page] = mapPublishedPages([
      {
        slug: "privacy",
        title: { en: "Privacy", bn: "" },
        pageType: "policy",
        updatedLine: { en: "Last updated: 1 December 2026" },
        body: { en: "Intro" },
        seo: { title: { en: "SEO title" }, description: { en: "SEO text" } },
        layout: {
          en: [
            { blockType: "inShort", title: "In short", items: [{ text: " One " }, { text: "" }] },
            { blockType: "section", heading: "1. Eligibility", body: "Yes." },
          ],
          bn: [{ blockType: "section", heading: "যোগ্যতা", body: "হ্যাঁ।" }],
        },
      },
    ]);
    expect(page?.bn).toBeNull();
    expect(page?.en?.inShort).toEqual({ title: "In short", items: ["One"] });
    expect(page?.en?.sections).toEqual([{ heading: "Eligibility", body: "Yes." }]);
    expect(page?.en?.seoTitle).toBe("SEO title");
  });

  it("treats a plain string as English only and skips a row with no slug", () => {
    const pages = mapPublishedPages([
      {
        slug: "about",
        title: "About us",
        pageType: "nope",
        layout: [{ blockType: "inShort", title: "In short", items: [{ text: "Hi" }] }],
      },
      { title: "Missing slug" },
    ]);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.en?.title).toBe("About us");
    expect(pages[0]?.en?.pageType).toBe("info");
    expect(pages[0]?.bn).toBeNull();
  });
});

describe("resolvePage", () => {
  const markdown = doc("Privacy", "File.");
  const cms = {
    title: "Privacy from CMS",
    seoTitle: "",
    seoDescription: "",
    updatedLine: "",
    inShort: null,
    sections: [],
    body: "CMS body",
    pageType: "policy" as const,
  };

  it("uses the file when the CMS is off or has no document", () => {
    for (const presence of ["off", "missing"] as const) {
      const resolved = resolvePage({
        slug: "privacy",
        locale: "en",
        presence,
        markdown,
        markdownEn: markdown,
        cms: null,
        cmsEn: false,
        markdownIndexable: true,
      });
      expect(resolved).toEqual({ outcome: "markdown", doc: markdown, indexable: true });
    }
  });

  it("404s an unpublished page even when the file is still in the repo, except the order lookup", () => {
    const draft = resolvePage({
      slug: "privacy",
      locale: "en",
      presence: "unpublished",
      markdown,
      markdownEn: markdown,
      cms: null,
      cmsEn: false,
      markdownIndexable: true,
    });
    expect(draft.outcome).toBe("not-found");
    expect(showsPage(draft)).toBe(false);
    expect(asContentDoc(draft)).toBeUndefined();

    const lookup = resolvePage({
      slug: "track-order",
      locale: "bn",
      presence: "unpublished",
      markdown: undefined,
      markdownEn: undefined,
      cms: null,
      cmsEn: false,
      markdownIndexable: false,
    });
    expect(lookup.outcome).toBe("shell");
  });

  it("uses the published locale, and redirects Bangla to English when only English is published", () => {
    expect(
      resolvePage({
        slug: "privacy",
        locale: "en",
        presence: "published",
        markdown,
        markdownEn: markdown,
        cms,
        cmsEn: true,
        markdownIndexable: true,
      }).outcome,
    ).toBe("cms");
    expect(
      resolvePage({
        slug: "privacy",
        locale: "bn",
        presence: "published",
        markdown,
        markdownEn: markdown,
        cms: null,
        cmsEn: true,
        markdownIndexable: true,
      }).outcome,
    ).toBe("redirect-en");
    const published = resolvePage({
      slug: "privacy",
      locale: "en",
      presence: "published",
      markdown,
      markdownEn: markdown,
      cms,
      cmsEn: true,
      markdownIndexable: true,
    });
    expect(asContentDoc(published)?.body).toBe("CMS body");
    expect(asContentDoc(published)?.status).toBe("approved");
  });
});

describe("never-published drafts keep the Markdown file (security review H1)", () => {
  const rows = [
    { id: 1, slug: "privacy" },
    { id: 2, slug: "terms" },
    { id: 3, slug: "returns" },
  ];
  const markdown: ContentDoc = { title: "Privacy", status: "approved", body: "File body" };

  it("seeded draft → missing (Markdown); published → CMS; unpublished after publish → 404", () => {
    // privacy is live, terms was published once and then unpublished, returns never published.
    const status = pageStatuses(rows, new Set(["privacy"]), new Set([1, 2]));
    expect(status).toEqual({ privacy: "published", terms: "unpublished" });
    const presence = (slug: string) => status[slug] ?? "missing";
    const resolve = (slug: string) =>
      resolvePage({
        slug,
        locale: "en",
        presence: presence(slug),
        markdown,
        markdownEn: markdown,
        cms:
          slug === "privacy"
            ? {
                title: "Privacy from CMS",
                seoTitle: "",
                seoDescription: "",
                updatedLine: "",
                inShort: null,
                sections: [],
                body: "CMS body",
                pageType: "policy",
              }
            : null,
        cmsEn: slug === "privacy",
        markdownIndexable: true,
      }).outcome;
    expect(resolve("returns")).toBe("markdown");
    expect(resolve("privacy")).toBe("cms");
    expect(resolve("terms")).toBe("not-found");
    // The sitemap follows the same rule.
    expect(sitemapRule(presence("returns"))).toBe("fallback");
    expect(sitemapRule(presence("privacy"))).toBe("cms");
    expect(sitemapRule(presence("terms"))).toBe("hide");
    expect(sitemapRule("off")).toBe("fallback");
  });

  it("all 17 seeded drafts keep every page on the Markdown file", () => {
    const seeded = INFO_PAGES.map((page, i) => ({ id: i + 1, slug: page.slug }));
    expect(pageStatuses(seeded, new Set(), new Set())).toEqual({});
  });
});

describe("page cache refresh only on publish, unpublish or delete (review M1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("knows which saves change the public page", () => {
    expect(changesPublicState({ _status: "draft" }, { _status: "draft" })).toBe(false);
    expect(changesPublicState({ _status: "draft" }, undefined)).toBe(false);
    expect(changesPublicState({ _status: "published" }, { _status: "draft" })).toBe(true);
    expect(changesPublicState({ _status: "draft" }, { _status: "published" })).toBe(true);
  });

  it("pings the shop on publish and not on a draft autosave", async () => {
    vi.stubEnv("STOREFRONT_INTERNAL_URL", "http://shop.internal");
    vi.stubEnv("CMS_REVALIDATE_SECRET", "x".repeat(32));
    signalTimes.pause = 0;
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const updatedAt = new Date().toISOString();
    // As a real save runs: beforeOperation notes the kind of save, afterChange reads it.
    const run = async (doc: unknown, previousDoc: unknown, draft = false) => {
      const req = { context: {}, payload: { findByID: async () => ({ updatedAt }) } };
      await noteDraftSave({ args: { draft }, operation: "update", req } as never);
      const collection = { slug: "pages" };
      return revalidatePages({
        collection,
        context: req.context,
        doc: { ...(doc as object), updatedAt },
        previousDoc,
        req,
      } as never);
    };

    await run({ slug: "privacy", _status: "draft" }, { slug: "privacy", _status: "draft" }, true);
    // A draft over a live page: the live page stays as it is.
    await run(
      { slug: "privacy", _status: "draft" },
      { slug: "privacy", _status: "published" },
      true,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).not.toHaveBeenCalled();

    await run({ slug: "privacy", _status: "published" }, { slug: "privacy", _status: "draft" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({ tags: ["cms:pages"] });

    // An unpublish while a newer draft exists: Payload's previousDoc is that draft.
    await run({ slug: "privacy", _status: "draft" }, { slug: "privacy", _status: "draft" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
