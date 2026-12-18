# GA4: Web Vitals from real visitors (#555)

One-time setup in each client's own GA4 property, after the measurement id is saved in admin (Settings → Integrations) and the shop is live. About 10 minutes. Needs the Editor role on the GA4 property. Nothing here is client-specific; repeat it for every installation.

## What the shop sends

On the production domain, every page view sends one `web_vitals` event per metric (`apps/storefront/src/components/analytics/WebVitals.tsx`, values from `lib/web-vitals.ts`). It uses the gtag.js the shop already loads (Consent Mode: cookieless until the visitor accepts), so no new script, host or cookie. Every page view reports; there is no sampling.

| Parameter | Meaning |
|---|---|
| `metric_name` | `LCP`, `INP`, `CLS`, `FCP` or `TTFB` |
| `metric_value` | Milliseconds, whole numbers; CLS is multiplied by 1000 (0.073 → 73) |
| `metric_rating` | `good`, `needs-improvement` or `poor` (Google's thresholds) |
| `metric_id` | One id per page view and metric, to count each only once |
| `page_type` | `home`, `category`, `product`, `search`, `cart`, `checkout`, `brand`, `info`, … or `other` |
| `locale` | `en` or `bn` |
| `client` | The client id from `client.json` |
| `navigation_type` | `navigate`, `reload`, `back-forward`, … |

Nothing about the visitor or the page address is sent.

## 1. Register the custom definitions

Admin → Data display → Custom definitions.

**Custom dimensions** (scope: Event), one per row:

| Dimension name | Event parameter |
|---|---|
| Page type | `page_type` |
| Metric name | `metric_name` |
| Metric rating | `metric_rating` |
| Locale | `locale` |

**Custom metric** (scope: Event; unit of measurement: Standard):

| Metric name | Event parameter |
|---|---|
| Metric value | `metric_value` |

GA4 shows the new dimensions in reports from the day they are registered (not for earlier events), and needs about 24 to 48 hours of traffic.

## 2. Report by page type

Explore → Free form:

- **Rows:** Page type. **Columns:** Metric name.
- **Values:** Metric value (average) and Event count.
- **Filter:** Event name exactly matches `web_vitals`.
- Optional second table: Rows = Page type, Columns = Metric rating, Values = Event count, to see the share of `poor`.

Name it "Web Vitals by page type".

## Check

- Reports → Realtime → Event count by Event name: `web_vitals` shows within a minute of opening the shop in a browser (any consent choice).
- After a day, the exploration shows LCP, INP and CLS per page type. Targets (docs/technical-seo-spec.md): LCP < 2.5 s (2500), INP < 200 ms, CLS < 0.1 (100).
