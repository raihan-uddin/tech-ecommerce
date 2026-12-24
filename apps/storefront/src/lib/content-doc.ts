// Info and policy pages (#757): Markdown files in clients/<id>/content/<slug>.<locale>.md, read at
// build by site-load.ts and inlined like the site config. Pure helpers, no Node or server imports.

import { dhakaDay } from "@technova/clients/hero-rules";
import { Marked } from "marked";

export interface ContentDoc {
  title: string;
  /**
   * "approved" once the client approved the text (#671). Until then "draft", or "placeholder"
   * for seeded standard text the client has yet to replace (issue 818): both are noindex.
   */
  status: string;
  seoTitle?: string;
  seoDescription?: string;
  ogImage?: string;
  /** Policy page only: a condition the return form repeats above its button (issue 230). */
  returnFormNote?: string;
  /** A CMS page's last publish (ISO), for the sitemap. A file has its "Last updated" line. */
  updatedAt?: string;
  /** Markdown after the front matter, still with {{placeholders}}. */
  body: string;
}

/** Only text the client approved (#671) is indexable and in the sitemap; drafts are noindex. */
export function contentIndexable(doc: ContentDoc | undefined): doc is ContentDoc {
  return doc?.status === "approved";
}

/** slug → locale → document. */
export type ContentSet = Record<string, Partial<Record<string, ContentDoc>>>;

/** Front matter (`key: value` lines, optional quotes) + Markdown body. */
export function parseContentDoc(text: string, source: string): ContentDoc {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${source}: missing front matter`);
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]!] = kv[2]!.replace(/^"(.*)"$/, "$1");
  }
  if (!meta.title) throw new Error(`${source}: front matter has no title`);
  return {
    title: meta.title,
    status: meta.status ?? "draft",
    ...(meta.seo_title ? { seoTitle: meta.seo_title } : {}),
    ...(meta.seo_description ? { seoDescription: meta.seo_description } : {}),
    ...(meta.return_form_note ? { returnFormNote: meta.return_form_note } : {}),
    ...(meta.og_image ? { ogImage: meta.og_image } : {}),
    body: m[2]!.trim(),
  };
}

export type Placeholders = Record<string, string | undefined>;

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;

/** `text` with every {{key}} replaced, or undefined when any key has no value. */
export function fillText(text: string, values: Placeholders): string | undefined {
  let missing = false;
  const out = text.replace(PLACEHOLDER, (_, key: string) => {
    const v = values[key]?.trim();
    if (!v) missing = true;
    return v ?? "";
  });
  return missing ? undefined : out;
}

/** A setting value as literal Markdown text: no HTML, links or emphasis from admin input. */
export function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_[\]()|<>&]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : `\\${c}`,
  );
}

/**
 * Fill the Markdown body. Values are escaped; a line whose placeholder has no value (setting
 * not filled in yet) is left out, so the page never shows "{{contact.hotline}}" or "Hotline: ".
 */
export function fillMarkdown(body: string, values: Placeholders): string {
  const escaped = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, v?.trim() ? escapeMarkdown(v.trim()) : undefined]),
  );
  return body
    .split("\n")
    .flatMap((line) => {
      const filled = fillText(line, escaped);
      return filled === undefined ? [] : [filled];
    })
    .join("\n");
}

/** The Markdown body without its `# Title` line, for a page that prints its own h1. */
export function withoutTitle(body: string): string {
  return body.replace(/^\s*#[ \t]+.*(?:\n|$)/, "").trim();
}

export interface FaqItem {
  /** Plain text of the `###` heading. */
  question: string;
  /** Markdown under the heading. */
  answer: string;
}
export interface FaqGroup {
  /** Plain text of the `##` heading ("" for questions before any `##`). */
  title: string;
  items: FaqItem[];
}

/**
 * FAQ convention (issue 527): in the filled Markdown, each `##` heading is a topic and each `###`
 * heading under it is a question; the text up to the next heading is its answer. Everything
 * before the first `##` (the `#` title and intro) is returned as `intro`. Headings are plain
 * text (no placeholders or markup). A question left with no answer (its only line was dropped
 * because a setting is empty) is left out, and so is a topic with no question, so the page never
 * shows an empty accordion.
 */
export function parseFaq(body: string): { intro: string; groups: FaqGroup[] } {
  const intro: string[] = [];
  const groups: FaqGroup[] = [];
  let answer: string[] | undefined;
  const closeItem = () => {
    const item = groups.at(-1)?.items.at(-1);
    if (item && answer) item.answer = answer.join("\n").trim();
    answer = undefined;
  };
  for (const line of body.split("\n")) {
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    const h3 = /^###\s+(.+?)\s*$/.exec(line);
    if (h2) {
      closeItem();
      groups.push({ title: h2[1]!, items: [] });
    } else if (h3) {
      closeItem();
      if (!groups.length) groups.push({ title: "", items: [] });
      groups.at(-1)!.items.push({ question: h3[1]!, answer: "" });
      answer = [];
    } else if (answer) answer.push(line);
    else if (!groups.length) intro.push(line);
  }
  closeItem();
  return {
    intro: intro.join("\n").trim(),
    groups: groups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.answer) }))
      .filter((g) => g.items.length),
  };
}

