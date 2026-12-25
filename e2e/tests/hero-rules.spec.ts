import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { axeViolations, clientHome, inCatalogue } from "./helpers.ts";

// Dynamic hero rules (issue 139): a slide for an audience and an A/B alternative of the first
// slide, saved in admin → Home banners. The cached home page is the same bytes for every visitor
// (ADR 0006); the visitor's own slides are picked in the browser, from signals kept there only
// after consent. Changes the home banners shop-wide on the mock, so it runs in the serial
// shop-settings chain (playwright.config.ts), on both widths itself.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const baseUrl = new URL(BASE);
/** The client's production host, where gtag loads; mapped to the storefront under test. */
const domain: string = process.env.CLIENT
  ? (
      JSON.parse(
        readFileSync(
          new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url),
          "utf8",
        ),
      ) as { domains: string[] }
    ).domains[0]!
  : "example.invalid";
const prod = `http://${domain}:${baseUrl.port || 80}`;
// No saved cookie choice: each test says who the visitor is.
test.use({
  storageState: { cookies: [], origins: [] },
  launchOptions: { args: [`--host-resolver-rules=MAP ${domain} ${baseUrl.hostname}`] },
});
/** A top-level category of the mock catalogue: the one the audience slide asks about. */
const VIEWED = "recorder";
/** One of its sub-categories. */
const VIEWED_CHILD = "nvr";
const FOR_YOU = { en: "Recorders picked for you", bn: "আপনার জন্য বাছাই করা রেকর্ডার" };
const FOR_YOU_TAB = { en: "For you", bn: "আপনার জন্য" };
const B_TITLE = { en: "The same offer, said another way", bn: "একই অফার, অন্যভাবে বলা" };
const GRANTED = { tn_consent: "granted" };
/** Today in Asia/Dhaka (YYYY-MM-DD), as the shop counts a visitor's first day. */
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
const returning = (extra: object = {}) => ({
  ...GRANTED,
  tn_hero: JSON.stringify({ seen: "2026-01-01", last: TODAY, cats: [VIEWED], ...extra }),
});

type Slide = {
  category: string;
  title: { en: string; bn?: string };
  image?: string;
  imageMobile?: string;
  [k: string]: unknown;
};
let base: Slide[] = [];
/** Another slide's photos for the B version, when the first slide has a photo. */
const otherPhotos = () => {
  const other = base.find((s) => s.image && s.image !== base[0]!.image);
  return base[0]!.image && other
    ? { image: other.image, ...(other.imageMobile ? { imageMobile: other.imageMobile } : {}) }
    : {};
};
const forYou = () => ({
  ...base[1]!,
  tab: FOR_YOU_TAB,
  title: FOR_YOU,
  audience: { segment: "returning", category: VIEWED },
});
/** The first slide has a B version; the audience slide is second. */
const AB = () => ({
  heroSlides: [
    { ...base[0]!, alternative: { title: B_TITLE, ...otherPhotos() } },
    forYou(),
    ...base.slice(1),
  ],
});
/** The audience slide is saved first: for its audience it replaces the page's first slide. */
const AUDIENCE_FIRST = () => ({ heroSlides: [forYou(), ...base] });

