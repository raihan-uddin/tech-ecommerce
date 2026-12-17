# GA4: AI answers and organic search channels (#561)

One-time setup in each client's own GA4 property, after the measurement id is saved in admin
(Settings → Integrations) and the shop is live. About 15 minutes. Needs the Editor role on the
GA4 property. Nothing here is client-specific; repeat it for every installation.

## What the shop sends

GA4 loads for every visitor on the production domain once a measurement id is saved
(`shouldLoadGa` in `apps/storefront/src/lib/consent.ts`). That is the owner decision of
14 Dec 2026: Consent Mode for every production visitor. Until the visitor accepts,
analytics storage stays denied and GA4 sends cookieless pings. Accept turns on analytics
storage only. Ads signals stay denied. Reject, or no choice, stays cookieless. Staging,
previews, localhost, and the password-reset page do not load the tag.

When a visit lands from an AI answer engine, that same load queues the AI parameters
(`gtagQueue` in `consent.ts`, using `apps/storefront/src/lib/ai-referral.ts`), including
while the visitor has not chosen yet. The queue adds:

- `ai_source` on every event of that page load (for example `chatgpt.com`, `perplexity.ai`,
  `gemini.google.com`, `copilot.microsoft.com`, `claude.ai`, `deepseek.com`), and
- one `ai_referral` event with the same `ai_source`.

It is detected from the referrer, or from `utm_source` when the engine strips the referrer
(ChatGPT adds `utm_source=chatgpt.com`). The list of engines is `AI_SOURCES` in that file. No new
domains are contacted and the Content Security Policy is unchanged.

GA4 still records the session source (`chatgpt.com / referral` and so on) on its own, so the
channel group below works even for visits before this change.

## 1. Register the custom dimension

Admin → Data display → Custom definitions → Create custom dimension:

| Field | Value |
|---|---|
| Dimension name | AI source |
| Scope | Event |
| Event parameter | `ai_source` |

Data appears from the day it is registered (not before), usually within 24 to 48 hours.

## 2. Mark `ai_referral` as a key event (optional)

Admin → Data display → Events: once `ai_referral` has appeared, switch on "Mark as key event" if
the owner wants AI visits counted on the key events report.

## 3. Create the "AI answers" channel

Admin → Data display → Channel groups → Create new channel group:

1. Name: `Channels with AI answers`. Start from a copy of the Default Channel Group.
2. Add new channel **AI answers** with the condition **Source** *matches regex*:

   ```
   ^(.*\.)?(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|copilot\.cloud\.microsoft|claude\.ai|deepseek\.com|meta\.ai|grok\.com|you\.com|phind\.com|poe\.com)$
   ```

   Keep it in step with `AI_SOURCES` in `ai-referral.ts`.
3. **Reorder** so AI answers sits **above** Referral and Organic Search. GA4 takes the first
   matching rule; below Referral it never matches.
4. Save. The group applies to past data too, so the channel shows earlier AI visits.

Organic search needs no change: the copied default group already has **Organic Search** (Google,
Bing and other engines) and keeps it separate from AI answers.

## 4. Saved explorations

Explore → Blank exploration, set the comparison or dimension to the new channel group
(*Session custom channel group → Channels with AI answers*):

| Exploration | Rows | Values | Filter |
|---|---|---|---|
| AI referrals | Session source, AI source, Landing page | Sessions, Engaged sessions, Key events | Channel = AI answers |
| Organic landing pages | Landing page + query string | Sessions, Engagement rate, Key events | Channel = Organic Search |
| Revenue by channel | Session channel (Channels with AI answers) | Sessions, Purchases, Purchase revenue | none |

Share each exploration with the property so other users see it.

## Check

1. On the live production shop, open it from a ChatGPT answer link, or visit
   `https://<shop domain>/?utm_source=chatgpt.com`. The tag loads either way. Without Accept
   the hit is cookieless. Localhost does not load GA4.
2. GA4 → Admin → DebugView (or Realtime): the `ai_referral` event shows with
   `ai_source = chatgpt.com`.
3. After a day, Reports → Acquisition → Traffic acquisition, switched to the new channel group,
   lists **AI answers** as its own row. That row appears only after a person creates the
   channel group in section 3. The shop does not create it.
