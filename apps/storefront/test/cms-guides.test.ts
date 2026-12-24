import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { articleJsonLd } from "../src/lib/cms/article.ts";
import { Authors } from "../src/payload/collections/authors.ts";
import { Media } from "../src/payload/collections/media.ts";
import { Posts } from "../src/payload/collections/posts.ts";
import {
  changedPaths,
  revalidateContent,
  revalidateContentDelete,
} from "../src/payload/revalidate-content.ts";
import { validateGuideSlug } from "../src/payload/text.ts";
import { allowedMediaUrl } from "../src/lib/cms/media-url.ts";
import { mapAuthor, mapPost } from "../src/lib/cms/map.ts";
import { fixtureCatalogue } from "./fixtures/cms-catalogue.ts";
import { guidesListPath, parseGuidePage, parseGuideType } from "../src/lib/cms/paths.ts";
import {
  guideHreflangLocales,
  guidesView,
  newestGuides,
  postTranslated,
} from "../src/lib/cms/present.ts";
import { guideSitemapEntries } from "../src/lib/cms/sitemap-entries.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("guide paths (issue 519)", () => {
  it("keeps page 1 on the clean URL", () => {
    expect(guidesListPath("all", 1)).toBe("/guides");
    expect(guidesListPath("all", 2)).toBe("/guides/page/2");
    expect(guidesListPath("review", 1)).toBe("/guides/type/review");
    expect(guidesListPath("review", 3)).toBe("/guides/type/review/page/3");
  });

  it("rejects a padded or zero page and an unknown type", () => {
    expect(parseGuidePage("2")).toBe(2);
    expect(parseGuidePage("01")).toBeNull();
    expect(parseGuidePage("0")).toBeNull();
    expect(parseGuideType("how-to")).toBe("how-to");
    expect(parseGuideType("page")).toBeNull();
  });

  it("reserves the listing segments", () => {
    expect(validateGuideSlug("best-2mp")).toBe(true);
    expect(validateGuideSlug("page")).not.toBe(true);
    expect(validateGuideSlug("type")).not.toBe(true);
  });
});

describe("guide documents", () => {
  it("drops drafts, reserved slugs and images from the wrong host", () => {
    expect(
      mapPost({
        _status: "draft",
        slug: "draft-post",
        type: "review",
        contentUpdatedAt: "2026-12-01",
      }),
    ).toBeNull();
    expect(mapPost({ slug: "page", type: "review", contentUpdatedAt: "2026-12-01" })).toBeNull();
    const post = mapPost({
      _status: "published",
      slug: "best-2mp",
      type: "buying-guide",
      featured: true,
      contentUpdatedAt: "2026-12-10T00:00:00.000Z",
      title: { en: "Best", bn: "সেরা" },
      body: {
        en: { root: { children: [{ text: "Body" }] } },
        bn: { root: { children: [{ text: "বডি" }] } },
      },
      coverImage: { url: "javascript:alert(1)", alt: { en: "no" } },
      seo: { image: { en: { url: "https://evil.example/a.jpg", alt: "x" } } },
      relatedProducts: [{ handle: "dahua-ipc2100-2mp" }, { handle: "not a handle" }],
      author: { slug: "staff", name: "Staff Writer" },
    });
    expect(post?.cover).toBeNull();
    expect(post?.shareImage.en).toBeNull();
    expect(post?.relatedHandles).toEqual(["dahua-ipc2100-2mp"]);
    expect(post?.featured).toBe(true);
    expect(postTranslated(post!, "bn")).toBe(true);
  });

  it("an author whose name is an email is not shown: no profile, no byline (issue 1736)", () => {
    for (const name of ["staff@example.test", "Tania (staff@example.test)", " "]) {
      expect(mapAuthor({ slug: "staff", name })).toBeNull();
      const post = mapPost({
        _status: "published",
        slug: "best-2mp",
        type: "buying-guide",
        contentUpdatedAt: "2026-12-10T00:00:00.000Z",
        author: { slug: "staff", name },
      });
      expect(post).toMatchObject({ authorName: null, authorSlug: null });
    }
    const signed = (authorName: string | null) =>
      articleJsonLd({
        headline: "Best",
        description: "",
        path: "/guides/best",
        locale: "en",
        origin: "https://shop.test",
        publishedAt: null,
        updatedAt: "2026-12-10T00:00:00.000Z",
        authorName,
        authorSlug: null,
        image: null,
        publisher: "Demo Store",
      }).author;
    expect(signed(null)).toEqual({ "@type": "Organization", name: "Demo Store" });
    expect(signed("Staff Writer")).toEqual({ "@type": "Person", name: "Staff Writer" });
  });

  it("keeps a bucket image and a relative image", () => {
    expect(allowedMediaUrl("/media/a.jpg")).toBe(true);
    expect(allowedMediaUrl("https://cdn.example/a.jpg")).toBe(false);
    expect(allowedMediaUrl("https://cdn.example/a.jpg", "https://cdn.example")).toBe(true);
    expect(allowedMediaUrl("http://cdn.example/a.jpg", "https://cdn.example")).toBe(false);
    const author = mapAuthor({
      slug: "staff",
      name: "Staff Writer",
      photo: { url: "/media/staff.jpg", alt: { en: "Staff" } },
      social: { linkedin: "javascript:alert(1)", youtube: "https://www.youtube.com/@shop" },
    });
    expect(author?.photo?.url).toBe("/media/staff.jpg");
    expect(author?.social.linkedin).toBeNull();
    expect(author?.social.youtube).toBe("https://www.youtube.com/@shop");
  });
});

