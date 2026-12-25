import {
  APIError,
  type CollectionBeforeValidateHook,
  type CollectionConfig,
  type PayloadRequest,
} from "payload";
import { type AdminText, bilingual, say } from "../../lib/cms/admin-text.ts";
import { INFO_PAGES, isInfoSlug } from "../../lib/cms/info-pages.ts";
import { NOT_A_SHOP_PAGE } from "../../lib/cms/menu-target.ts";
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
import { noteDraftSave, revalidatePages, revalidatePagesDelete } from "../revalidate-content.ts";
import { keepScheduledText } from "../scheduled-jobs.ts";

// Policy and info pages (issue 530, F-45). One slug for both languages. Drafts stay off
// the site; publishing needs content.publish. The "In short" box and the numbered
// sections are blocks (issue 250). Required fields apply on publish only.

const knownPage: CollectionBeforeValidateHook = ({ data, req }) => {
  // Draft saves skip field validation. The slug is still refused here, so a draft cannot
  // point at an address the shop does not serve.
  if (!data || typeof data.slug !== "string" || data.slug === "") return data;
  if (!isInfoSlug(data.slug)) throw new APIError(say(req, NOT_A_SHOP_PAGE), 400);
  return data;
};

const PAGE_TYPE_LABELS: Record<(typeof INFO_PAGES)[number]["pageType"], AdminText> = {
  policy: bilingual("Policy", "নীতি"),
  about: bilingual("About", "আমাদের সম্পর্কে"),
  contact: bilingual("Contact", "যোগাযোগ"),
  faq: bilingual("FAQ", "সাধারণ জিজ্ঞাসা"),
  help: bilingual("Help", "সহায়তা"),
  info: bilingual("Info", "তথ্য"),
};

export const Pages: CollectionConfig = {
  slug: "pages",
  labels: { singular: bilingual("Page", "পেজ"), plural: bilingual("Pages", "পেজ") },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "slug", "pageType", "_status", "bangla", "updatedAt"],
    group: bilingual("Content", "কনটেন্ট"),
    // "Preview": the draft on the shop, for this staff member only (issue 580).
    preview: previewUrl("pages"),
    components: {
      edit: { PublishButton: "./payload/admin/publish-button.tsx#PublishFromOpenVersion" },
    },
    description: bilingual(
      "A draft is not on the website. Write this shop's own words in English and বাংলা. Do not paste another shop's text.",
      "খসড়া ওয়েবসাইটে দেখা যায় না। ইংরেজি ও বাংলায় এই দোকানের নিজের কথা লিখুন। অন্য দোকানের লেখা কপি করে বসাবেন না।",
    ),
  },
  access: {
    read: readPublished,
    readVersions: contentView,
    create: contentWrite,
    update: contentWrite,
    delete: contentPublish,
  },
  endpoints: [previewLinkEndpoint("pages")],
  // "Schedule publish" (issue 580): a queued job publishes or unpublishes at the chosen time, as
  // the person who scheduled it (so it needs content.publish then and when it runs).
  versions: { drafts: { autosave: { interval: 2000 }, schedulePublish: true }, maxPerDoc: 50 },
  hooks: {
    beforeValidate: [knownPage],
    beforeOperation: [draftsOnlyWithoutPublish, noteDraftSave, noteOneLanguage],
    beforeChange: [keepScheduledText],
    afterChange: [liveBanglaStatus("title", ["body", "layout"]), revalidatePages, indexNowContent],
    afterDelete: [revalidatePagesDelete],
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
      validate: (value: unknown, { req }: { req: PayloadRequest }) =>
        typeof value === "string" && isInfoSlug(value) ? true : say(req, NOT_A_SHOP_PAGE),
      admin: {
        position: "sidebar",
        description: bilingual(
          "The address, same in both languages: /{slug}.",
          "পেজের ঠিকানা, দুই ভাষায় একই: /{slug}",
        ),
      },
      // No address yet is no value: only one draft could be saved with an empty text (issue 2121).
      hooks: { beforeValidate: [({ value }) => value || null] },
    },
    {
      name: "pageType",
      label: bilingual("Page Type", "পেজের ধরন"),
      type: "select",
      required: true,
      options: (["policy", "about", "contact", "faq", "help", "info"] as const).map((value) => ({
        value,
        label: PAGE_TYPE_LABELS[value],
      })),
      admin: { position: "sidebar" },
    },
    // Column and filter "Bangla: not translated" (issue 580).
    banglaStatusField("title", ["body", "layout"]),
    {
      name: "updatedLine",
      type: "text",
      localized: true,
      label: bilingual("Last updated", "সর্বশেষ আপডেট"),
      admin: {
        description: bilingual(
          "The caption under the title, e.g. Last updated: 4 December 2026.",
          "শিরোনামের নিচের ছোট লেখা, যেমন: সর্বশেষ আপডেট: 4 ডিসেম্বর 2026।",
        ),
      },
    },
    {
      name: "layout",
      label: bilingual("Layout", "পেজের অংশ"),
      type: "blocks",
      labels: {
        singular: bilingual("Layout", "পেজের অংশ"),
        plural: bilingual("Layout", "পেজের অংশ"),
      },
      localized: true,
      blocks: [
        {
          slug: "inShort",
          labels: {
            singular: bilingual("In short", "সংক্ষেপে"),
            plural: bilingual("In short", "সংক্ষেপে"),
          },
          fields: [
            {
              name: "title",
              label: bilingual("Title", "শিরোনাম"),
              type: "text",
              required: true,
              admin: {
                description: bilingual(
                  "In short, or সংক্ষেপে.",
                  "ইংরেজিতে In short, বাংলায় সংক্ষেপে।",
                ),
              },
            },
            {
              name: "items",
              label: bilingual("Points", "পয়েন্ট"),
              type: "array",
              labels: {
                singular: bilingual("Point", "পয়েন্ট"),
                plural: bilingual("Points", "পয়েন্ট"),
              },
              fields: [
                { name: "text", label: bilingual("Text", "লেখা"), type: "text", required: true },
              ],
            },
          ],
        },
        {
          slug: "section",
          labels: {
            singular: bilingual("Numbered section", "নম্বর দেওয়া অংশ"),
            plural: bilingual("Numbered sections", "নম্বর দেওয়া অংশ"),
          },
          fields: [
            {
              name: "heading",
              label: bilingual("Heading", "শিরোনাম"),
              type: "text",
              required: true,
              admin: {
                description: bilingual(
                  "Without the number. The page adds 1. 2. 3.",
                  "নম্বর ছাড়া লিখুন। পেজ নিজেই 1. 2. 3. বসায়।",
                ),
              },
            },
            { name: "body", label: bilingual("Body", "মূল লেখা"), type: "textarea", required: true },
          ],
        },
      ],
    },
    {
      name: "body",
      label: bilingual("Body", "মূল লেখা"),
      type: "textarea",
      localized: true,
      admin: {
        description: bilingual(
          "Text that is not a numbered section: the intro, About, Contact, or the FAQ. Markdown.",
          "যে লেখা নম্বর দেওয়া অংশে পড়ে না: ভূমিকা, আমাদের সম্পর্কে, যোগাযোগ বা সাধারণ জিজ্ঞাসা। Markdown-এ লিখুন।",
        ),
      },
    },
    {
      name: "seo",
      type: "group",
      label: bilingual("SEO", "SEO"),
      fields: [
        { name: "title", label: bilingual("Title", "শিরোনাম"), type: "text", localized: true },
        {
          name: "description",
          label: bilingual("Description", "বিবরণ"),
          type: "textarea",
          localized: true,
        },
      ],
    },
  ],
};
