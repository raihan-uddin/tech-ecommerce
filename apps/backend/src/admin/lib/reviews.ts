import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./sdk";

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
