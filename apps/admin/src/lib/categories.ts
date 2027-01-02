import { categoryContentSchema, CONTENT_LIMITS, CONTENT_MESSAGES } from "@technova/clients/content";

/**
 * Catalogue → Categories (issue 391): the tree, where a category can go, its page address, and the
 * forms of the cards. Kept free of React so it is tested in node. The API decides everything
 * else: rights, the address's form, the redirects, and whether somebody changed it meanwhile.
 */

export type TreeCategory = {
  id: string;
  name: string;
  handle: string;
  parent_category_id: string | null;
  rank: number | null;
  is_active: boolean;
  is_internal: boolean;
};
export type Counts = Record<string, { own: number; total: number } | undefined>;

/** `["product-categories"]` is the key of every list of categories here: a change drops them all. */
export const CATEGORIES_KEY = ["product-categories"] as const;
export const TREE_KEY = [...CATEGORIES_KEY, "tree"] as const;
export const TREE_PATH =
  "/admin/product-categories?fields=id,name,handle,parent_category_id,rank,is_active,is_internal&limit=1000" as const;
export const COUNTS_PATH = "/admin/categories/product-counts" as const;

/** One parent's categories (null: the top level) in the order the API compares a move with. */
export function childrenOf(tree: readonly TreeCategory[], parent: string | null): TreeCategory[] {
  return tree
    .filter((c) => (c.parent_category_id ?? null) === parent)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || (a.id < b.id ? -1 : 1));
}

/** The category, its parent, and so on up to the top; stops at a loop. */
function upwards(tree: readonly TreeCategory[], id: string): TreeCategory[] {
  const out: TreeCategory[] = [];
  let at = tree.find((c) => c.id === id);
  while (at && !out.includes(at)) {
    out.push(at);
    const parent = at.parent_category_id;
    at = parent ? tree.find((c) => c.id === parent) : undefined;
  }
  return out;
}

/** The page's address in the shop: "/cctv-camera/ip-camera". */
export const addressOf = (tree: readonly TreeCategory[], id: string): string =>
  `/${upwards(tree, id)
    .map((c) => c.handle)
    .reverse()
    .join("/")}`;

/** The shop shows it: it and every category above it are switched on. */
export const isShown = (tree: readonly TreeCategory[], id: string): boolean =>
  upwards(tree, id).every((c) => c.is_active && !c.is_internal);

/** How many categories are below it: their addresses change with its own. */
export function countBelow(tree: readonly TreeCategory[], id: string): number {
  return tree.filter((c) => c.id !== id && upwards(tree, c.id).some((up) => up.id === id)).length;
}

/** The address after a change of its own part or its parent. */
export function addressAfter(
  tree: readonly TreeCategory[],
  id: string,
  change: { handle?: string; parent?: string | null },
): string {
  return addressOf(
    tree.map((c) =>
      c.id === id
        ? {
            ...c,
            ...(change.handle === undefined ? {} : { handle: change.handle }),
            ...(change.parent === undefined ? {} : { parent_category_id: change.parent }),
          }
        : c,
    ),
    id,
  );
}

/**
 * Where a category may go: the top level (null) or a main category. The shop's menus and pages
 * have two levels, so one with sub-categories of its own only goes to the top.
 */
export function newParents(tree: readonly TreeCategory[], id: string): (string | null)[] {
  const category = tree.find((c) => c.id === id);
  if (!category) return [];
  const from = category.parent_category_id ?? null;
  const top: (string | null)[] = from === null ? [] : [null];
  if (childrenOf(tree, id).length) return top;
  return [
    ...top,
    ...childrenOf(tree, null)
      .map((c) => c.id)
      .filter((parent) => parent !== id && parent !== from),
  ];
}

export const movePath = (id: string) => `/admin/categories/${id}/move` as const;

/** What a move sends: the new place, and what the person saw when they chose it. */
export function moveBody(
  tree: readonly TreeCategory[],
  id: string,
  to: { parent: string | null; position?: number },
) {
  return {
    parent_category_id: to.parent,
    ...(to.position === undefined ? {} : { position: to.position }),
    expected: {
      parent_category_id: tree.find((c) => c.id === id)?.parent_category_id ?? null,
      siblings: childrenOf(tree, to.parent).map((c) => c.id),
    },
  };
}

// --- One category ---

export type CategoryDetail = TreeCategory & {
  description: string | null;
  metadata: Record<string, unknown> | null;
};
export type CategoryAnswer = { product_category: CategoryDetail; version?: string };

