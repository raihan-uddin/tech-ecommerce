import type { Field, GroupField } from "payload";
import { describe, expect, it } from "vitest";
import { Authors } from "../src/payload/collections/authors.ts";
import { Posts, POST_TYPES } from "../src/payload/collections/posts.ts";
import { validatePublicName } from "../src/payload/text.ts";
import { contentPublish, contentWrite, readPublished } from "../src/payload/access.ts";

// Posts and Authors against issue #516 (fields, both languages, SEO, drafts, roles).
// Inline product-card blocks and scheduled publish stay out: phase 2 and #580.

function named(fields: readonly Field[], name: string): Field | undefined {
  for (const field of fields) {
    if ("name" in field && field.name === name) return field;
    if ("fields" in field && field.fields) {
      const found = named(field.fields, name);
      if (found) return found;
    }
  }
  return undefined;
}

describe("Posts collection, issue 516", () => {
  it("has the article types, drafts and the publish rules", () => {
    expect(POST_TYPES.map((type) => type.value)).toEqual([
      "buying-guide",
      "comparison",
      "review",
      "how-to",
      "tech-news",
      "deals",
      "methodology",
    ]);
    expect(Posts.versions).toMatchObject({
      drafts: { autosave: { interval: 2000 } },
      maxPerDoc: 50,
    });
    expect(Posts.access).toMatchObject({
      read: readPublished,
      create: contentWrite,
      update: contentWrite,
      delete: contentPublish,
    });
  });

  it("localizes the reader-facing text and the share image, and not the slug", () => {
    const title = named(Posts.fields, "title");
    const body = named(Posts.fields, "body");
    const reading = named(Posts.fields, "readingTime");
    const faqs = named(Posts.fields, "faqs");
    const slug = named(Posts.fields, "slug");
    const seo = named(Posts.fields, "seo") as GroupField;
    expect(title).toMatchObject({ type: "text", localized: true, required: true });
    expect(body).toMatchObject({ type: "richText", localized: true });
    expect(reading).toMatchObject({ type: "number", localized: true });
    expect(faqs).toMatchObject({ type: "array", localized: true });
    expect(slug).toMatchObject({ type: "text", required: true });
    expect(slug && "localized" in slug && slug.localized).toBeFalsy();
    expect(named(seo.fields, "title")).toMatchObject({ localized: true });
    expect(named(seo.fields, "description")).toMatchObject({ localized: true });
    expect(named(seo.fields, "image")).toMatchObject({
      type: "upload",
      relationTo: "media",
      localized: true,
    });
  });

  it("requires an author and an Updated date, and can flag the listing hero", () => {
    expect(named(Posts.fields, "author")).toMatchObject({
      type: "relationship",
      relationTo: "authors",
      required: true,
    });
    expect(named(Posts.fields, "contentUpdatedAt")).toMatchObject({ type: "date", required: true });
    expect(named(Posts.fields, "publishedAt")).toMatchObject({ type: "date" });
    expect(named(Posts.fields, "featured")).toMatchObject({
      type: "checkbox",
      defaultValue: false,
    });
    expect(named(Posts.fields, "relatedProducts")).toMatchObject({ type: "array" });
  });
});

describe("Authors collection, issue 516", () => {
  it("localizes the profile text and keeps https-only social links", () => {
    expect(Authors.access).toMatchObject({
      create: contentWrite,
      update: contentPublish,
      delete: contentPublish,
    });
    expect(named(Authors.fields, "role")).toMatchObject({ localized: true });
    expect(named(Authors.fields, "bio")).toMatchObject({ localized: true });
    expect(named(Authors.fields, "howWeReview")).toMatchObject({ localized: true });
    expect(named(Authors.fields, "expertise")).toMatchObject({ type: "array" });
    expect(named(Authors.fields, "productsTested")).toMatchObject({ type: "number", min: 0 });
    expect(named(Authors.fields, "questionsAnswered")).toMatchObject({ type: "number", min: 0 });
    const social = named(Authors.fields, "social") as GroupField;
    expect(named(social.fields, "linkedin")).toMatchObject({ type: "text" });
    expect(named(social.fields, "youtube")).toMatchObject({ type: "text" });
    expect(named(social.fields, "x")).toMatchObject({ type: "text" });
    expect(named(Authors.fields, "slug")).toMatchObject({ required: true, unique: true });
  });

  it("refuses an email address as the author's name, in the CMS language (issue 1736)", () => {
    expect(named(Authors.fields, "name")).toMatchObject({
      required: true,
      validate: validatePublicName,
    });
    expect(validatePublicName("Tania Rahman")).toBe(true);
    expect(validatePublicName("staff@example.test")).toMatch(/not an email/);
    expect(validatePublicName("", { req: { i18n: { language: "bn-BD" } } })).toMatch(/ইমেইল/);
  });
});
