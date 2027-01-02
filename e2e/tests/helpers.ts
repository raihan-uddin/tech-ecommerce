import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import {
  contentIndexable,
  parseContentDoc,
  parseFaq,
  type ContentDoc,
} from "../../apps/storefront/src/lib/content-doc.ts";
import { filterPages } from "../mock/fixtures.ts";

/** The dashboard H1 for this hour in Asia/Dhaka. */
export function accountGreeting(
  name: string,
  locale: "en" | "bn" = "en",
  date = new Date(),
): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Dhaka",
      hour: "numeric",
      hourCycle: "h23",
    }).format(date),
  );
  if (locale === "bn") {
    const part = hour < 12 ? "শুভ সকাল" : hour < 17 ? "শুভ বিকেল" : "শুভ সন্ধ্যা";
    return `${part}, ${name} 👋`;
  }
  const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  return `Good ${part}, ${name} 👋`;
}

// Shared steps for the cart and checkout journeys (mock Store API).

/** Add from the product page: phones use the sticky bar, desktop the buy box. */
export async function addFromProductPage(
  page: Page,
  path: string,
  isMobile: boolean,
  label = "Add to Cart",
) {
  await page.goto(path);
  const buttons = page.getByRole("button", { name: label, exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  // The drawer opens once the server action has added the line.
  const drawer = page.getByRole("dialog");
  await drawer.waitFor();
  return drawer;
}

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (matches the 10+ characters with a digit rule). */
export const PASSWORD = `camera-${"pass"}1`;

/** A customer ("Karim Ahmed") created straight on the mock Store API, and their session token. */
export async function newCustomer(request: APIRequestContext, phone: string, email?: string) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD },
  });
  const { token: registration } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { authorization: `Bearer ${registration}` },
    data: { first_name: "Karim", last_name: "Ahmed", email },
  });
  const login = await request.post(`${MOCK}/auth/customer/phonepass`, {
    data: { identifier: phone, password: PASSWORD },
  });
  return ((await login.json()) as { token: string }).token;
}

