import type { CollectionConfig } from "payload";
import { bilingual } from "../../lib/cms/admin-text.ts";
import { anyone, contentPublish, contentWrite } from "../access.ts";
import { revalidateContent, revalidateContentDelete } from "../revalidate-content.ts";
import { slugify, validateHttpsUrl, validatePublicName, validateSlug } from "../text.ts";

// Author profiles (#516, page /author/{slug} in #525). Real staff only (technical-seo-spec §4):
// the Article JSON-LD and the author box link here.
export const Authors: CollectionConfig = {
  slug: "authors",
  labels: { singular: bilingual("Author", "লেখক"), plural: bilingual("Authors", "লেখক") },
  admin: {
    useAsTitle: "name",
    defaultColumns: ["name", "slug", "role"],
    group: bilingual("Content", "কনটেন্ট"),
  },
  access: { read: anyone, create: contentWrite, update: contentPublish, delete: contentPublish },
  hooks: { afterChange: [revalidateContent], afterDelete: [revalidateContentDelete] },
  fields: [
    {
      name: "name",
      label: bilingual("Name", "নাম"),
      type: "text",
      required: true,
      validate: validatePublicName,
      admin: {
        description: bilingual(
          "Customers see this name. An email address is never shown.",
          "গ্রাহকরা এই নামটি দেখেন। ইমেইল ঠিকানা কখনো দেখানো হয় না।",
        ),
      },
    },
    {
      name: "slug",
      label: bilingual("Slug", "স্লাগ"),
      type: "text",
      required: true,
      unique: true,
      index: true,
      validate: validateSlug,
      admin: {
        position: "sidebar",
        description: bilingual(
          "URL: /author/{slug}. Made from the name if empty.",
          "URL: /author/{slug}। ফাঁকা রাখলে নাম থেকে তৈরি হয়।",
        ),
      },
      hooks: {
        beforeValidate: [({ value, data }) => value || slugify(String(data?.name ?? ""))],
      },
    },
    { name: "photo", label: bilingual("Photo", "ছবি"), type: "upload", relationTo: "media" },
    {
      name: "role",
      label: bilingual("Role", "পেশা"),
      type: "text",
      localized: true,
      admin: { description: bilingual("e.g. CCTV technician", "যেমন: সিসিটিভি টেকনিশিয়ান") },
    },
    { name: "bio", label: bilingual("Bio", "পরিচিতি"), type: "textarea", localized: true },
    {
      name: "expertise",
      label: bilingual("Expertise", "দক্ষতার বিষয়"),
      type: "array",
      labels: { singular: bilingual("Tag", "ট্যাগ"), plural: bilingual("Expertise", "দক্ষতার বিষয়") },
      fields: [
        {
          name: "tag",
          label: bilingual("Tag", "ট্যাগ"),
          type: "text",
          required: true,
          localized: true,
        },
      ],
    },
    {
      type: "row",
      fields: [
        {
          name: "productsTested",
          label: bilingual("Products Tested", "পরীক্ষা করা পণ্য"),
          type: "number",
          min: 0,
          admin: { width: "50%" },
        },
        {
          name: "questionsAnswered",
          label: bilingual("Questions Answered", "যত প্রশ্নের উত্তর দিয়েছেন"),
          type: "number",
          min: 0,
          admin: { width: "50%" },
        },
      ],
    },
    {
      name: "social",
      label: bilingual("Social", "সোশ্যাল মিডিয়া"),
      type: "group",
      fields: [
        {
          name: "linkedin",
          type: "text",
          validate: validateHttpsUrl,
          label: bilingual("LinkedIn URL", "LinkedIn URL"),
        },
        {
          name: "youtube",
          type: "text",
          validate: validateHttpsUrl,
          label: bilingual("YouTube URL", "YouTube URL"),
        },
        { name: "x", type: "text", validate: validateHttpsUrl, label: bilingual("X URL", "X URL") },
      ],
    },
    {
      name: "howWeReview",
      type: "textarea",
      localized: true,
      label: bilingual("How we review", "আমরা কীভাবে পর্যালোচনা করি"),
    },
  ],
};