export const categoryPath = (id: string) => `/admin/product-categories/${id}` as const;
export const contentPath = (id: string) => `/admin/categories/${id}/content` as const;

export type CategoryRights = {
  /** The tree, names, addresses and filters: `catalogue.edit`. */
  edit: boolean;
  /** The page's text and the filter pages: also `catalogue.edit_content` with `content.publish`. */
  text: boolean;
};

export function categoryRights(permissions: Iterable<string>): CategoryRights {
  const has = new Set(permissions);
  const edit = has.has("catalogue.edit");
  return { edit, text: edit || (has.has("catalogue.edit_content") && has.has("content.publish")) };
}

/** Name, address and "Shown in the shop" (Medusa's own fields). */
export type Details = { name: string; handle: string; shown: boolean };

export const detailsOf = (
  c: Pick<TreeCategory, "name" | "handle" | "is_active" | "is_internal">,
): Details => ({
  name: c.name ?? "",
  handle: c.handle ?? "",
  shown: c.is_active && !c.is_internal,
});

/** What the API takes as an address: letters of any script, digits, "-" and "_". */
const HANDLE = /^[\p{L}\p{M}\p{N}_-]+$/u;

export type DetailsErrors = { name?: "required"; handle?: "required" | "characters" };

export function detailsErrors(saved: Details | null, form: Details): DetailsErrors {
  const errors: DetailsErrors = {};
  if (!form.name.trim()) errors.name = "required";
  const handle = form.handle.trim();
  // An old address with other signs stays as it is until somebody changes it.
  if (handle !== saved?.handle) {
    if (!handle) errors.handle = "required";
    else if (!HANDLE.test(handle)) errors.handle = "characters";
  }
  return errors;
}

export type DetailsPatch = {
  name?: string;
  handle?: string;
  is_active?: boolean;
  is_internal?: boolean;
};

export function detailsPatch(saved: Details, form: Details): DetailsPatch {
  const patch: DetailsPatch = {};
  if (form.name.trim() !== saved.name) patch.name = form.name.trim();
  if (form.handle.trim() !== saved.handle) patch.handle = form.handle.trim();
  if (form.shown !== saved.shown) {
    patch.is_active = form.shown;
    // The old admin's "internal" hides a category too: switching it on clears both.
    if (form.shown) patch.is_internal = false;
  }
  return patch;
}

// --- The page's text (POST /admin/categories/:id/content) ---

export type Pair = { en: string; bn: string };
export type Faq = { q: Pair; a: Pair };
export type ContentForm = {
  name_bn: string;
  description: string;
  description_bn: string;
  bottom_heading: Pair;
  bottom_text: Pair;
  faqs: Faq[];
  seo_title: string;
  seo_title_bn: string;
  seo_description: string;
  seo_description_bn: string;
  og_image: string;
  icon: string;
  featured: boolean;
  menu_group: Pair;
  note: string;
  note_bn: string;
  price_list_answer: string;
  price_list_answer_bn: string;
};
export type ContentKey = keyof ContentForm;

/** The keys of each card: a card saves only its own. */
export const CONTENT_KEYS = {
  text: ["name_bn", "description", "description_bn", "bottom_heading", "bottom_text", "faqs"],
  seo: ["seo_title", "seo_title_bn", "seo_description", "seo_description_bn", "og_image"],
  menus: [
    "icon",
    "featured",
    "menu_group",
    "note",
    "note_bn",
    "price_list_answer",
    "price_list_answer_bn",
  ],
} as const satisfies Record<string, readonly ContentKey[]>;

export { CONTENT_LIMITS };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const pair = (v: unknown): Pair => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { en: str(o.en), bn: str(o.bn) };
};

export const emptyFaq = (): Faq => ({ q: { en: "", bn: "" }, a: { en: "", bn: "" } });
const blankFaq = (f: Faq) => ![f.q.en, f.q.bn, f.a.en, f.a.bn].some((s) => s.trim());
/** Without the questions nobody filled in. */
export const filledFaqs = (faqs: readonly Faq[]) => faqs.filter((f) => !blankFaq(f));

