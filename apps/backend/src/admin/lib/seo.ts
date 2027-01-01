import type { Text } from "./i18n";

/**
 * Search Console and Bing hand out a whole meta tag; the setting keeps only its `content` value
 * (issue 526). Staff may paste either: the tag's content is taken, else the trimmed text.
 */
export function tokenFromPaste(input: string): string {
  const text = input.trim();
  const content = /content\s*=\s*["']([^"']*)["']/i.exec(text);
  return (content ? content[1]! : text).trim();
}

/** What the canonical check found (`GET /admin/seo/canonical-check`, issue 1324). */
export type CanonicalProblem = "noindex" | "redirected" | "missing";

/** The warning staff see under the canonical field, in plain words (EN and বাংলা), or null. */
export function canonicalWarning(problem: CanonicalProblem | null | undefined): Text | null {
  switch (problem) {
    case "noindex":
      return {
        en: "This page is hidden from Google, so Google will ignore it as the canonical. Pick a page that is shown in search, or leave the field empty.",
        bn: "এই পেজটি Google থেকে লুকানো, তাই Google একে ক্যানোনিকাল হিসেবে মানবে না। সার্চে দেখানো হয় এমন পেজ দিন, অথবা ঘরটি ফাঁকা রাখুন।",
      };
    case "redirected":
      return {
        en: "This page redirects to a newer product, so Google will ignore it as the canonical. Use the newer product's page instead.",
        bn: "এই পেজটি নতুন পণ্যে রিডাইরেক্ট করে, তাই Google একে ক্যানোনিকাল হিসেবে মানবে না। নতুন পণ্যের পেজ দিন।",
      };
    case "missing":
      return {
        en: "This page does not exist on the shop. Check the address for a typo, or leave the field empty.",
        bn: "দোকানে এই পেজটি নেই। ঠিকানায় ভুল আছে কি না দেখুন, অথবা ঘরটি ফাঁকা রাখুন।",
      };
    default:
      return null;
  }
}

/** The storefront ignores such a canonical and uses the page's own (issue 1324). */
export const CANONICAL_FALLBACK_NOTE: Text = {
  en: "Until this is fixed, the shop ignores it and uses this page's own address.",
  bn: "ঠিক না হওয়া পর্যন্ত দোকান এটি উপেক্ষা করে এই পেজের নিজের ঠিকানা ব্যবহার করবে।",
};

export type ReportState = "never" | "unfinished" | "done";

/** Tells a report that never ran apart from one that failed or did not finish (issue 1492). */
export function reportState(data?: {
  last_outcome: "success" | "incomplete" | "failed" | "never";
  complete: boolean;
}): ReportState {
  if (!data || data.last_outcome === "never") return "never";
  if (data.last_outcome === "incomplete" || data.last_outcome === "failed" || !data.complete) {
    return "unfinished";
  }
  return "done";
}

/** At most `max` characters, counted as the server counts them, without half an emoji at the end. */
export const cutText = (text: string, max: number) =>
  text.slice(0, max).replace(/[\ud800-\udbff]$/, "");