/** Headings the policy template lifts into the summary box (252:59683). */
const SUMMARY_TITLES = new Set(["In short", "সংক্ষেপে"]);

/** Month names as the pages write them. */
const MONTHS = [
  ["January", "জানুয়ারি", "জানুয়ারী"],
  ["February", "ফেব্রুয়ারি", "ফেব্রুয়ারী"],
  ["March", "মার্চ"],
  ["April", "এপ্রিল"],
  ["May", "মে"],
  ["June", "জুন"],
  ["July", "জুলাই"],
  ["August", "আগস্ট"],
  ["September", "সেপ্টেম্বর"],
  ["October", "অক্টোবর"],
  ["November", "নভেম্বর"],
  ["December", "ডিসেম্বর"],
].map((names) => names.map((name) => name.normalize("NFC")));

const UPDATED_LINE = /^(?:Last updated|সর্বশেষ আপডেট):\s*\S/;

/**
 * When the page's text last changed, for the sitemap's `lastmod`: the CMS date, else the day in
 * the text's "Last updated: 24 December 2026" line ("সর্বশেষ আপডেট: 24 ডিসেম্বর 2026").
 * undefined when neither gives a real date, or when it is later than today in Dhaka: a date is
 * never made up.
 */
export function contentUpdatedAt(
  doc: ContentDoc | undefined,
  now = new Date(),
): string | undefined {
  const date = doc && (doc.updatedAt ?? writtenDate(doc));
  return date && dhakaDay(Date.parse(date)) <= dhakaDay(now.getTime()) ? date : undefined;
}

/** The day in the text's "Last updated" line, as YYYY-MM-DD. */
function writtenDate(doc: ContentDoc): string | undefined {
  const line = doc.body.split("\n").find((l) => UPDATED_LINE.test(l));
  const m = line && /:\s*(\d{1,2})\s+(\S+)\s+(\d{4})\s*$/.exec(line);
  if (!m) return undefined;
  const month = MONTHS.findIndex((names) => names.includes(m[2]!.normalize("NFC")));
  if (month < 0) return undefined;
  const date = new Date(Date.UTC(Number(m[3]), month, Number(m[1])));
  // 31 November would roll over to December.
  return date.getUTCMonth() === month ? date.toISOString().slice(0, 10) : undefined;
}

export interface PolicyParts {
  /** The full "Last updated" line, lifted under the title (252:59682). */
  updated?: string;
  /** The summary heading as written in the file ("In short" or "সংক্ষেপে"). */
  summaryTitle?: string;
  /** Plain bullet text. Placeholders are still unfilled. */
  summary: string[];
  /** Body to render. The title, summary and updated line are removed when either is present. */
  body: string;
}

/**
 * Pull the policy caption and the "In short" section out of the Markdown.
 * A page with neither is returned unchanged, so other content pages stay as they are.
 */
export function splitPolicy(body: string): PolicyParts {
  const summary: string[] = [];
  const kept: string[] = [];
  let updated: string | undefined;
  let summaryTitle: string | undefined;
  let inSummary = false;
  for (const line of body.split("\n")) {
    if (inSummary) {
      if (line.trim() === "") continue;
      const bullet = /^-\s+(.+?)\s*$/.exec(line);
      if (bullet) {
        summary.push(bullet[1]!);
        continue;
      }
      inSummary = false;
    }
    if (UPDATED_LINE.test(line)) {
      updated = line.trim();
      continue;
    }
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading && SUMMARY_TITLES.has(heading[1]!)) {
      inSummary = true;
      summaryTitle = heading[1];
      continue;
    }
    kept.push(line);
  }
  let rest = kept.join("\n").trim();
  if (updated || summary.length) rest = rest.replace(/^#\s+.+(?:\n+)?/, "").trim();
  return { updated, summaryTitle, summary, body: rest };
}

/**
 * Prefix each `##` section with 1. 2. 3. (F-45). Digits stay Latin in both languages.
 * A heading that already starts with a number is left as written.
 */
export function numberPolicySections(body: string): string {
  let n = 0;
  return body.replace(/^##[ \t]+(.+)$/gm, (_line, heading: string) => {
    if (/^\d+\.\s/.test(heading)) return `## ${heading}`;
    n += 1;
    return `## ${n}. ${heading}`;
  });
}

/**
 * Page bodies: a `##` heading may end in `{#anchor}` (issue 1549) to get a stable id, the same in
 * every language, so other pages can link to a section (checkout -> warranty#refund).
 */
export const pageMarked = new Marked({
  renderer: {
    heading({ tokens, depth }) {
      const inline = this.parser.parseInline(tokens);
      const m = /^(.*?)\s*\{#([a-z][a-z0-9-]*)\}$/.exec(inline);
      if (!m) return `<h${depth}>${inline}</h${depth}>\n`;
      return `<h${depth} id="${m[2]}">${m[1]}</h${depth}>\n`;
    },
  },
});
