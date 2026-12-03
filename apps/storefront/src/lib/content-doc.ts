// Info and policy pages (#757): Markdown files in clients/<id>/content/<slug>.<locale>.md, read at
// build by site-load.ts and inlined like the site config. Pure helpers, no Node or server imports.

export interface ContentDoc {
  title: string;
  /** "draft" until the client approves the text (#671); drafts are noindex. */
  status: string;
  seoTitle?: string;
  seoDescription?: string;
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
