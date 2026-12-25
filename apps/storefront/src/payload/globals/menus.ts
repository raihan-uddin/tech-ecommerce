import {
  Forbidden,
  ValidationError,
  type GlobalBeforeChangeHook,
  type GlobalBeforeOperationHook,
  type GlobalConfig,
  type PayloadRequest,
} from "payload";
import { type AdminText, bilingual, say } from "../../lib/cms/admin-text.ts";
import { can, contentView, contentWrite, readPublished } from "../access.ts";
import { checkMenuTarget, type MenuLink } from "../../lib/cms/menu-target.ts";
import { catalogueForLinks } from "../menu-catalogue.ts";
import { noteDraftMenus, revalidateMenus } from "../revalidate-content.ts";

// Mega menu and footer (issue 533). One global, EN + বাংলা labels, the same target in both
// languages. A save is refused when a link would 404. Drafts stay off the shop until publish.

const LINK_TYPES = [
  { label: bilingual("Category", "ক্যাটাগরি"), value: "category" },
  { label: bilingual("Brand", "ব্র্যান্ড"), value: "brand" },
  { label: bilingual("Page", "পেজ"), value: "page" },
  { label: bilingual("Path", "পাথ"), value: "path" },
] as const;

const linkFields = [
  {
    name: "type",
    label: bilingual("Type", "ধরন"),
    type: "select" as const,
    options: [...LINK_TYPES],
    admin: {
      description: bilingual(
        "Category and brand handles are checked against the catalogue.",
        "ক্যাটাগরি ও ব্র্যান্ডের হ্যান্ডেল ক্যাটালগের সাথে মিলিয়ে দেখা হয়।",
      ),
    },
  },
  {
    name: "value",
    label: bilingual("Value", "লিংক কোথায় যাবে"),
    type: "text" as const,
    admin: {
      description: bilingual(
        "A category or brand handle, a page slug (privacy), or a path that starts with / (/contact). No full URL.",
        "ক্যাটাগরি বা ব্র্যান্ডের হ্যান্ডেল, পেজের স্লাগ (privacy), অথবা / দিয়ে শুরু পাথ (/contact)। পুরো URL দেবেন না।",
      ),
    },
  },
];

const labelledLink = {
  type: "array" as const,
  label: bilingual("Links", "লিংক"),
  labels: { singular: bilingual("Link", "লিংক"), plural: bilingual("Links", "লিংক") },
  fields: [
    {
      name: "label",
      label: bilingual("Label", "লিংকের নাম"),
      type: "text" as const,
      localized: true,
      required: true,
    },
    { name: "link", label: bilingual("Link", "লিংক"), type: "group" as const, fields: linkFields },
  ],
};

function asLink(raw: unknown): MenuLink {
  if (!raw || typeof raw !== "object") return { type: "", value: "" };
  const type = "type" in raw && typeof raw.type === "string" ? raw.type : "";
  const value = "value" in raw && typeof raw.value === "string" ? raw.value : "";
  return { type, value };
}

type Row = [name: AdminText, index: number];

interface CheckedLink {
  /** Where the field is in the data: Payload marks it on the screen. */
  path: string;
  /** The same place for staff (issue 1809): the rows it is in, and the link's own label. */
  rows: Row[];
  label: string;
  link: MenuLink;
  filled: boolean;
}

const MENU_ITEM = bilingual("Menu item", "মেনু আইটেম");
const FOOTER_COLUMN = bilingual("Footer column", "ফুটারের কলাম");
const COLUMN = bilingual("column", "কলাম");
const LINK = bilingual("link", "লিংক");

/** "Menu item 1, column 2, link 1": counted from 1. */
const placeOf = (req: PayloadRequest, rows: Row[], separator: string) =>
  rows.map(([name, index]) => `${say(req, name)} ${index + 1}`).join(separator);

function linksIn(data: { megaItems?: unknown; footerColumns?: unknown }): CheckedLink[] {
  const out: CheckedLink[] = [];
  const push = (path: string, owner: unknown, rows: Row[]) => {
    const { link: raw, label } = (owner ?? {}) as { link?: unknown; label?: unknown };
    const link = asLink(raw);
    out.push({
      path,
      rows,
      label: typeof label === "string" ? label.trim() : "",
      link,
      filled: !!(link.type.trim() || link.value.trim()),
    });
  };
  const items = Array.isArray(data.megaItems) ? data.megaItems : [];
  items.forEach((item, i) => {
    const row = item as { columns?: unknown };
    push(`megaItems.${i}.link.value`, item, [[MENU_ITEM, i]]);
    const columns = Array.isArray(row.columns) ? row.columns : [];
    columns.forEach((column, c) => {
      const links = Array.isArray((column as { links?: unknown }).links)
        ? (column as { links: unknown[] }).links
        : [];
      links.forEach((entry, l) => {
        push(`megaItems.${i}.columns.${c}.links.${l}.link.value`, entry, [
          [MENU_ITEM, i],
          [COLUMN, c],
          [LINK, l],
        ]);
      });
    });
  });
  const footer = Array.isArray(data.footerColumns) ? data.footerColumns : [];
  footer.forEach((column, c) => {
    const links = Array.isArray((column as { links?: unknown }).links)
      ? (column as { links: unknown[] }).links
      : [];
    links.forEach((entry, l) => {
      push(`footerColumns.${c}.links.${l}.link.value`, entry, [
        [FOOTER_COLUMN, c],
        [LINK, l],
      ]);
    });
  });
  return out;
}