/** Sign that customer in through the login page, landing on `next` (an English path). */
export async function signIn(page: Page, phone: string, next: string) {
  await page.goto(`/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === next);
}

/**
 * The page keeps the height of a bar fixed at the bottom free when it scrolls to something
 * (issue 2507): not less than the bar and what is under it, and no more than a line of text over it.
 */
export async function expectRoomForBar(page: Page, bar: Locator): Promise<void> {
  await expect(bar).toBeVisible();
  const { y } = (await bar.boundingBox())!;
  const height = page.viewportSize()!.height - y;
  const room = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
  );
  expect(room).toBeGreaterThanOrEqual(Math.floor(height));
  expect(room).toBeLessThanOrEqual(height + 12);
}

/**
 * From now on every press that adds to the cart reaches the server twice, as when the browser sends
 * a lost request again (issue 2083), and the page gets the answer to the second one. Returns how
 * many presses there were.
 */
export async function sendAddsTwice(page: Page): Promise<() => number> {
  let presses = 0;
  await page.route("**/*", async (route) => {
    const req = route.request();
    // An action with the id of a press.
    const adds = req.headers()["next-action"] && /\b[0-9a-f]{32}\b/.test(req.postData() ?? "");
    if (req.method() !== "POST" || !adds) return route.fallback();
    presses++;
    const answers = await Promise.all([route.fetch(), route.fetch()]);
    await route.fulfill({ response: answers[1]! });
  });
  return () => presses;
}

/**
 * Stall script responses until `release`. The document still renders, so a shopper can change a
 * server-rendered control before React hydrates (issue 1044). Call `release` when that choice is
 * made; a second call does nothing.
 */
export async function holdScripts(page: Page): Promise<() => void> {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let opened = false;
  const release = () => {
    if (opened) return;
    opened = true;
    open();
  };
  await page.route("**/*", async (route) => {
    const req = route.request();
    const script =
      req.resourceType() === "script" ||
      /\/_next\/static\/chunks\/[^?]*\.js(?:\?|$)/.test(req.url());
    if (script) await gate;
    await route.continue();
  });
  return release;
}

// axe-core, run inside the page (page.evaluate is not subject to the site's CSP).
export const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

export interface AxeViolation {
  id: string;
  impact: string | null;
  nodes: string[];
}

/** Every text of the shop as `namespace.key`: what next-intl shows when a text is missing. */
const messageKeys: string[] = [];
const collectKeys = (tree: object, prefix = "") => {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") messageKeys.push(prefix + key);
    else collectKeys(value as object, `${prefix}${key}.`);
  }
};
collectKeys(
  JSON.parse(
    readFileSync(new URL("../../apps/storefront/messages/en.json", import.meta.url), "utf8"),
  ) as object,
);

/**
 * Keys on the current page where a text should be, seen or read aloud: a client component whose
 * texts its page does not send to the browser shows "checkout.openTitle" (issue 1887).
 */
export const rawMessageKeys = (page: Page): Promise<string[]> =>
  page.evaluate((keys) => {
    const known = new Set(keys);
    const texts: string[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (el.matches("script, style, noscript, template")) continue;
      for (const node of el.childNodes) if (node instanceof Text) texts.push(node.data);
      for (const name of ["aria-label", "alt", "title", "placeholder"]) {
        texts.push(el.getAttribute(name) ?? "");
      }
    }
    return [...new Set(texts.flatMap((text) => text.match(/\w+(?:\.\w+)+/g) ?? []))].filter(
      (word) => known.has(word),
    );
  }, messageKeys);

/**
 * axe violations on the current page: WCAG 2 A/AA and best practice (issue 799).
 * The colour-contrast rule alone is off: the shop carries Figma's exact muted, success and
 * danger colours, which are below AA (owner, 4 Dec 2026, issue 933). The tokens build reports
 * those pairs as advisory. A message key instead of its text is a violation here too, so every
 * page that is scanned is also checked for that.
 */
export async function axeViolations(page: Page): Promise<AxeViolation[]> {
  // Metadata is streamed: after a server action re-renders the page, the title can be absent for
  // a moment (seen on CI). Scan the settled page.
  await page.waitForFunction(() => document.title !== "");
  const keys = await rawMessageKeys(page);
  await page.evaluate(axeSource);
  const violations = await page.evaluate(async () => {
    type Result = { id: string; impact: string | null; nodes: { target: unknown[] }[] };
    const axe = (
      window as unknown as {
        axe: { run(c: Document, o: object): Promise<{ violations: Result[] }> };
      }
    ).axe;
    const { violations } = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      },
      rules: { "color-contrast": { enabled: false } },
    });
    return violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
    }));
  });
  return keys.length
    ? [...violations, { id: "message-key-instead-of-text", impact: "critical", nodes: keys }]
    : violations;
}

/**
 * No unfilled {{placeholder}} where a shopper or a search engine sees it: the rendered body, the
 * title, and the description and Open Graph tags. (The page source also carries the intl messages,
 * whose ICU plurals contain "{{n}", so it is not checked whole.)
 */
export async function expectNoPlaceholders(page: Page): Promise<void> {
  const head = await page.evaluate(() => [
    document.title,
    ...[
      'meta[name="description"]',
      'meta[property="og:title"]',
      'meta[property="og:description"]',
    ].map((sel) => document.querySelector(sel)?.getAttribute("content") ?? ""),
  ]);
  const body = await page.locator("body").innerText();
  for (const text of [...head, body]) expect(text).not.toContain("{{");
}

type L10n = { en: string; bn: string };

interface ClientShape {
  features?: { installation?: boolean; quantityPrices?: boolean };
  home?: {
    featuredSubtitle?: L10n;
    heroSlides?: { category?: string }[];
    promoBanners?: { category: string }[];
    heroBanners?: { category: string; title: { en: string; bn?: string }; artwork?: boolean }[];
    menuPromos?: { category: string }[];
    shopByNeed?: unknown[];
  };
}

/** `clients/<CLIENT>/client.json`, or null when CLIENT is unset or the file cannot be read. */
export function clientConfig(): ClientShape | null {
  const id = process.env.CLIENT;
  if (!id) return null;
  try {
    return JSON.parse(
      readFileSync(new URL(`../../clients/${id}/client.json`, import.meta.url), "utf8"),
    ) as ClientShape;
  } catch {
    return null;
  }
}

/** The client's palettes (`clients/<CLIENT>/theme.json`): the first is the one it is built with. */
export function palettes(): string[] {
  const file = new URL(`../../clients/${process.env.CLIENT}/theme.json`, import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as { themes: { id: string }[] }).themes.map(
    (t) => t.id,
  );
}

/**
 * After a theme publish (issue 1454: served stale once while it refreshes), until each path
 * answers from a fresh render. The first request gets the old page and starts the refresh.
 */
export async function freshen(request: APIRequestContext, paths: readonly string[]) {
  for (const path of paths) {
    await expect
      .poll(async () => (await request.get(path)).headers()["x-nextjs-cache"], { message: path })
      .not.toBe("STALE");
  }
}

/**
 * What "Publish" in Theme & Layout does, against the mock: the Store API answers `theme` (null =
 * nothing published) and the storefront's `theme` tag is dropped (needs REVALIDATE_SECRET). A real
 * publish drops `theme` only, so the first request after it still gets the old page (served stale
 * while it refreshes, issue 1454; `theme.spec.ts` checks that). Tests that look at once also drop
 * `settings`, which expires pages at once, so every page they open is already the new look.
 * `tags` overrides that, as a real publish would send it.
 */
export async function publishTheme(
  request: APIRequestContext,
  theme: object | null,
  tags: string[] = ["theme", "settings"],
) {
  const mock = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
  await request.post(`${mock}/__mock/theme`, theme ? { data: theme } : {});
  const body = JSON.stringify({ tags });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", process.env.REVALIDATE_SECRET!)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature": `sha256=${signature}`,
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

/**
 * Whether this build installs. With no CLIENT, the historical suite is a shop that installs, so
 * those assertions stay as they are.
 */
export function clientInstalls(): boolean {
  const client = clientConfig();
  if (!client) return true;
  return client.features?.installation === true;
}

/** Whether this build shows bulk prices (issue 905). With no CLIENT it does not. */
export function clientHasBulkPrices(): boolean {
  return clientConfig()?.features?.quantityPrices === true;
}

/** The hero assertions were written for a home whose first slide is the IP camera category. */
export function ipCameraHome(): boolean {
  const client = clientConfig();
  if (!client) return true;
  return client.home?.heroSlides?.[0]?.category === "ip-camera";
}

/**
 * The client's own files, read the way the storefront build reads them, so that an assertion
 * about a client's words or layout choices follows the client under test (issue 818). CLIENT must
 * be the client the storefront was built for.
 */
function clientFile(path: string): string | undefined {
  const id = process.env.CLIENT;
  if (!id) throw new Error("set CLIENT to the client the storefront under test was built for");
  const file = new URL(`../../clients/${id}/${path}`, import.meta.url);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** `home` of the client's client.json: slides, banners and the optional home sections. */
export function clientHome(): NonNullable<ClientShape["home"]> {
  return (JSON.parse(clientFile("client.json")!) as ClientShape).home ?? {};
}

/**
 * The entries of a client.json list (hero slides, promo banners) whose category the mock
 * catalogue has: the home page leaves the others out, so that nothing links to a missing page.
 */
export async function inCatalogue<T extends { category?: string }>(
  request: APIRequestContext,
  entries: readonly T[] = [],
): Promise<T[]> {
  const res = await request.get(`${MOCK}/store/product-categories?limit=500`);
  const { product_categories } = (await res.json()) as { product_categories: { handle: string }[] };
  const handles = new Set(product_categories.map((c) => c.handle));
  return entries.filter((e) => e.category !== undefined && handles.has(e.category));
}

/**
 * Whether the shop has the landing page `/{category path}/{brand}`. Staff keep the list in admin
 * (issue 859), so it is the same for every client here: the mock's `GET /store/filter-pages`.
 */
export function hasFilterPage(category: string, brand: string): boolean {
  return filterPages.some((p) => p.category === category && p.brand === brand);
}

/** The client's info page as the storefront reads it: `content/<slug>.<locale>.md`. */
export function clientPage(slug: string, locale: "en" | "bn" = "en"): ContentDoc {
  const file = `content/${slug}.${locale}.md`;
  const text = clientFile(file);
  if (text === undefined) throw new Error(`this client has no ${file}`);
  return parseContentDoc(text, file);
}

/** Approved text is indexable and in the sitemaps; a draft or placeholder page is noindex. */
export function pageIndexable(slug: string, locale: "en" | "bn" = "en"): boolean {
  return contentIndexable(clientPage(slug, locale));
}

/** Markdown inline text as the browser prints it: link text only, no emphasis marks. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*/g, "")
    .trim();
}

/** The headings of one level in a page body, as plain text. */
export function pageHeadings(body: string, level: number): string[] {
  const mark = `${"#".repeat(level)} `;
  return body
    .split("\n")
    .filter((line) => line.startsWith(mark))
    .map((line) => line.slice(mark.length).trim());
}

/** The client's FAQ: each question with its Markdown answer, in page order. */
export function clientFaq(locale: "en" | "bn" = "en") {
  return parseFaq(clientPage("faq", locale).body).groups.flatMap((g) => g.items);
}

/** True when `clients/<CLIENT>/content/<slug>.<locale>.md` exists. No CLIENT: assume the pages are there. */
export function clientHasContent(slug: string, locale: "en" | "bn" = "en"): boolean {
  const id = process.env.CLIENT;
  if (!id) return true;
  return existsSync(new URL(`../../clients/${id}/content/${slug}.${locale}.md`, import.meta.url));
}

/** The searchable upazila / thana field (issue 1297), once the district's list has loaded. */
export function areaField(scope: Page | Locator, label: string) {
  return scope.getByRole("combobox", { name: label, exact: true });
}

/**
 * Types an upazila / thana that is not on the district's list (issue 1283) and keeps it with the
 * list's last item, "Use “…” as my area" (issue 1297).
 */
export async function typeArea(scope: Page | Locator, label: string, value: string) {
  const field = areaField(scope, label);
  await field.fill(value);
  await scope.getByRole("option", { name: `“${value}”` }).click();
  await expect(field).toHaveValue(value);
}

/**
 * The "Prices updated …" pill for a stamp `days` Dhaka calendar days old (issue 976), as a
 * pattern. In the first 45 minutes after Dhaka midnight a stamp fetched before midnight is one
 * day older by the time the page renders, so the next day's label is accepted too there (a run
 * straddling midnight failed on 17 Dec). The rest of the day the label must match exactly.
 */
export function pricesUpdated(days: number, locale: "en" | "bn" = "en"): RegExp {
  const label = (d: number) =>
    locale === "en"
      ? d === 0
        ? "Prices updated today"
        : d === 1
          ? "Prices updated yesterday"
          : `Prices updated ${d} days ago`
      : d === 0
        ? "আজ দাম আপডেট হয়েছে"
        : d === 1
          ? "গতকাল দাম আপডেট হয়েছে"
          : `${d} দিন আগে দাম আপডেট হয়েছে`;
  const now = new Date();
  const dhakaMinutes = ((now.getUTCHours() + 6) % 24) * 60 + now.getUTCMinutes();
  const labels = dhakaMinutes < 45 ? [label(days), label(days + 1)] : [label(days)];
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(?:${labels.map(escape).join("|")})$`);
}

