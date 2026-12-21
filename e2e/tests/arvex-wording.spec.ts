import { expect, test, type Page } from "@playwright/test";
import {
  addFromProductPage,
  clientHasContent,
  clientInstalls,
  newCustomer,
  signIn,
} from "./helpers.ts";

// Supply-only wording (issues 365, 273, part of 109). A client that does not install must not
// mention installation, an installer or a site survey on any page, in either language, on desktop
// or mobile. The check reads the rendered page: visible text, closed menus, the document title,
// the meta description, aria-labels, image alts and JSON-LD. Nothing is excluded.
//
// Run it against the storefront built for that client (CLIENT must match the build). A client
// that installs skips the file, so the other e2e run is unchanged.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");
test.skip(!process.env.CLIENT, "set CLIENT to the client this storefront was built for");
test.skip(clientInstalls(), "this client installs; the sweep is for supply and delivery only");

const IN_STOCK = "/uniview-ipc2101-3mp";
const OUT_OF_STOCK = "/dahua-ipc2100-2mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** English and Bangla forms of installation, installer and site survey. */
const FORBIDDEN = [
  /\binstall(?:s|ed|ing|ation|er|ers)?\b/gi,
  /\bsite\s+surveys?\b/gi,
  // The Bangla of those same words, including the loan-word for a site survey.
  /ইনস্টলেশন|ইনস্টল|স্থাপন|সাইট সার্ভে/g,
];

type Locale = "en" | "bn";

const prefix = (locale: Locale, path: string) =>
  locale === "bn" ? (path === "/" ? "/bn" : `/bn${path}`) : path;

const CONTENT = ["help", "faq", "about", "contact"] as const;

function pages(locale: Locale): { path: string; allow404: boolean }[] {
  const content = new Set<string>(CONTENT);
  const paths = [
    "/",
    "/cctv-camera/ip-camera",
    IN_STOCK,
    OUT_OF_STOCK,
    "/search?q=camera",
    "/cart",
    "/price-list/cctv-camera",
    "/deals",
    "/stores",
    "/stores/dhaka",
    "/track-order",
    "/brands",
    "/brand/dahua",
    "/help",
    "/faq",
    "/about",
    "/contact",
    "/account/login",
    "/account/register",
    "/account/forgot-password",
  ];
  return paths.map((path) => {
    const slug = path.slice(1);
    return {
      path: prefix(locale, path),
      allow404: content.has(slug) && !clientHasContent(slug, locale),
    };
  });
}

const ACCOUNT = [
  "/account",
  "/account/orders",
  "/account/alerts",
  "/account/quotations",
  "/account/warranty",
  "/account/addresses",
  "/account/profile",
];

/** Hits of the forbidden words, each with where it was found and a short excerpt. */
async function wordingHits(page: Page): Promise<string[]> {
  return page.evaluate(
    (sources) => {
      const patterns = sources.map((s) => new RegExp(s.source, s.flags));
      const chunks: { source: string; text: string }[] = [];
      const textOf = (el: Element) => {
        const clone = el.cloneNode(true) as Element;
        clone.querySelectorAll("script, style, noscript").forEach((n) => n.remove());
        return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
      };
      chunks.push({ source: "visible", text: document.body?.innerText ?? "" });
      // A closed menu is not in innerText. Its wording is still on the page.
      for (const el of document.querySelectorAll("dialog, header, footer, nav")) {
        chunks.push({ source: el.tagName.toLowerCase(), text: textOf(el) });
      }
      chunks.push({ source: "title", text: document.title });
      for (const sel of ['meta[name="description"]', 'meta[property="og:description"]']) {
        chunks.push({
          source: sel,
          text: document.querySelector(sel)?.getAttribute("content") ?? "",
        });
      }
      for (const el of document.querySelectorAll("[aria-label]")) {
        chunks.push({ source: "aria-label", text: el.getAttribute("aria-label") ?? "" });
      }
      for (const el of document.querySelectorAll("img[alt]")) {
        chunks.push({ source: "alt", text: el.getAttribute("alt") ?? "" });
      }
      for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
        chunks.push({ source: "json-ld", text: el.textContent ?? "" });
      }
      const hits: string[] = [];
      for (const { source, text } of chunks) {
        if (!text) continue;
        for (const re of patterns) {
          re.lastIndex = 0;
          for (const match of text.matchAll(re)) {
            const at = match.index ?? 0;
            const excerpt = text
              .slice(Math.max(0, at - 48), at + match[0].length + 48)
              .replace(/\s+/g, " ");
            hits.push(`${source}: ${excerpt}`);
          }
        }
      }
      return [...new Set(hits)];
    },
    FORBIDDEN.map((re) => ({ source: re.source, flags: re.flags })),
  );
}

async function sweep(page: Page, path: string, allow404: boolean): Promise<string[]> {
  const res = await page.goto(path, { waitUntil: "domcontentloaded" });
  const status = res?.status() ?? 0;
  expect(status, path).toBeLessThan(500);
  if (!allow404) expect(status, path).toBeLessThan(400);
  else if (status >= 400) expect(status, path).toBe(404);
  const hits = await wordingHits(page);
  return hits.map((hit) => `${path} — ${hit}`);
}

for (const locale of ["en", "bn"] as const) {
  test(`${locale}: no installation wording on the shop`, async ({ page, isMobile }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    const visit = async (path: string, allow404 = false) => {
      problems.push(...(await sweep(page, path, allow404)));
    };

    for (const item of pages(locale)) await visit(item.path, item.allow404);

    // The closed menu is already in the check above. Open it once so its text is visible too.
    await page.goto(prefix(locale, "/"));
    const menuName = locale === "bn" ? "মেনু" : "Menu";
    const categoriesName = locale === "bn" ? "পণ্যের ক্যাটাগরি" : "Product categories";
    if (isMobile) {
      await page.getByRole("button", { name: menuName }).click();
      problems.push(...(await wordingHits(page)).map((hit) => `${locale} menu — ${hit}`));
      await page.keyboard.press("Escape");
    } else {
      const first = page
        .getByRole("navigation", { name: categoriesName })
        .getByRole("button")
        .first();
      if ((await first.count()) > 0) {
        await first.click();
        problems.push(...(await wordingHits(page)).map((hit) => `${locale} menu — ${hit}`));
        await page.keyboard.press("Escape");
      }
    }

    await addFromProductPage(
      page,
      prefix(locale, IN_STOCK),
      isMobile,
      locale === "bn" ? "কার্টে যোগ করুন" : "Add to Cart",
    );
    await visit(prefix(locale, "/cart"));
    await visit(prefix(locale, "/checkout"));

    // Sign in through the English form, then read the account pages in this language.
    const phone = newPhone();
    await newCustomer(page.request, phone);
    await signIn(page, phone, "/account");
    for (const path of ACCOUNT) await visit(prefix(locale, path));

    expect(problems, problems.join("\n")).toEqual([]);
  });
}
