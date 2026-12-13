/**
 * Crawlers the SEO Center can switch off in robots.txt (issue 520, seo-research §4.10). Shared by
 * the setting's validation (backend), the Store API and the storefront's robots.txt; no imports,
 * so every app can load it. Every crawler is allowed unless the shop blocks it.
 *
 * `search`: search engines and AI answer engines. Blocking one takes the shop out of that
 * engine's results or answers. `training`: model-training crawlers, the shop's own choice.
 */
export const CRAWLERS = [
  { id: "googlebot", userAgent: "Googlebot", group: "search" },
  { id: "bingbot", userAgent: "Bingbot", group: "search" },
  { id: "oai_searchbot", userAgent: "OAI-SearchBot", group: "search" },
  { id: "chatgpt_user", userAgent: "ChatGPT-User", group: "search" },
  { id: "perplexitybot", userAgent: "PerplexityBot", group: "search" },
  { id: "perplexity_user", userAgent: "Perplexity-User", group: "search" },
  { id: "claude_searchbot", userAgent: "Claude-SearchBot", group: "search" },
  { id: "claude_user", userAgent: "Claude-User", group: "search" },
  { id: "gptbot", userAgent: "GPTBot", group: "training" },
  { id: "google_extended", userAgent: "Google-Extended", group: "training" },
  { id: "claudebot", userAgent: "ClaudeBot", group: "training" },
  { id: "ccbot", userAgent: "CCBot", group: "training" },
] as const;

export type CrawlerId = (typeof CRAWLERS)[number]["id"];
export const CRAWLER_IDS = CRAWLERS.map((c) => c.id) as [CrawlerId, ...CrawlerId[]];

/** The robots.txt user-agent names of the blocked crawlers, in registry order; unknown ids dropped. */
export function blockedUserAgents(blocked: readonly string[] | undefined): string[] {
  const set = new Set(blocked ?? []);
  return CRAWLERS.filter((c) => set.has(c.id)).map((c) => c.userAgent);
}