const draftsOnly: GlobalBeforeOperationHook = ({ args, operation, req }) => {
  if (operation !== "update" && operation !== "restoreVersion") return;
  if (!req.user || can(req.user, "content.publish")) return;
  if ((args as { draft?: boolean } | undefined)?.draft !== true) throw new Forbidden(req.t);
};

/**
 * Links are checked strictly on publish: a link that would 404 refuses the publish. A draft
 * save keeps the text and lists the problems in "Link warnings" instead (review L2), so an
 * autosave never fails while staff are still typing.
 */
const knownLinks: GlobalBeforeChangeHook = async ({ data, req }) => {
  if (!data) return data;
  const publishing = data._status === "published";
  const rows = linksIn(data).filter((row) => row.filled || publishing);
  const index = rows.length
    ? await catalogueForLinks(
        req,
        rows.map((row) => row.link),
      )
    : null;
  const problems = index
    ? rows.flatMap((row) => {
        const result = checkMenuTarget(row.link, index);
        return result.ok ? [] : [{ ...row, message: say(req, result.message) }];
      })
    : [];
  if (publishing && problems.length) {
    // Payload's toast makes a list of the labels: it splits them at commas and shows " > " as "→".
    const errors = problems.map(({ rows, message, path }) => ({
      label: placeOf(req, rows, " > "),
      message,
      path,
    }));
    throw new ValidationError({ errors, global: "menus" }, req.t);
  }
  data.linkWarnings = problems.length
    ? problems
        .map(({ rows, label, message }) => {
          const place = placeOf(req, rows, ", ");
          return `${label ? `${place} (${label})` : place}: ${message}`;
        })
        .join("\n")
    : null;
  return data;
};

export const Menus: GlobalConfig = {
  slug: "menus",
  label: bilingual("Menus", "মেনু"),
  admin: {
    group: bilingual("Content", "কনটেন্ট"),
    components: {
      elements: { PublishButton: "./payload/admin/publish-button.tsx#PublishFromOpenVersion" },
    },
  },
  access: {
    read: readPublished,
    readVersions: contentView,
    update: contentWrite,
  },
  versions: { drafts: { autosave: { interval: 2000 } }, max: 20 },
  hooks: {
    beforeOperation: [draftsOnly, noteDraftMenus],
    beforeChange: [knownLinks],
    afterChange: [revalidateMenus],
  },
  fields: [
    {
      name: "linkWarnings",
      type: "textarea",
      label: bilingual("Link warnings", "লিংকের সতর্কতা"),
      admin: {
        readOnly: true,
        position: "sidebar",
        description: bilingual(
          "Links in this draft that would 404. Publishing is refused until they are fixed.",
          "এই খসড়ার এসব লিংকে ক্লিক করলে পেজ পাওয়া যাবে না। এগুলো ঠিক না করা পর্যন্ত প্রকাশ করা যাবে না।",
        ),
        condition: (data) => !!data?.linkWarnings,
      },
    },
    {
      name: "megaItems",
      label: bilingual("Mega menu", "মেগা মেনু"),
      type: "array",
      labels: {
        singular: bilingual("Menu item", "মেনু আইটেম"),
        plural: bilingual("Mega menu", "মেগা মেনু"),
      },
      admin: {
        description: bilingual(
          "Replaces the generated category bar once this menu is published. Leave it empty to keep the generated menu.",
          "প্রকাশ করলে ক্যাটাগরি বারের জায়গায় এই মেনুটি দেখাবে। ফাঁকা রাখলে নিজে থেকে তৈরি হওয়া ক্যাটাগরি বারটিই থাকবে।",
        ),
      },
      fields: [
        {
          name: "label",
          label: bilingual("Label", "লিংকের নাম"),
          type: "text",
          localized: true,
          required: true,
        },
        { name: "link", label: bilingual("Link", "লিংক"), type: "group", fields: linkFields },
        {
          name: "columns",
          label: bilingual("Columns", "কলাম"),
          type: "array",
          labels: { singular: bilingual("Column", "কলাম"), plural: bilingual("Columns", "কলাম") },
          fields: [
            {
              name: "heading",
              label: bilingual("Heading", "শিরোনাম"),
              type: "text",
              localized: true,
              required: true,
            },
            { ...labelledLink, name: "links" },
          ],
        },
      ],
    },
    {
      name: "footerColumns",
      label: bilingual("Footer columns", "ফুটারের কলাম"),
      type: "array",
      labels: {
        singular: bilingual("Column", "কলাম"),
        plural: bilingual("Footer columns", "ফুটারের কলাম"),
      },
      admin: {
        description: bilingual(
          "Replaces the footer link columns once published. The logo, about text and opening hours stay.",
          "প্রকাশ করলে ফুটারের লিংকের কলামগুলোর জায়গায় এগুলো দেখায়। লোগো, পরিচিতির লেখা ও খোলার সময় আগের মতোই থাকে।",
        ),
      },
      fields: [
        {
          name: "heading",
          label: bilingual("Heading", "শিরোনাম"),
          type: "text",
          localized: true,
          required: true,
        },
        { ...labelledLink, name: "links" },
      ],
    },
  ],
};
