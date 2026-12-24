import type { CollectionConfig } from "payload";
import {
  contentPublish,
  contentView,
  contentWrite,
  draftsOnlyWithoutPublish,
  readPublished,
} from "../access.ts";
import { banglaStatusField, liveBanglaStatus, noteOneLanguage } from "../bangla-status.ts";
import { indexNowContent } from "../indexnow.ts";
import { previewLinkEndpoint, previewUrl } from "../preview-link.ts";
import {
  noteDraftSave,
  revalidateContent,
  revalidateContentDelete,
} from "../revalidate-content.ts";
import { keepScheduledText } from "../scheduled-jobs.ts";
import { SLUG, readingMinutes, richTextPlain, slugify, validateGuideSlug } from "../text.ts";

// Articles: buying guides, comparisons, reviews, … (#516; pages /guides and /guides/{slug} in
// #519/#522). Drafts and versions; publishing needs content.publish. Required fields apply on
// publish only (Payload skips them for drafts), so a published post always has a real author and
// an "Updated" date (#516 validation). One slug for both languages: /guides/{slug} and
// /bn/guides/{slug}. Bangla is never filled from English (fallback off in payload.config.ts).
// Later slices add the product-card and comparison-table blocks (they need the Medusa picker).

export const POST_TYPES = [
  { value: "buying-guide", label: "Buying guide" },
  { value: "comparison", label: "Comparison" },
  { value: "review", label: "Review" },
  { value: "how-to", label: "How-to" },
  { value: "tech-news", label: "Tech news" },
  { value: "deals", label: "Deals" },
  { value: "methodology", label: "Methodology" },
] as const;

export const Posts: CollectionConfig = {
  slug: "posts",
  labels: { singular: "Article", plural: "Articles" },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "type", "author", "_status", "bangla", "updatedAt"],
    group: "Content",
    // "Preview": the draft on the shop, for this staff member only (issue 580).
    preview: previewUrl("posts"),
    components: {
      edit: { PublishButton: "./payload/admin/publish-button.tsx#PublishFromOpenVersion" },
    },
  },
  access: {
    read: readPublished,
    readVersions: contentView,
    create: contentWrite,
    update: contentWrite,
    delete: contentPublish,
  },
  endpoints: [previewLinkEndpoint("posts")],
  // "Schedule publish" (issue 580): a queued job publishes or unpublishes at the chosen time, as
  // the person who scheduled it (so it needs content.publish then and when it runs).
  versions: { drafts: { autosave: { interval: 2000 }, schedulePublish: true }, maxPerDoc: 50 },
  hooks: {
    beforeOperation: [draftsOnlyWithoutPublish, noteDraftSave, noteOneLanguage],
    beforeChange: [
      keepScheduledText,
      // The first publish stamps the date shown as "Published"; editors may change it.
      ({ data }) =>
        data._status === "published" && !data.publishedAt
          ? { ...data, publishedAt: new Date().toISOString() }
          : data,
    ],
    afterChange: [liveBanglaStatus("title", ["body"]), revalidateContent, indexNowContent],
    afterDelete: [revalidateContentDelete],
  },
  fields: [
    // Scheduled events, with the failed and overdue ones (issue 580).
    {
      name: "scheduleStatus",
      type: "ui",
      admin: {
        position: "sidebar",
        components: { Field: "./payload/admin/schedule-status.tsx#ScheduleStatus" },
      },
    },
    { name: "title", type: "text", required: true, localized: true },
    {
      name: "slug",
      type: "text",
      required: true,
      unique: true,
      index: true,
      validate: validateGuideSlug,
      admin: {
        position: "sidebar",
        description: "URL: /guides/{slug}, same in both languages. Made from the English title.",
      },
      hooks: {
        beforeValidate: [
          ({ value, data, req }) =>
            value || (req.locale === "en" ? slugify(String(data?.title ?? "")) : value),
        ],
      },
    },
    {
      name: "type",
      type: "select",
      required: true,
      defaultValue: "buying-guide",
      options: POST_TYPES.map((t) => ({ ...t })),
      admin: { position: "sidebar" },
    },
    // Column and filter "Bangla: not translated" (issue 580).
    banglaStatusField("title", ["body"]),
    {
      name: "featured",
      type: "checkbox",
      defaultValue: false,
      admin: {
        position: "sidebar",
        description:
          "Shown as the hero on /guides. If more than one is ticked, the newest Updated date wins.",
      },
    },
    { name: "author", type: "relationship", relationTo: "authors", required: true },
    {
      type: "row",
      fields: [
        { name: "publishedAt", type: "date", label: "Published", admin: { width: "50%" } },
        {
          name: "contentUpdatedAt",
          type: "date",
          label: "Updated",
          required: true,
          admin: {
            width: "50%",
            description: "The date readers see. Change it when the advice changes.",
          },
        },
      ],
    },
    { name: "coverImage", type: "upload", relationTo: "media" },
    {
      name: "shortAnswer",
      type: "textarea",
      localized: true,
      admin: { description: "The answer-first box at the top (2–3 sentences)." },
    },
    { name: "body", type: "richText", localized: true },
    {
      name: "readingTime",
      type: "number",
      localized: true,
      admin: { readOnly: true, position: "sidebar", description: "Minutes, from the body." },
      hooks: {
        beforeChange: [({ siblingData }) => readingMinutes(richTextPlain(siblingData.body))],
      },
    },
    {
      name: "faqs",
      type: "array",
      localized: true,
      labels: { singular: "Question", plural: "FAQ" },
      fields: [
        { name: "question", type: "text", required: true },
        { name: "answer", type: "textarea", required: true },
      ],
    },
    {
      name: "relatedProducts",
      type: "array",
      labels: { singular: "Product", plural: "Related products" },
      admin: { description: "Product handles, e.g. dahua-dh-bp3ew-4g." },
      fields: [
        {
          name: "handle",
          type: "text",
          required: true,
          validate: (v: unknown) =>
            typeof v === "string" && SLUG.test(v) ? true : "A product handle",
        },
      ],
    },
    {
      name: "seo",
      type: "group",
      label: "SEO",
      fields: [
        { name: "title", type: "text", localized: true, admin: { description: "Default: title" } },
        { name: "description", type: "textarea", localized: true },
        {
          name: "image",
          type: "upload",
          relationTo: "media",
          localized: true,
          label: "Share image",
          admin: { description: "English and Bangla can use different images." },
        },
      ],
    },
  ],
};
