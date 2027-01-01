import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { REVIEW_CHANGED_MESSAGE } from "../../modules/reviews/version";
import type { Text } from "./i18n";
import { oneClick } from "./one-click";
import { apiGet, errorMessage, isConflict } from "./sdk";

// Questions waiting for an answer (issue 327): the number on the Reviews & questions menu link
// and on the page's Questions tab.

/** Under the page's own `["moderation", "questions"]` key, so answering refreshes it at once. */
export const UNANSWERED_KEY = ["moderation", "questions", "unanswered"];

/** How many questions wait for an answer; 0 until known, and for a role that cannot moderate. */
export function useUnansweredQuestions(enabled: boolean): number {
  const { data } = useQuery({
    queryKey: UNANSWERED_KEY,
    queryFn: () => apiGet<{ count: number }>("/admin/questions", { status: "pending", limit: 1 }),
    enabled,
    refetchInterval: 60_000,
  });
  return data?.count ?? 0;
}

/** Refused: the row is not as it was read any more (issue 427). Nothing was saved. */
export const isReviewChanged = (err: unknown) =>
  isConflict(err) && errorMessage(err) === REVIEW_CHANGED_MESSAGE;

export const CHANGED_TEXT: Record<"reviews" | "questions", Text> = {
  reviews: {
    en: "Nothing was saved: this review was changed meanwhile. Read it again, then decide.",
    bn: "কিছু সেভ হয়নি: এর মধ্যে এই রিভিউটি বদলানো হয়েছে। আবার পড়ে দেখুন, তারপর সিদ্ধান্ত নিন।",
  },
  questions: {
    en: "Nothing was saved: this question was changed meanwhile. Read it again, then decide.",
    bn: "কিছু সেভ হয়নি: এর মধ্যে এই প্রশ্নটি বদলানো হয়েছে। আবার পড়ে দেখুন, তারপর সিদ্ধান্ত নিন।",
  },
};

/** The ticked rows (id and version when ticked) that are still as they were then. */
export const stillTicked = (
  ticked: Readonly<Record<string, string>>,
  rows: readonly { id: string; updated_at: string }[],
): Record<string, string> =>
  Object.fromEntries(
    rows.filter((r) => ticked[r.id] === r.updated_at).map((r) => [r.id, r.updated_at]),
  );

/** How long the buttons wait after other rows came on the screen. */
const SETTLE_MS = 500;

/**
 * True while the rows, or what is in them, have just changed: a second click or Enter meant for
 * what was there before must not act on it unread.
 */
export function useSettling(rows: readonly { id: string; updated_at: string }[]): boolean {
  const now = rows.map((r) => `${r.id} ${r.updated_at}`).join();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(now), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [now]);
  return now !== settled;
}

/**
 * A button that acts at once. While the rows settle it ignores the press, and is not `disabled`:
 * Tab would skip it. Nor does the second click of a double-click act (`oneClick`).
 */
export const pressProps = (settling: boolean, run: () => void) => ({
  className: "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
  "aria-disabled": settling || undefined,
  onClick: oneClick(() => {
    if (!settling) run();
  }),
});

type Held<Row> = { row: Row; before: readonly string[] };

/**
 * The rows to draw: the list's, and in their old place those with unsaved text that left it
 * meanwhile (`gone`), so that what was typed is not lost. `before`: the rows above it then.
 */
export function withHeld<Row extends { id: string }>(
  rows: readonly Row[],
  held: readonly Held<Row>[],
) {
  const shown = rows.map((row) => ({ row, gone: false }));
  for (const { row, before } of held) {
    if (shown.some((s) => s.row.id === row.id)) continue;
    const above = shown.filter((s) => before.includes(s.row.id)).at(-1);
    shown.splice(above ? shown.indexOf(above) + 1 : 0, 0, { row, gone: true });
  }
  return shown;
}

export function useHeld<Row extends { id: string }>(rows: readonly Row[]) {
  const [held, setHeld] = useState<readonly Held<Row>[]>([]);
  const shown = withHeld(rows, held);
  return {
    shown,
    /** A row has unsaved text, or (null) no longer. */
    hold: (id: string, row: Row | null) => {
      const ids = shown.map((s) => s.row.id);
      setHeld((now) => [
        ...now.filter((h) => h.row.id !== id),
        ...(row ? [{ row, before: ids.slice(0, ids.indexOf(id)) }] : []),
      ]);
    },
    /** For another list, chosen by the person: what was typed in this one is dropped. */
    release: () => setHeld([]),
  };
}

/**
 * CSS that draws the count after the "Reviews & questions" menu link; nothing for zero. The
 * dashboard has no setting for a menu badge, so the link is matched by its address, as the menu
 * guard does. Only a whole positive number ever reaches the stylesheet.
 */
export function menuBadgeCss(count: unknown): string {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return "";
  const shown = count > 99 ? "99+" : String(count);
  return (
    `a[href="/app/reviews"]::after{content:"${shown}";margin-left:auto;padding:0 6px;` +
    "border-radius:9999px;font-size:12px;line-height:20px;font-weight:500;" +
    "background:var(--tag-orange-bg);color:var(--tag-orange-text)}"
  );
}