describe("guide listing", () => {
  const catalogue = fixtureCatalogue();

  it("puts the featured article in the hero and six cards on the first page", () => {
    const view = guidesView(catalogue, "en", "all", 1);
    expect(view.kind).toBe("list");
    if (view.kind !== "list") return;
    expect(view.featured?.slug).toBe("best-2mp-cameras");
    expect(view.cards).toHaveLength(6);
    expect(view.cards.some((card) => card.slug === "best-2mp-cameras")).toBe(false);
    expect(view.nextPath).toBe("/guides/page/2");
    expect(view.chips.find((chip) => chip.type === "all")?.count).toBeNull();
    expect(view.chips.find((chip) => chip.type === "methodology")?.count).toBe(1);
    expect(view.chips.find((chip) => chip.type === "buying-guide")?.count).toBe(2);
  });

  it("serves the seventh card on page 2 and 404s page 3", () => {
    const page2 = guidesView(catalogue, "en", "all", 2);
    expect(page2.kind).toBe("list");
    if (page2.kind !== "list") return;
    expect(page2.cards.map((card) => card.slug)).toEqual(["night-vision"]);
    expect(page2.featured).toBeNull();
    expect(guidesView(catalogue, "en", "all", 3).kind).toBe("missing");
  });

  it("hides an English-only article on /bn and omits its Bangla sitemap URL", () => {
    const bn = guidesView(catalogue, "bn", "all", 1);
    expect(bn.kind).toBe("list");
    if (bn.kind !== "list") return;
    expect(bn.cards.some((card) => card.slug === "night-vision")).toBe(false);
    expect(bn.nextPath).toBeNull();
    expect(guidesView(catalogue, "bn", "all", 2).kind).toBe("missing");
    const urls = guideSitemapEntries(catalogue, "https://shop.test", ["en", "bn"]);
    const night = urls.filter((url) => url.loc.includes("night-vision"));
    expect(night.map((url) => url.loc)).toEqual(["https://shop.test/guides/night-vision"]);
    expect(night[0]?.alternates).toBeUndefined();
    expect(urls.some((url) => url.loc === "https://shop.test/bn/guides")).toBe(true);
    expect(urls.some((url) => url.loc === "https://shop.test/author/staff")).toBe(true);
    expect(urls.some((url) => url.loc === "https://shop.test/bn/author/staff")).toBe(true);
    expect(urls.some((url) => url.loc.includes("/guides/type/"))).toBe(false);
    expect(urls.some((url) => url.loc.includes("/guides/page/"))).toBe(false);
    const both = urls.find((url) => url.loc === "https://shop.test/guides/best-2mp-cameras");
    expect(both?.alternates?.["x-default"]).toBe("https://shop.test/guides/best-2mp-cameras");
    expect(both?.alternates?.bn).toBe("https://shop.test/bn/guides/best-2mp-cameras");
  });

  it("404s a type with no articles and noindexes an empty hub", () => {
    const only = {
      posts: catalogue.posts.filter((post) => post.slug === "dahua-4mp-review"),
      authors: catalogue.authors,
    };
    expect(guidesView(only, "en", "deals", 1).kind).toBe("missing");
    expect(guidesView({ posts: [], authors: [] }, "en", "all", 1).kind).toBe("empty");
    expect(guidesView(null, "en", "all", 1).kind).toBe("off");
    expect(guideHreflangLocales(catalogue, "all", 2, ["en", "bn"])).toEqual(["en"]);
    expect(newestGuides(catalogue, "bn", 3).map((card) => card.slug)[0]).toBe("best-2mp-cameras");
    expect(guideSitemapEntries(null, "https://shop.test", ["en", "bn"])).toEqual([]);
  });
});

