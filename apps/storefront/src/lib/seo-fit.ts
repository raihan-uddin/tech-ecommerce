import type { Metadata } from "next";
import { charCount, textChars } from "@technova/clients/content-rules";
import { RENDERED_ADVICE } from "@technova/clients/seo-templates";

// Titles and descriptions that fit a search result (issue 1645, technical-seo-spec §3). Texts the
// shop builds itself come as a list, the full text first and then the same text with one less
// important part left out each time; the first that fits is used. Nothing is cut inside a text,
// so a word or a model number is always whole. A text that staff wrote is a list of one: it is
// used as written, and only the shop name the layout adds can go.

/** The first text of at most `max` characters, or the last (shortest) one. */
export function fitText(texts: readonly [string, ...string[]], max: number): string {
  return texts.find((text) => charCount(text) <= max) ?? texts.at(-1)!;
}

export const fitDescription = (texts: readonly [string, ...string[]]): string =>
  fitText(texts, RENDERED_ADVICE.description);

/**
 * The page's title (`text`, for Open Graph too) and its `<title>` for Next's metadata. The shop
 * name goes first: the layout's " | {store}" is kept only when the full title fits with it.
 */
export function fitTitle(
  texts: readonly [string, ...string[]],
  store: string,
): { text: string; title: Metadata["title"] } {
  const limit = RENDERED_ADVICE.title;
  if (charCount(`${texts[0]} | ${store}`) <= limit) return { text: texts[0], title: texts[0] };
  const text = fitText(texts, limit);
  return { text, title: { absolute: text } };
}

/**
 * The start of a longer text as a description: whole words only, with "…" when some are left out.
 * Only a first word that is too long by itself is cut.
 */
export function excerpt(text: string): string {
  const max = RENDERED_ADVICE.description;
  const clean = text.replace(/\s+/g, " ").trim();
  if (charCount(clean) <= max) return clean;
  let out = "";
  for (const word of clean.split(" ")) {
    const next = out ? `${out} ${word}` : word;
    if (charCount(`${next}…`) > max) break;
    out = next;
  }
  if (!out)
    return `${textChars(clean)
      .slice(0, max - 1)
      .join("")}…`;
  return `${out.replace(/[\s,;:–-]+$/, "")}…`;
}
