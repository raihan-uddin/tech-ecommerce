/**
 * Title and meta description templates per page type (SEO Center, issue 514). Shared by the
 * setting's validation (backend), the admin form (preview, checks) and the storefront (render).
 * No imports, so every app can load it.
 *
 * A template is plain text with `{variable}` placeholders from its page type's list. An empty
 * template means the shop's built-in text (the storefront's i18n message), and a product's,
 * category's or brand's own SEO title / description still wins over both. Titles get
 * " | <shop name>" from the layout (except home), so a title template must not add the shop name.
 */
export const SEO_PAGE_TYPES = {
  product: { title: ["name"], description: ["name", "store"] },
  category: { title: ["category"], description: ["category", "store", "count"] },
  category_brand: {
    title: ["brand", "category"],
    description: ["brand", "category", "store", "count"],
  },
  brand: { title: ["brand"], description: ["brand", "store", "count", "categories"] },
  price_list: {
    title: ["category", "month"],
    description: ["category", "month", "store", "count"],
  },
  home: { title: ["store"], description: ["store"] },
} as const;

export type SeoPageType = keyof typeof SEO_PAGE_TYPES;
export type SeoField = "title" | "description";
export const SEO_PAGE_TYPE_KEYS = Object.keys(SEO_PAGE_TYPES) as SeoPageType[];

/** Longest template text accepted (characters, before variables are filled in). */
export const TEMPLATE_MAX = { title: 120, description: 300 } as const;
/** What search results show without cutting off: the admin warns above these (rendered). */
export const RENDERED_ADVICE = { title: 60, description: 160 } as const;

type L10n = { en: string; bn: string };
export type SeoTemplates = Record<SeoPageType, Record<SeoField, L10n>>;

export function emptySeoTemplates(): SeoTemplates {
  const blank = () => ({ en: "", bn: "" });
  return Object.fromEntries(
    SEO_PAGE_TYPE_KEYS.map((t) => [t, { title: blank(), description: blank() }]),
  ) as SeoTemplates;
}

const PLACEHOLDER = /\{([a-z_]+)\}/g;

/**
 * Why a template cannot be saved, or null when it is fine (empty is fine). Checks the length, the
 * variables (only the page type's own) and stray braces.
 */
export function templateProblem(
  type: SeoPageType,
  field: SeoField,
  template: string,
): string | null {
  const text = template.trim();
  if (!text) return null;
  if (text.length > TEMPLATE_MAX[field]) return `longer than ${TEMPLATE_MAX[field]} characters`;
  const allowed: readonly string[] = SEO_PAGE_TYPES[type][field];
  for (const [, name] of text.matchAll(PLACEHOLDER)) {
    if (!allowed.includes(name!)) {
      return `unknown variable {${name}}; use ${allowed.map((v) => `{${v}}`).join(", ")}`;
    }
  }
  if (/[{}]/.test(text.replace(PLACEHOLDER, "")))
    return "a { or } that is not part of a {variable}";
  return null;
}

/** The template with its variables filled in, spaces tidied. */
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template
    .replace(PLACEHOLDER, (_, name: string) => vars[name] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The shop's text for this page type, field and language from the saved templates, or undefined
 * when there is none (the caller then uses its built-in text). A Bangla page without a Bangla
 * template uses the built-in Bangla text, never the English template. A template that is invalid
 * (saved before a rule changed) or renders empty also falls back.
 */
export function seoTemplateText(
  templates: unknown,
  type: SeoPageType,
  field: SeoField,
  locale: string,
  vars: Record<string, string>,
): string | undefined {
  const value = (templates as Partial<SeoTemplates> | null | undefined)?.[type]?.[field];
  const template = locale === "bn" ? value?.bn : value?.en;
  if (typeof template !== "string" || !template.trim()) return undefined;
  if (templateProblem(type, field, template)) return undefined;
  return renderTemplate(template, vars) || undefined;
}
