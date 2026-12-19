// One-time draft for a Pages document, from the client's own Markdown (issue 530).
// Approved files are still drafts: nothing is public until someone publishes it.
// A page the client has not written yet is an empty draft with its label only.

import { splitPolicy, withoutTitle, type ContentDoc } from "../content-doc.ts";
import { INFO_PAGES, type InfoPage, type PageType } from "./info-pages.ts";

export interface InShortBlock {
  blockType: "inShort";
  title: string;
  items: { text: string }[];
}

export interface SectionBlock {
  blockType: "section";
  heading: string;
  body: string;
}

export type PageBlock = InShortBlock | SectionBlock;

export interface PageDraftFields {
  title: string;
  slug: string;
  pageType: PageType;
  updatedLine?: string;
  body?: string;
  layout: PageBlock[];
  seo?: { title?: string; description?: string };
}

export interface LocaleDrafts {
  slug: string;
  en: PageDraftFields;
  /** Absent when this client has no Bangla file: the field stays empty (no English fallback). */
  bn?: PageDraftFields;
}

const PROSE_TYPES = new Set<PageType>(["faq", "help", "about", "contact", "info"]);

function sectionsOf(body: string): { intro: string; sections: SectionBlock[] } {
  const intro: string[] = [];
  const sections: SectionBlock[] = [];
  let current: { heading: string; lines: string[] } | undefined;
  const close = () => {
    if (!current) return;
    const body = current.lines.join("\n").trim();
    if (current.heading && body) {
      sections.push({ blockType: "section", heading: current.heading, body });
    }
    current = undefined;
  };
  for (const line of body.split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      close();
      current = { heading: heading[1]!, lines: [] };
    } else if (current) current.lines.push(line);
    else intro.push(line);
  }
  close();
  return { intro: intro.join("\n").trim(), sections };
}

/** Draft fields for one language. Null for Bangla when the client has no file. */
export function draftFromMarkdown(
  page: InfoPage,
  doc: ContentDoc | undefined,
  locale: "en" | "bn",
): PageDraftFields | null {
  if (!doc)
    return locale === "bn"
      ? null
      : { title: page.title, slug: page.slug, pageType: page.pageType, layout: [] };
  const parts = splitPolicy(doc.body);
  const layout: PageBlock[] = [];
  if (parts.summary.length) {
    layout.push({
      blockType: "inShort",
      title: parts.summaryTitle ?? (locale === "bn" ? "সংক্ষেপে" : "In short"),
      items: parts.summary.map((text) => ({ text })),
    });
  }
  // FAQ and help keep their heading convention in the body. Policy pages become numbered sections.
  const prose = PROSE_TYPES.has(page.pageType);
  const split = prose ? { intro: "", sections: [] as SectionBlock[] } : sectionsOf(parts.body);
  layout.push(...split.sections);
  const body = prose ? withoutTitle(doc.body) : split.intro;
  return {
    title: doc.title,
    slug: page.slug,
    pageType: page.pageType,
    ...(parts.updated ? { updatedLine: parts.updated } : {}),
    ...(body ? { body } : {}),
    layout,
    ...((doc.seoTitle || doc.seoDescription) && {
      seo: {
        ...(doc.seoTitle ? { title: doc.seoTitle } : {}),
        ...(doc.seoDescription ? { description: doc.seoDescription } : {}),
      },
    }),
  };
}

type ContentSet = Record<string, Partial<Record<string, ContentDoc>> | undefined>;

/**
 * Drafts still missing from the CMS. `existing` is every slug already stored, edited or not:
 * a second run never writes over them.
 */
export function pagesToSeed(existing: ReadonlySet<string>, content: ContentSet): LocaleDrafts[] {
  return INFO_PAGES.flatMap((page) => {
    if (existing.has(page.slug)) return [];
    const docs = content[page.slug];
    const en = draftFromMarkdown(page, docs?.en, "en");
    if (!en) return [];
    const bn = draftFromMarkdown(page, docs?.bn, "bn");
    return [{ slug: page.slug, en, ...(bn ? { bn } : {}) }];
  });
}
