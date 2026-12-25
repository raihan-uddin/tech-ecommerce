import { connection } from "next/server";
import en from "../../../messages/en.json";
import { withOverrides } from "../../i18n/message-overrides.ts";
import { contentPaths, getContentDoc, type ContentSlug } from "../../lib/content.ts";
import { linkablePages } from "../../lib/data/cms-pages.ts";
import { featuredCategories, llmsTxt, showroomLine } from "../../lib/llms-txt.ts";
import { brandsPath } from "../../lib/routes.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { SITEMAPS } from "../../lib/sitemap.ts";

// /llms.txt for AI agents (issue 1098, 532), built from the client's config (showrooms,
// featured categories) and info pages. The config holds the first values of the business details;
// admin settings are the live source but are not readable at build time (no backend).
export async function GET() {
  // On request, not at build: staff can unpublish an info page in the CMS at any time (issue 1981).
  await connection();
  const linkable = await linkablePages("en");
  const origin = siteUrl();
  const t = withOverrides("en", en);
  const info = (Object.entries(contentPaths) as [ContentSlug, string][]).flatMap(([slug, path]) => {
    const doc = getContentDoc(slug, "en");
    return doc && linkable(slug) ? [{ title: doc.title, url: `${origin}${path}` }] : [];
  });
  const body = llmsTxt({
    name: site.name,
    summary: t.meta.description.replace("{store}", site.name),
    shop: [
      { title: t.common.home, url: `${origin}/` },
      { title: "বাংলা", url: `${origin}/bn` },
      { title: t.brand.brands, url: `${origin}${brandsPath}` },
    ],
    categories: featuredCategories(site, origin),
    showrooms: site.showrooms.map(showroomLine),
    info,
    sitemaps: SITEMAPS.map((name) => ({ title: name, url: `${origin}/sitemaps/${name}.xml` })),
  });
  return new Response(body, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
