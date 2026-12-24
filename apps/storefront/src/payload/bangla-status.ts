import type { Field } from "payload";
import { richTextPlain } from "./text.ts";

// "বাংলা: not translated" in the CMS lists (issue 580). Bangla is never filled from English, so a
// document whose Bangla title or text is empty shows "not translated yet" on /bn. This field is
// worked out on every save and stored, so the list can show it as a column and filter on it. It
// is read-only: whatever a request sends for it is replaced.

export type BanglaStatus = "translated" | "missing";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a value has something to read: text, a rich-text document with text, or a block. */
export function hasContent(value: unknown): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return richTextPlain(value).trim() !== "";
  return false;
}

/**
 * A localized field's Bangla value as it will be after this save: what the request sends when it
 * writes Bangla (locale `bn`, or `all` with a `{ en, bn }` value), otherwise what is stored.
 */
export function banglaValue(
  name: string,
  locale: string | null | undefined,
  incoming: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
): unknown {
  if (name in incoming) {
    const value = incoming[name];
    if (locale === "bn") return value;
    if (locale === "all") return isRecord(value) ? value.bn : undefined;
  }
  const kept = stored?.[name];
  return isRecord(kept) ? kept.bn : undefined;
}

/**
 * The stored flag. `title` must have Bangla, and so must at least one of `text` (an article's
 * body; a page's body or its blocks).
 */
export function banglaStatusField(title: string, text: readonly string[]): Field {
  return {
    name: "bangla",
    type: "select",
    label: { en: "Bangla", "bn-BD": "বাংলা" },
    options: [
      { value: "translated", label: { en: "Translated", "bn-BD": "অনুবাদ হয়েছে" } },
      { value: "missing", label: { en: "Not translated", "bn-BD": "অনুবাদ হয়নি" } },
    ],
    defaultValue: "missing",
    index: true,
    admin: {
      position: "sidebar",
      readOnly: true,
      description: {
        en: "Set on save. Not translated: the Bangla title or text is empty, so /bn shows no article or page text.",
        "bn-BD":
          "সেভ করলে নিজে থেকেই হালনাগাদ হয়। অনুবাদ হয়নি: বাংলা শিরোনাম বা লেখা খালি, তাই /bn-এ লেখা দেখায় না।",
      },
    },
    hooks: {
      beforeChange: [
        ({ req, siblingData, siblingDocWithLocales }): BanglaStatus => {
          const bn = (name: string) =>
            hasContent(banglaValue(name, req.locale, siblingData, siblingDocWithLocales));
          return bn(title) && text.some(bn) ? "translated" : "missing";
        },
      ],
    },
  };
}
