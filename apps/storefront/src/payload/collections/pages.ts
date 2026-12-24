import { APIError, type CollectionBeforeValidateHook, type CollectionConfig } from "payload";
import { INFO_PAGES, isInfoSlug } from "../../lib/cms/info-pages.ts";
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

const knownPage: CollectionBeforeValidateHook = ({ data }) => {
  // Draft saves skip field validation. The slug is still refused here, so a draft cannot
  // point at an address the shop does not serve.
  if (!data || typeof data.slug !== "string" || data.slug === "") return data;
  if (!isInfoSlug(data.slug)) throw new APIError("Choose one of the shop's pages.", 400);
  return data;
};

const PAGE_TYPE_LABELS: Record<(typeof INFO_PAGES)[number]["pageType"], string> = {
  policy: "Policy",
  about: "About",
  contact: "Contact",
  faq: "FAQ",
  help: "Help",
  info: "Info",
};

export const Pages: CollectionConfig = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "slug", "pageType", "_status", "bangla", "updatedAt"],
    group: "Content",
    // "Preview": the draft on the shop, for this staff member only (issue 580).
    preview: previewUrl("pages"),
    components: {
      edit: { PublishButton: "./payload/admin/publish-button.tsx#PublishFromOpenVersion" },
    },
    description:
      "A draft is not on the website. Write this shop's own words in English and বাংলা. Do not paste another shop's text.",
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
    { name: "title", type: "text", required: true, localized: true },
    {
      name: "slug",
      type: "text",
      required: true,
      unique: true,
      index: true,
      validate: (value: unknown) =>
        typeof value === "string" && isInfoSlug(value) ? true : "Choose one of the shop's pages",
      admin: {
        position: "sidebar",
        description: "The address, same in both languages: /{slug}.",
      },
    },
    {
      name: "pageType",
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
      label: "Last updated",
      admin: { description: "The caption under the title, e.g. Last updated: 4 December 2026." },
    },
    {
      name: "layout",
      type: "blocks",
      localized: true,
      blocks: [
        {
          slug: "inShort",
          labels: { singular: "In short", plural: "In short" },
          fields: [
            {
              name: "title",
              type: "text",
              required: true,
              admin: { description: "In short, or সংক্ষেপে." },
            },
            {
              name: "items",
              type: "array",
              labels: { singular: "Point", plural: "Points" },
              fields: [{ name: "text", type: "text", required: true }],
            },
          ],
        },
        {
          slug: "section",
          labels: { singular: "Numbered section", plural: "Numbered sections" },
          fields: [
            {
              name: "heading",
              type: "text",
              required: true,
              admin: { description: "Without the number. The page adds 1. 2. 3." },
            },
            { name: "body", type: "textarea", required: true },
          ],
        },
      ],
    },
    {
      name: "body",
      type: "textarea",
      localized: true,
      admin: {
        description:
          "Text that is not a numbered section: the intro, About, Contact, or the FAQ. Markdown.",
      },
    },
    {
      name: "seo",
      type: "group",
      label: "SEO",
      fields: [
        { name: "title", type: "text", localized: true },
        { name: "description", type: "textarea", localized: true },
      ],
    },
  ],
};