describe("CMS stays off the shop (issue 519)", () => {
  it("returns no catalogue when the switch is off", async () => {
    vi.stubEnv("PAYLOAD_ENABLED", "");
    const { guideCatalogue, hasPublishedGuides } = await import("../src/lib/data/cms.ts");
    expect(await guideCatalogue()).toBeNull();
    expect(await hasPublishedGuides("en")).toBe(false);
    vi.unstubAllEnvs();
  });

  it("does not statically import Payload from the shop shell", () => {
    const banned = [
      "../src/lib/data/cms.ts",
      "../src/app/[locale]/layout.tsx",
      "../src/components/shell/Footer.tsx",
      "../src/app/[locale]/page.tsx",
      "../src/components/home/HomeGuides.tsx",
      "../src/components/guides/GuidesListing.tsx",
      "../src/lib/cms/page.ts",
    ];
    for (const path of banned) {
      const source = read(path);
      expect(source, path).not.toMatch(/from ["']payload["']/);
      expect(source, path).not.toMatch(/@payloadcms/);
      expect(source, path).not.toMatch(/searchParams/);
    }
    const data = read("../src/lib/data/cms.ts");
    expect(data).toContain('import("payload")');
    expect(data).toContain("cmsEnabled()");
    expect(data).toContain("overrideAccess: false");
    expect(Posts.hooks?.afterChange).toContain(revalidateContent);
    expect(Posts.hooks?.afterDelete).toContain(revalidateContentDelete);
    expect(Authors.hooks?.afterChange).toContain(revalidateContent);
    expect(Media.hooks?.afterDelete).toContain(revalidateContentDelete);
    expect(read("../next.config.ts")).toContain("cmsEdgeCacheRules");
    expect(read("../src/app/sitemaps/[file]/route.ts")).toContain("guideSitemapEntries");
  });
});

describe("publish refresh paths (review of 1392)", () => {
  it("purges the saved article or author page, old and new slug", () => {
    expect(changedPaths("posts", { slug: "night-vision" })).toEqual(["/guides/night-vision"]);
    expect(changedPaths("posts", { slug: "new-name" }, { slug: "old-name" })).toEqual([
      "/guides/new-name",
      "/guides/old-name",
    ]);
    expect(changedPaths("authors", { slug: "staff" }, { slug: "staff" })).toEqual([
      "/author/staff",
    ]);
    expect(changedPaths("media", { slug: "x" })).toEqual([]);
    expect(changedPaths("posts", { title: "no slug" })).toEqual([]);
  });
});
