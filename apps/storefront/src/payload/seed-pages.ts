import type { Payload } from "payload";
import type { ContentSet } from "../lib/content-doc.ts";
import { pagesToSeed } from "../lib/cms/page-seed.ts";

// Creates each info page as a draft once (issue 530). A slug that already exists is
// left alone, including one staff have edited. Set PAYLOAD_SEED_PAGES=off to skip.

function contentFromEnv(): ContentSet {
  try {
    const parsed = JSON.parse(process.env.TN_CONTENT ?? "{}") as ContentSet;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function seedMissingPages(
  payload: Payload,
  content = contentFromEnv(),
): Promise<number> {
  if (process.env.PAYLOAD_SEED_PAGES === "off") return 0;
  const existing = await payload.find({
    collection: "pages",
    depth: 0,
    draft: true,
    overrideAccess: true,
    limit: 200,
    pagination: false,
    select: { slug: true },
  });
  const have = new Set(existing.docs.flatMap((doc) => (doc.slug ? [doc.slug] : [])));
  const missing = pagesToSeed(have, content);
  for (const page of missing) {
    const created = await payload.create({
      collection: "pages",
      locale: "en",
      draft: true,
      overrideAccess: true,
      context: { disableRevalidate: true },
      data: page.en,
    });
    if (page.bn) {
      await payload.update({
        collection: "pages",
        id: created.id,
        locale: "bn",
        draft: true,
        overrideAccess: true,
        context: { disableRevalidate: true },
        data: {
          title: page.bn.title,
          ...(page.bn.updatedLine ? { updatedLine: page.bn.updatedLine } : {}),
          ...(page.bn.body ? { body: page.bn.body } : {}),
          layout: page.bn.layout,
          ...(page.bn.seo ? { seo: page.bn.seo } : {}),
        },
      });
    }
  }
  return missing.length;
}
