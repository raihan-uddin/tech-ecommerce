import type { CollectionConfig, PayloadRequest } from "payload";
import { bilingual, say } from "../../lib/cms/admin-text.ts";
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
  { value: "buying-guide", label: bilingual("Buying guide", "কেনার গাইড") },
  { value: "comparison", label: bilingual("Comparison", "তুলনা") },
  { value: "review", label: bilingual("Review", "রিভিউ") },
  { value: "how-to", label: bilingual("How-to", "কীভাবে") },
  { value: "tech-news", label: bilingual("Tech news", "টেক নিউজ") },
  { value: "deals", label: bilingual("Deals", "ডিল") },
  { value: "methodology", label: bilingual("Methodology", "পদ্ধতি") },
] as const;

export const Posts: CollectionConfig = {
  slug: "posts",
  labels: { singular: bilingual("Article", "লেখা"), plural: bilingual("Articles", "লেখা") },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "type", "author", "_status", "bangla", "updatedAt"],
    group: bilingual("Content", "কনটেন্ট"),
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
    {
      name: "title",
      label: bilingual("Title", "শিরোনাম"),
      type: "text",
      required: true,
      localized: true,
    },
    {
      name: "slug",
      label: bilingual("Slug", "স্লাগ"),
      type: "text",
      required: true,
      unique: true,
      index: true,
      validate: validateGuideSlug,
      admin: {
        position: "sidebar",
        description: bilingual(
          "URL: /guides/{slug}, same in both languages. Made from the English title.",
          "URL: /guides/{slug}, দুই ভাষায় একই। ইংরেজি শিরোনাম থেকে তৈরি হয়।",
        ),
      },
      hooks: {
        // No address yet is no value: only one draft could be saved with an empty text, and
        // "Create article" stayed blank for the next one (issue 2121).
        beforeValidate: [
          ({ value, data, req }) =>
            value || (req.locale === "en" && slugify(String(data?.title ?? ""))) || null,
        ],
      },
    },
    {
      name: "type",
      label: bilingual("Type", "ধরন"),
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
      label: bilingual("Featured", "ফিচার্ড"),
      type: "checkbox",
      defaultValue: false,
      admin: {
        position: "sidebar",
        description: bilingual(
          "Shown as the hero on /guides. If more than one is ticked, the newest Updated date wins.",
          "/guides পেজে সবার ওপরে বড় করে দেখায়। একাধিক লেখায় টিক থাকলে যেটির আপডেটের তারিখ সবচেয়ে নতুন, সেটি দেখায়।",
        ),
      },
    },
    {
      name: "author",
      label: bilingual("Author", "লেখক"),
      type: "relationship",
      relationTo: "authors",
      required: true,
    },
    {
      type: "row",
      fields: [
        {
          name: "publishedAt",
          type: "date",
          label: bilingual("Published", "প্রকাশের তারিখ"),
          admin: { width: "50%" },
        },
        {
          name: "contentUpdatedAt",
          type: "date",
          label: bilingual("Updated", "আপডেটের তারিখ"),
          required: true,
          admin: {
            width: "50%",
            description: bilingual(
              "The date readers see. Change it when the advice changes.",
              "পাঠক এই তারিখটি দেখেন। লেখায় দেওয়া পরামর্শ বদলালে তারিখটিও বদলান।",
            ),
          },
        },
      ],
    },
    {
      name: "coverImage",
      label: bilingual("Cover Image", "কভার ছবি"),
      type: "upload",
      relationTo: "media",
    },
    {
      name: "shortAnswer",
      label: bilingual("Short Answer", "সংক্ষেপে উত্তর"),
      type: "textarea",
      localized: true,
      admin: {
        description: bilingual(
          "The answer-first box at the top (2–3 sentences).",
          "লেখার শুরুতে উত্তরের বক্স (2–3টি বাক্য)।",
        ),
      },
    },
    { name: "body", label: bilingual("Body", "মূল লেখা"), type: "richText", localized: true },
    {
      name: "readingTime",
      label: bilingual("Reading Time", "পড়ার সময়"),
      type: "number",
      localized: true,
      admin: {
        readOnly: true,
        position: "sidebar",
        description: bilingual("Minutes, from the body.", "মিনিটে, মূল লেখা থেকে হিসাব করা।"),
      },
      hooks: {
        beforeChange: [({ siblingData }) => readingMinutes(richTextPlain(siblingData.body))],
      },
    },
    {
      name: "faqs",
      label: bilingual("FAQ", "প্রশ্নোত্তর"),
      type: "array",
      localized: true,
      labels: { singular: bilingual("Question", "প্রশ্ন"), plural: bilingual("FAQ", "প্রশ্নোত্তর") },
      fields: [
        { name: "question", label: bilingual("Question", "প্রশ্ন"), type: "text", required: true },
        { name: "answer", label: bilingual("Answer", "উত্তর"), type: "textarea", required: true },
      ],
    },
    {
      name: "relatedProducts",
      label: bilingual("Related products", "সম্পর্কিত পণ্য"),
      type: "array",
      labels: {
        singular: bilingual("Product", "পণ্য"),
        plural: bilingual("Related products", "সম্পর্কিত পণ্য"),
      },
      admin: {
        description: bilingual(
          "Product handles, e.g. dahua-dh-bp3ew-4g.",
          "পণ্যের হ্যান্ডেল, যেমন dahua-dh-bp3ew-4g।",
        ),
      },
      fields: [
        {
          name: "handle",
          label: bilingual("Handle", "হ্যান্ডেল"),
          type: "text",
          required: true,
          validate: (v: unknown, { req }: { req: PayloadRequest }) =>
            typeof v === "string" && SLUG.test(v)
              ? true
              : say(req, bilingual("A product handle", "পণ্যের সঠিক হ্যান্ডেল দিন")),
        },
      ],
    },
    {
      name: "seo",
      type: "group",
      label: bilingual("SEO", "SEO"),
      fields: [
        {
          name: "title",
          label: bilingual("Title", "শিরোনাম"),
          type: "text",
          localized: true,
          admin: { description: bilingual("Default: title", "ফাঁকা রাখলে শিরোনামটিই ব্যবহার হয়।") },
        },
        {
          name: "description",
          label: bilingual("Description", "বিবরণ"),
          type: "textarea",
          localized: true,
        },
        {
          name: "image",
          type: "upload",
          relationTo: "media",
          localized: true,
          label: bilingual("Share image", "শেয়ার করার ছবি"),
          admin: {
            description: bilingual(
              "English and Bangla can use different images.",
              "ইংরেজি ও বাংলায় আলাদা ছবি দেওয়া যায়।",
            ),
          },
        },
      ],
    },
  ],
};