export function contentOf(c: Pick<CategoryDetail, "description" | "metadata">): ContentForm {
  const m = c.metadata ?? {};
  return {
    name_bn: str(m.name_bn),
    // The English intro is the category's own description.
    description: str(c.description),
    description_bn: str(m.description_bn),
    bottom_heading: pair(m.bottom_heading),
    bottom_text: pair(m.bottom_text),
    faqs: filledFaqs(
      (Array.isArray(m.faqs) ? m.faqs : []).map((f) => {
        const row = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
        return { q: pair(row.q), a: pair(row.a) };
      }),
    ),
    seo_title: str(m.seo_title),
    seo_title_bn: str(m.seo_title_bn),
    seo_description: str(m.seo_description),
    seo_description_bn: str(m.seo_description_bn),
    og_image: str(m.og_image),
    icon: str(m.icon),
    featured: m.featured === true,
    // An imported group may be one text for both languages.
    menu_group:
      typeof m.menu_group === "string" ? { en: m.menu_group, bn: "" } : pair(m.menu_group),
    note: str(m.note),
    note_bn: str(m.note_bn),
    price_list_answer: str(m.price_list_answer),
    price_list_answer_bn: str(m.price_list_answer_bn),
  };
}

/**
 * What a card sends: only its keys that changed, so a save never writes over another field. The
 * heading and text under the products travel together (the shop shows them only as a pair).
 */
export function contentPatch(
  saved: ContentForm,
  form: ContentForm,
  keys: readonly ContentKey[],
): Partial<ContentForm> {
  const now = { ...form, faqs: filledFaqs(form.faqs) };
  const changed = keys.filter((k) => JSON.stringify(now[k]) !== JSON.stringify(saved[k]));
  if (changed.includes("bottom_heading") || changed.includes("bottom_text")) {
    changed.push("bottom_heading", "bottom_text");
  }
  return Object.fromEntries(changed.map((k) => [k, now[k]]));
}

export type ContentProblem = "too_long" | "html" | "both" | "og_image" | "invalid";
const PROBLEMS: Partial<Record<string, ContentProblem>> = {
  [CONTENT_MESSAGES.no_html]: "html",
  [CONTENT_MESSAGES.both]: "both",
  [CONTENT_MESSAGES.together]: "both",
  [CONTENT_MESSAGES.og_image]: "og_image",
};

/**
 * The patch checked with the server's own schema: the cleaned values to send and keep, or what is
 * wrong per field ("faqs.0.a.en").
 */
export function checkContent(
  patch: Partial<ContentForm>,
):
  | { ok: true; value: Partial<ContentForm> }
  | { ok: false; errors: Partial<Record<string, ContentProblem>> } {
  const result = categoryContentSchema.safeParse(patch);
  if (result.success) return { ok: true, value: result.data as Partial<ContentForm> };
  const errors: Partial<Record<string, ContentProblem>> = {};
  for (const issue of result.error.issues) {
    errors[issue.path.join(".")] ??=
      issue.code === "too_big" ? "too_long" : (PROBLEMS[issue.message] ?? "invalid");
  }
  return { ok: false, errors };
}

const HOST = /^[a-z0-9.-]+$/;
/** A page of the shop, or null without a valid host. */
export function shopHref(storeHost: string, path: string): string | null {
  if (!HOST.test(storeHost) || storeHost.includes("..")) return null;
  return `https://${storeHost}${encodeURI(path)}`;
}

// --- Filters ---

export const DISPLAYS = ["checkbox", "range", "chip"] as const;
export type Display = (typeof DISPLAYS)[number];
export type Attribute = { id: string; key: string; label: { en?: string } | null };
export type CategoryFilter = Attribute & {
  category: { rank: number; is_facet: boolean; display: Display };
};

export const filtersPath = (id: string) =>
  `/admin/attributes?category_id=${encodeURIComponent(id)}` as const;
export const filterWritePath = (id: string) => `/admin/categories/${id}/attributes` as const;
export const filterName = (a: Attribute): string => a.label?.en?.trim() || a.key;

/** The ids with one of them in another place. */
export function reordered(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

// --- Filter pages ---

export type FilterPage = {
  id: string;
  category: { name: string } | null;
  brand: { name: string } | null;
  attribute: { value_label: Pair } | null;
  path: string | null;
  live: boolean;
  published: boolean;
  h1: Pair | null;
  search_volume: number | null;
};

export const filterPagesPath = (id: string) =>
  `/admin/filter-pages?category_id=${encodeURIComponent(id)}` as const;
export const filterPagePath = (id: string) => `/admin/filter-pages/${id}` as const;

/** Its own heading, else "Acme IP Camera". */
export const filterPageName = (p: FilterPage): string =>
  p.h1?.en.trim() ||
  [p.brand?.name ?? p.attribute?.value_label.en, p.category?.name].filter(Boolean).join(" ");

/** `off`: the shop does not show the page at all (the category or the brand is switched off). */
export const filterPageStatus = (p: FilterPage): "indexed" | "noindex" | "off" =>
  !p.live ? "off" : p.published ? "indexed" : "noindex";
