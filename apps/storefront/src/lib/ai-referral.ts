// AI answer engines as their own analytics channel (#561). GA4 files a visit from chatgpt.com or
// perplexity.ai under "Referral" (or "Organic Search" for some), so the shop tags such a landing
// with an `ai_source` parameter, and the GA4 property groups those sessions into an "AI answers"
// channel (docs/runbooks/ga4-ai-channel.md). Runs only where GA4 runs: after consent.

/** Hostname (or a parent domain of it) → the source name sent to GA4. */
export const AI_SOURCES: Readonly<Record<string, string>> = {
  "chatgpt.com": "chatgpt.com",
  "chat.openai.com": "chatgpt.com",
  "openai.com": "chatgpt.com",
  "perplexity.ai": "perplexity.ai",
  "gemini.google.com": "gemini.google.com",
  "bard.google.com": "gemini.google.com",
  "copilot.microsoft.com": "copilot.microsoft.com",
  "copilot.cloud.microsoft": "copilot.microsoft.com",
  "claude.ai": "claude.ai",
  "chat.deepseek.com": "deepseek.com",
  "deepseek.com": "deepseek.com",
  "meta.ai": "meta.ai",
  "grok.com": "grok.com",
  "you.com": "you.com",
  "phind.com": "phind.com",
  "poe.com": "poe.com",
};

/** The AI source for a hostname, matching the host itself or any parent domain in the list. */
function sourceForHost(host: string): string | null {
  const parts = host.toLowerCase().replace(/\.+$/, "").split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const hit = AI_SOURCES[parts.slice(i).join(".")];
    if (hit) return hit;
  }
  return null;
}

/**
 * The AI answer engine that sent this visit, or null. Reads the referrer first; some engines
 * strip it but add `utm_source` (ChatGPT adds `utm_source=chatgpt.com`), so that is checked too.
 * A referrer from the shop itself is never an AI source; a tagged link (utm_source) still counts,
 * as GA4 itself starts a new session on campaign parameters.
 */
export function aiReferralSource(
  referrer: string | null | undefined,
  search: string | null | undefined,
  ownHost?: string,
): string | null {
  if (referrer) {
    try {
      const host = new URL(referrer).hostname;
      const own = !!ownHost && host.toLowerCase() === ownHost.toLowerCase().replace(/:\d+$/, "");
      const hit = own ? null : sourceForHost(host);
      if (hit) return hit;
    } catch {
      // Not a URL: fall through to utm_source.
    }
  }
  const utm = new URLSearchParams(search ?? "").get("utm_source")?.trim();
  if (!utm) return null;
  // utm_source is usually a bare domain ("chatgpt.com") or a name ("perplexity").
  const asHost = utm.includes(".") ? utm : `${utm}.ai`;
  return sourceForHost(asHost) ?? sourceForHost(`${utm}.com`);
}