async function save(request: APIRequestContext, value: object | null) {
  await request.post(`${MOCK}/__mock/home-banners`, value ? { data: value } : {});
  const body = JSON.stringify({ tags: ["settings"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

/** What the visitor's browser already holds (set once: the shop's own writes are kept). */
async function asVisitor(page: Page, storage: Record<string, string>) {
  await page.addInitScript((s) => {
    if (window.sessionStorage.getItem("e2e-seeded")) return;
    window.sessionStorage.setItem("e2e-seeded", "1");
    for (const [k, v] of Object.entries(s)) window.localStorage.setItem(k, v);
  }, storage);
}
const stored = (page: Page, key: string) =>
  page.evaluate((k) => window.localStorage.getItem(k), key);
const h1 = (page: Page) => page.locator("main h1").first();
/** The hero's slide headings with that title, shown or not (photo slides show one at a time). */
const slideTitled = (page: Page, title: string) =>
  page.locator("main section").first().locator("h1, h2").filter({ hasText: title });
/** Long enough for the rules to have run on a page that should not change. */
const settle = (page: Page) => page.waitForTimeout(1200);

test.beforeAll(async ({ request }) => {
  base = (await inCatalogue(request, clientHome().heroSlides)) as Slide[];
});
test.afterAll(async ({ request }) => {
  await save(request, null);
});

for (const view of [
  { name: "desktop", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  { name: "mobile", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]) {
  test.describe(view.name, () => {
    test.use({ viewport: view.viewport, isMobile: view.isMobile, hasTouch: view.hasTouch });
    test.beforeEach(() => {
      test.skip(base.length < 2, "this client has fewer than two hero slides in the catalogue");
    });

    test("the cached home page is the same bytes for every visitor (EN and বাংলা)", async ({
      page,
      browser,
      request,
    }) => {
      await save(request, AB());
      for (const path of ["/", "/bn"]) {
        const plain = await playwrightRequest.newContext({ baseURL: BASE });
        // One read to let a refresh finish; the comparison follows on the settled page.
        await expect
          .poll(async () => (await plain.get(path)).headers()["x-nextjs-cache"])
          .not.toBe("STALE");
        const anonymous = await plain.get(path);
        // Cookies named as a server-side version would name them: ignored.
        const withCookies = await plain.get(path, {
          headers: {
            cookie: `seen=1; viewed_cats=${VIEWED}; ab=b; tn_consent=granted; tn_hero=${encodeURIComponent(returning({ ab: "b" }).tn_hero)}`,
          },
        });
        await asVisitor(page, returning({ ab: "b" }));
        const asReturningB = await page.goto(path);
        const html = await anonymous.text();
        expect(await withCookies.text()).toBe(html);
        expect(await asReturningB!.text()).toBe(html);
        for (const res of [anonymous, withCookies]) {
          expect(res.headers()["set-cookie"]).toBeUndefined();
          expect(res.headers()["vary"] ?? "").not.toMatch(/cookie/i);
          expect(res.headers()["cache-control"]).toMatch(/s-maxage=\d+/);
        }
        await plain.dispose();

        // Without scripts the page is the everyone list: the A version first, no audience slide.
        const noJs = await browser.newContext({
          javaScriptEnabled: false,
          viewport: view.viewport,
        });
        const still = await noJs.newPage();
        await still.goto(BASE + path);
        const locale = path === "/bn" ? "bn" : "en";
        await expect(h1(still)).toHaveText(base[0]!.title[locale] ?? base[0]!.title.en);
        await expect(slideTitled(still, FOR_YOU[locale])).toHaveCount(0);
        await noJs.close();
      }
    });

    test("A/B: the B half gets the alternative, the A half the slide as saved", async ({
      page,
      context,
    }) => {
      await asVisitor(page, returning({ ab: "b" }));
      await page.goto("/");
      await expect(h1(page)).toHaveText(B_TITLE.en);
      await page.goto("/bn");
      await expect(h1(page)).toHaveText(B_TITLE.bn);

      const a = await context.newPage();
      await a.goto("/");
      await a.evaluate(
        (v) => window.localStorage.setItem("tn_hero", v),
        returning({ ab: "a" }).tn_hero,
      );
      await a.reload();
      await settle(a);
      await expect(h1(a)).toHaveText(base[0]!.title.en);
    });

    test("A/B: the half is drawn once and stays across reloads", async ({ page }) => {
      await asVisitor(page, GRANTED);
      await page.goto("/");
      await expect.poll(() => stored(page, "tn_hero")).toMatch(/"ab":"[ab]"/);
      const half = (JSON.parse((await stored(page, "tn_hero"))!) as { ab: string }).ab;
      const title = half === "b" ? B_TITLE.en : base[0]!.title.en;
      for (let i = 0; i < 3; i++) {
        await page.reload();
        await expect(h1(page)).toHaveText(title);
        expect((JSON.parse((await stored(page, "tn_hero"))!) as { ab: string }).ab).toBe(half);
      }
    });

    test("a returning visitor who viewed the category gets its slide; others do not", async ({
      page,
      context,
    }) => {
      // Recorded on the category page itself, after consent.
      await asVisitor(page, {
        ...GRANTED,
        tn_hero: JSON.stringify({ seen: "2026-01-01", last: TODAY, cats: [], ab: "a" }),
      });
      await page.goto(`/${VIEWED}`);
      await expect.poll(() => stored(page, "tn_hero")).toContain(`"cats":["${VIEWED}"]`);
      // A sub-category counts for its parent: after it alone, the parent's slide shows too.
      await page.evaluate(
        (v) => window.localStorage.setItem("tn_hero", v),
        JSON.stringify({ seen: "2026-01-01", last: TODAY, cats: [], ab: "a" }),
      );
      await page.goto(`/${VIEWED}/${VIEWED_CHILD}`);
      await expect
        .poll(() => stored(page, "tn_hero"))
        .toContain(`"cats":["${VIEWED}","${VIEWED_CHILD}"]`);
      await page.goto("/");
      const slide = slideTitled(page, FOR_YOU.en);
      await expect(slide).toHaveCount(1);
      // Saved second, it is the second slide; the page's first slide stays first.
      await expect(h1(page)).toHaveText(base[0]!.title.en);
      await expect(page.locator("main section").first().locator("h1, h2").nth(1)).toHaveText(
        FOR_YOU.en,
      );

      // Returning without that category, and a visitor on their first day: the everyone list.
      for (const hero of [
        { seen: "2026-01-01", last: TODAY, cats: ["network"], ab: "a" },
        { seen: TODAY, last: TODAY, cats: [VIEWED], ab: "a" },
      ]) {
        const other = await context.newPage();
        await other.goto("/");
        await other.evaluate(
          (v) => window.localStorage.setItem("tn_hero", v),
          JSON.stringify(hero),
        );
        await other.reload();
        await settle(other);
        await expect(slideTitled(other, FOR_YOU.en)).toHaveCount(0);
        await expect(h1(other)).toHaveText(base[0]!.title.en);
        await other.close();
      }
    });

    test("without consent nothing is stored and the page keeps the everyone slides", async ({
      page,
      context,
    }) => {
      for (const choice of [null, "denied"]) {
        const p = await context.newPage();
        if (choice) await asVisitor(p, { tn_consent: choice });
        await p.goto(`/${VIEWED}`);
        await p.goto("/");
        await settle(p);
        expect(await stored(p, "tn_hero")).toBeNull();
        expect(await p.evaluate(() => document.cookie)).not.toMatch(/seen|viewed|tn_hero|ab=/);
        await expect(h1(p)).toHaveText(base[0]!.title.en);
        await expect(slideTitled(p, FOR_YOU.en)).toHaveCount(0);
        await p.close();
      }
      // A visitor who rejects later loses what was stored.
      await asVisitor(page, returning({ ab: "b" }));
      await page.goto(`/${VIEWED}`);
      await page.evaluate(() => window.localStorage.setItem("tn_consent", "denied"));
      await page.reload();
      await expect.poll(() => stored(page, "tn_hero")).toBeNull();
    });

    test("a new first slide moves nothing: CLS 0, and the LCP picture is the page's own", async ({
      page,
      context,
      browser,
      request,
    }) => {
      await save(request, AUDIENCE_FIRST());
      const vitals = async (p: Page, storage: Record<string, string>, title: string) => {
        await asVisitor(p, storage);
        // Without web fonts: their late swap nudges the header's menu by a fraction of a pixel on
        // some builds, rules or not, and would hide what this test is about.
        await p.route(/\.woff2?(\?|$)/, (route) => route.abort());
        // And the page in one piece: a busy machine can paint a half-received page, and then the
        // rest of the top bar moves what is there by a few thousandths, slide change or not.
        await p.route(`${BASE}/`, async (route) =>
          route.fulfill({ response: await route.fetch() }),
        );
        await p.addInitScript(() => {
          const v = { cls: 0, lcp: [] as { at: number; what: string }[], swapAt: 0, first: "" };
          (window as unknown as { __v: typeof v }).__v = v;
          new PerformanceObserver((l) => {
            for (const e of l.getEntries() as (PerformanceEntry & {
              value: number;
              hadRecentInput: boolean;
            })[])
              if (!e.hadRecentInput) v.cls += e.value;
          }).observe({ type: "layout-shift", buffered: true });
          new PerformanceObserver((l) => {
            for (const e of l.getEntries() as (PerformanceEntry & {
              url?: string;
              element?: Element;
            })[])
              v.lcp.push({
                at: e.startTime,
                what: e.url || (e.element?.textContent ?? "").slice(0, 40),
              });
          }).observe({ type: "largest-contentful-paint", buffered: true });
          new MutationObserver(() => {
            const text = document.querySelector("main h1")?.textContent ?? "";
            if (!v.first) v.first = text;
            else if (text && text !== v.first && !v.swapAt) v.swapAt = performance.now();
          }).observe(document, { subtree: true, childList: true, characterData: true });
        });
        await p.goto("/");
        await expect(h1(p)).toHaveText(title);
        await settle(p);
        return p.evaluate(
          () =>
            (
              window as unknown as {
                __v: { cls: number; lcp: { at: number; what: string }[]; swapAt: number };
              }
            ).__v,
        );
      };
      const everyone = await vitals(await context.newPage(), {}, base[0]!.title.en);
      const swapped = await vitals(page, returning(), FOR_YOU.en);
      expect(swapped.swapAt).toBeGreaterThan(0);
      expect(everyone.cls).toBe(0);
      expect(swapped.cls).toBe(0);
      const last = (v: typeof swapped) => v.lcp.at(-1)!;
      test.info().annotations.push({
        type: "hero-rules vitals",
        description: `${view.name}: everyone LCP ${Math.round(last(everyone).at)} ms (${last(everyone).what}); swapped LCP ${Math.round(last(swapped).at)} ms (${last(swapped).what}), first slide changed at ${Math.round(swapped.swapAt)} ms, CLS ${everyone.cls} / ${swapped.cls}`,
      });
      // The page's own first slide stays the LCP element: it was painted before the change, and
      // the new slide fills the same box, so it is no new candidate.
      expect(last(swapped).at).toBeLessThan(swapped.swapAt);
      expect(last(swapped).what).toBe(last(everyone).what);

      // The preload in the head is for the slide in the page, never for a slide only some get.
      const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: view.viewport });
      const still = await noJs.newPage();
      await still.goto(BASE + "/");
      const head = await still.evaluate(() => ({
        preloads: [...document.querySelectorAll('link[rel="preload"][as="image"]')].map(
          (l) => (l.getAttribute("imagesrcset") ?? "") + " " + (l.getAttribute("href") ?? ""),
        ),
        eager: [
          ...(document
            .querySelector("main section")
            ?.querySelectorAll('img[fetchpriority="high"]') ?? []),
        ].map((i) => i.getAttribute("srcset") ?? i.getAttribute("src") ?? ""),
      }));
      await noJs.close();
      // Every picture fetched first is the page's first slide's, and each has its preload.
      expect(head.eager.length).toBeLessThanOrEqual(1);
      for (const srcset of head.eager)
        expect(head.preloads.some((p) => p.includes(srcset.split(" ")[0]!))).toBe(true);
      const audiencePhoto = forYou().image;
      if (audiencePhoto && audiencePhoto !== base[0]!.image)
        expect(head.preloads.join(" ")).not.toContain(encodeURIComponent(audiencePhoto));
    });

    test("the audience's first slide is the h1, keyboard reachable, and axe is clean (EN and বাংলা)", async ({
      page,
    }) => {
      await asVisitor(page, returning());
      for (const [path, title] of [
        ["/", FOR_YOU.en],
        ["/bn", FOR_YOU.bn],
      ] as const) {
        await page.goto(path);
        await expect(h1(page)).toHaveText(title);
        await expect(page.locator("main h1")).toHaveCount(1);
        expect(await axeViolations(page)).toEqual([]);
      }
      // The first slide's link takes focus with a visible ring, and its tabs follow the arrows.
      const link = page.locator("main h1 a").first();
      await link.focus();
      await expect(link).toBeFocused();
      const tabs = page.getByRole("tab");
      if (!view.isMobile && (await tabs.count()) > 1) {
        await tabs.first().focus();
        await page.keyboard.press("ArrowRight");
        await expect(tabs.nth(1)).toBeFocused();
        await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
        await expect(tabs.first()).toHaveText(FOR_YOU_TAB.bn);
      }
    });
  });
}

// GA4 events, on the client's production host, where gtag loads (stubbed: nothing reaches Google).
test.describe("GA4 events", () => {
  const named = (page: Page, name: string) =>
    page.evaluate(
      (n) =>
        ((window as unknown as { dataLayer?: IArguments[] }).dataLayer ?? [])
          .map((a) => Array.from(a))
          .filter((c) => c[0] === "event" && c[1] === n)
          .map((c) => c[2] as Record<string, unknown>),
      name,
    );
  const open = async (page: Page, storage: Record<string, string>) => {
    await page.route(/googletagmanager\.com|google-analytics\.com/, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await asVisitor(page, storage);
    await page.goto(prod + "/");
  };

  test("view_promotion and select_promotion carry the slide, its place, the segment and the half", async ({
    page,
    request,
  }) => {
    test.skip(base.length < 2, "this client has fewer than two hero slides in the catalogue");
    await save(request, AB());
    await open(page, returning({ ab: "b" }));
    const first = {
      promotion_id: expect.stringMatching(/-b$/),
      creative_name: "home_hero",
      creative_slot: "1",
      hero_segment: "returning",
      hero_variant: "b",
    };
    await expect
      .poll(() => named(page, "view_promotion"))
      .toEqual([expect.objectContaining(first)]);
    // The link is followed in the test without leaving the page.
    await page.evaluate(() => document.addEventListener("click", (e) => e.preventDefault(), true));
    await page.locator("main h1 a").first().click({ force: true });
    await expect
      .poll(() => named(page, "select_promotion"))
      .toEqual([expect.objectContaining(first)]);
    // Once per slide and page view.
    expect(await named(page, "view_promotion")).toHaveLength(1);
  });

  test("without a cookie choice: counted as everyone, half A, and nothing stored", async ({
    page,
  }) => {
    test.skip(base.length < 2, "this client has fewer than two hero slides in the catalogue");
    await open(page, {});
    await expect
      .poll(() => named(page, "view_promotion"))
      .toEqual([
        expect.objectContaining({
          creative_slot: "1",
          hero_segment: "everyone",
          hero_variant: "a",
        }),
      ]);
    expect(await stored(page, "tn_hero")).toBeNull();
    expect(await stored(page, "tn_ga_once")).toBeNull();
  });
});

// The rules' browser code (HeroRules, its own chunk) is downloaded only by a home page whose
// slides have a rule; without one the page loads the plain slider, as before.
test("the rules' code loads only while a slide has a rule", async ({ browser, request }) => {
  test.skip(base.length < 2, "this client has fewer than two hero slides in the catalogue");
  /** Every script the home page loads, in a fresh browser (nothing cached). */
  const loaded = async () => {
    const context = await browser.newContext({ baseURL: BASE });
    const page = await context.newPage();
    const scripts: Promise<string>[] = [];
    page.on("response", (res) => {
      if (res.request().resourceType() === "script") scripts.push(res.text().catch(() => ""));
    });
    await page.goto("/", { waitUntil: "networkidle" });
    const all = (await Promise.all(scripts)).join("\n");
    await context.close();
    return all;
  };
  // "select_promotion" is only in HeroRules.
  await save(request, AB());
  expect(await loaded()).toContain("select_promotion");
  await save(request, { heroSlides: base });
  const plain = await loaded();
  expect(plain.length).toBeGreaterThan(0);
  expect(plain).not.toContain("select_promotion");
});
