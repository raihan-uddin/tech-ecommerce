import type { CollectionConfig } from "payload";
import { anyone, contentPublish, contentWrite } from "../access.ts";
import { revalidateContent, revalidateContentDelete } from "../revalidate-content.ts";
import { slugify, validateHttpsUrl, validatePublicName, validateSlug } from "../text.ts";

// Author profiles (#516, page /author/{slug} in #525). Real staff only (technical-seo-spec §4):
// the Article JSON-LD and the author box link here.
export const Authors: CollectionConfig = {
  slug: "authors",
  admin: { useAsTitle: "name", defaultColumns: ["name", "slug", "role"], group: "Content" },
  access: { read: anyone, create: contentWrite, update: contentPublish, delete: contentPublish },
  hooks: { afterChange: [revalidateContent], afterDelete: [revalidateContentDelete] },
  fields: [
    {
      name: "name",
      type: "text",
      required: true,
      validate: validatePublicName,
      admin: {
        description: {
          en: "Customers see this name. An email address is never shown.",
          "bn-BD": "গ্রাহকরা এই নামটি দেখেন। ইমেইল ঠিকানা কখনো দেখানো হয় না।",
        },
      },
    },
    {
      name: "slug",
      type: "text",
      required: true,
      unique: true,
      index: true,
      validate: validateSlug,
      admin: {
        position: "sidebar",
        description: "URL: /author/{slug}. Made from the name if empty.",
      },
      hooks: {
        beforeValidate: [({ value, data }) => value || slugify(String(data?.name ?? ""))],
      },
    },
    { name: "photo", type: "upload", relationTo: "media" },
    { name: "role", type: "text", localized: true, admin: { description: "e.g. CCTV technician" } },
    { name: "bio", type: "textarea", localized: true },
    {
      name: "expertise",
      type: "array",
      labels: { singular: "Tag", plural: "Expertise" },
      fields: [{ name: "tag", type: "text", required: true, localized: true }],
    },
    {
      type: "row",
      fields: [
        { name: "productsTested", type: "number", min: 0, admin: { width: "50%" } },
        { name: "questionsAnswered", type: "number", min: 0, admin: { width: "50%" } },
      ],
    },
    {
      name: "social",
      type: "group",
      fields: [
        { name: "linkedin", type: "text", validate: validateHttpsUrl, label: "LinkedIn URL" },
        { name: "youtube", type: "text", validate: validateHttpsUrl, label: "YouTube URL" },
        { name: "x", type: "text", validate: validateHttpsUrl, label: "X URL" },
      ],
    },
    { name: "howWeReview", type: "textarea", localized: true, label: "How we review" },
  ],
};