/**
 * "Expected around 5 January" (issue 319) as the storefront words it for the mock product
 * `handle`, read from the mock itself: its dates are relative to the day it started.
 */
export async function expectedAround(
  request: APIRequestContext,
  handle: string,
  locale: "en" | "bn",
): Promise<string> {
  const mock = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
  const res = await request.get(`${mock}/store/products?handle=${handle}`);
  const { products } = (await res.json()) as { products: { expected_date?: string }[] };
  const date = products[0]?.expected_date;
  if (!date) throw new Error(`the mock has no expected_date for ${handle}`);
  const day = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
  return locale === "bn" ? `${day} নাগাদ স্টকে আসতে পারে` : `Expected around ${day}`;
}

/**
 * Texts inside `selector` below AA contrast, in the light and in the dark theme: for parts that
 * use none of the muted, success and danger colours `axeViolations` leaves out.
 */
export async function lowContrast(page: Page, selector: string): Promise<string[]> {
  await page.evaluate(axeSource);
  const root = page.locator("html");
  const before = await root.getAttribute("data-appearance");
  const found: string[] = [];
  for (const theme of ["light", "dark"]) {
    await root.evaluate((el, value) => el.setAttribute("data-appearance", value), theme);
    const nodes = await page.evaluate(async (within) => {
      // Colours that fade in are measured once they have settled.
      await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)));
      type Result = { nodes: { target: unknown[]; failureSummary?: string }[] };
      const axe = (
        window as unknown as {
          axe: { run(c: string, o: object): Promise<{ violations: Result[] }> };
        }
      ).axe;
      const { violations } = await axe.run(within, {
        runOnly: { type: "rule", values: ["color-contrast"] },
      });
      return violations.flatMap((v) =>
        v.nodes.map((n) => `${n.target.join(" ")}: ${n.failureSummary}`),
      );
    }, selector);
    found.push(...nodes.map((n) => `${theme}: ${n}`));
  }
  await root.evaluate((el, value) => el.setAttribute("data-appearance", value!), before);
  return found;
}
