import { seoTemplateText, type SeoPageType } from "@technova/clients/seo-templates";
import { getStorefrontSettings } from "./data/settings.ts";

// Title and description templates from admin → SEO Center (issue 514). A page builds its text
// as: the entity's own SEO override ?? the template ?? the built-in i18n message. Settings come
// from the cached Store API (tag `settings`), so a saved template shows after revalidation; if
// the backend is down, the built-in text is used.

export type PageSeoText = (
  field: "title" | "description",
  vars: Record<string, string>,
) => string | undefined;

/** A reader of the saved templates for one page type and language. */
export async function seoTemplates(type: SeoPageType, locale: string): Promise<PageSeoText> {
  const templates = (await getStorefrontSettings())?.seo_templates;
  return (field, vars) => seoTemplateText(templates, type, field, locale, vars);
}
