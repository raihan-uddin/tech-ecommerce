import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { freshen } from "./helpers.ts";

// CCTV Package Builder in বাংলা (issue 598; Bangla frames 258:32859 … 258:33722, phone 250:16528).
// Every /bn builder page and state shows no English UI text: only product names (model names,
// marked lang="en") and the technical terms the Bangla copy keeps (IP, PoE, XVR …). Bangla and ৳
// render in Hind Siliguri. Runs with the package builder switched on, in its own project
// "package-builder-bangla" after "package-builder" (the switch changes the whole shop).

const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

/** Technical terms the Bangla copy keeps in Latin letters (as the Bangla Figma frames do). */
const ALLOWED = new Set([
  "CCTV",
  "IP",
  "HD",
  "PoE",
  "XVR",
  "NVR",
  "DVR",
  "TB",
  "GB",
  "MP",
  // The storage box (#1339, P-03 Bangla): the codec "H.265" and the bitrate unit.
  "H",
  "Mbps",
  "SATA",
  "PVC",
  "Cat",
  "BNC",
  "WhatsApp",
  "PDF",
]);

async function revalidate(request: APIRequestContext, tags: string[]) {
  const body = JSON.stringify({ tags });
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

const p = (state: object) => Buffer.from(JSON.stringify(state)).toString("base64url");

/**
 * Latin-script words a customer sees in `root` (text, aria-label, title, placeholder), outside
 * product names (`lang="en"`) and the allowed technical terms. Each with where it was found.
 */
async function englishWords(page: Page, root = "main"): Promise<string[]> {
  const found = await page.evaluate((selector) => {
    const out: string[] = [];
    const words = (t: string) => t.match(/[A-Za-z][A-Za-z']*(?:-[A-Za-z]+)*/g) ?? [];
    for (const el of document.querySelectorAll(selector)) {
      const skip = (n: Element | null) => !!n?.closest('[lang="en"], script, style, [hidden]');
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (skip(n.parentElement)) continue;
        for (const w of words(n.textContent ?? ""))
          out.push(`${w} ← "${n.textContent!.trim().slice(0, 60)}"`);
      }
      for (const a of el.querySelectorAll("[aria-label], [title], [placeholder], [alt]")) {
        if (skip(a)) continue;
        for (const attr of ["aria-label", "title", "placeholder", "alt"]) {
          const v = a.getAttribute(attr) ?? "";
          for (const w of words(v)) out.push(`${w} ← @${attr}="${v.slice(0, 60)}"`);
        }
      }
    }
    return out;
  }, root);
  return [...new Set(found.filter((f) => !ALLOWED.has(f.split(" ")[0]!)))];
}

/** The fonts Chromium actually used to draw an element's text. */
async function renderedFonts(page: Page, selector: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  await cdp.detach();
  return fonts.map((f) => f.familyName);
}

/** Every { en, bn } text in an API answer, with where it sits. */
function texts(value: unknown, path = "$"): { path: string; en: string; bn: string }[] {
  if (!value || typeof value !== "object") return [];
  const v = value as Record<string, unknown>;
  if (typeof v.en === "string" && "bn" in v) return [{ path, en: v.en, bn: String(v.bn ?? "") }];
  return Object.entries(v).flatMap(([k, x]) => texts(x, `${path}.${k}`));
}

test.beforeAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/theme`, { data: { flags: { package_builder: true } } });
  await revalidate(request, ["theme", "settings", "builder"]);
  // The switch is part of the theme, served stale once after a publish (issue 1454).
  await freshen(
    request,
    PAGES.map(([, path]) => path),
  );
});

test.afterAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/theme`, {});
  await revalidate(request, ["theme", "settings", "builder"]);
});

const office = { place: "office", cameras: { indoor: 6, outdoor: 4 } };

test("mock fixture: every builder text the API sends has its Bangla", async ({ request }) => {
  // The engine sends EN + বাংলা for every text; a mock text without Bangla would hide an
  // English fallback from the tests above.
  const answers = [
    office,
    { place: "other", cameras: { indoor: 2, outdoor: 0 } },
    { place: "warehouse", cameras: { indoor: 2, outdoor: 1 } },
    { ...office, colour_at_night: true, installation: { choice: "install", outside_dhaka: true } },
    { ...office, has_recorder: true },
  ];
  const answersSent: unknown[] = [];
  for (const a of answers) {
    for (const picks of [{}, { recorder: { variant_id: "variant_31", quantity: 1 } }]) {
      const res = await request.post(`${MOCK}/store/builder/cctv/evaluate`, {
        data: { answers: a, picks, seen_prices: { variant_2: 1 } },
      });
      answersSent.push(await res.json());
    }
    for (const step of ["recorder", "disk", "poe_switch"]) {
      const res = await request.get(
        `${MOCK}/store/builder/cctv/options/${step}?answers=${encodeURIComponent(JSON.stringify(a))}`,
      );
      answersSent.push(await res.json());
    }
  }
  const all = answersSent.flatMap((x) => texts(x));
  expect(all.length).toBeGreaterThan(10);
  expect(all.filter((t) => !t.bn.trim())).toEqual([]);
});
const cctv = (state: object) => `/bn/package-builder/cctv?p=${p(state)}`;
const PAGES: [string, string][] = [
  ["hub", "/bn/package-builder"],
  ["quick quote", "/bn/package-builder/quick-quote"],
  ...[1, 2, 3, 4, 5, 6, 7].map((step): [string, string] => [
    `step ${step}`,
    cctv({ answers: office, picks: {}, step }),
  ]),
  ["step 6, HD analog", cctv({ answers: { ...office, system: "analog" }, picks: {}, step: 6 })],
  [
    "step 4, blocked with a fix",
    cctv({
      answers: office,
      picks: { recorder: { variant_id: "variant_31", quantity: 1 } },
      step: 4,
    }),
  ],
  [
    "step 4, own recorder and wishes",
    cctv({
      answers: { ...office, has_recorder: true, colour_at_night: true, priorities: ["quality"] },
      picks: {},
      step: 4,
    }),
  ],
  [
    "review, incomplete",
    cctv({ answers: { place: "other", cameras: { indoor: 2, outdoor: 0 } }, picks: {}, step: 7 }),
  ],
];

for (const [name, path] of PAGES) {
  test(`/bn ${name}: no English UI text`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByTestId("quote-note").first()).toBeVisible();
    // Options load after the page: wait until no list is busy.
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    expect(await englishWords(page)).toEqual([]);
  });
}

test("/bn Quick quote with every wish on: no English UI text", async ({ page }) => {
  await page.goto("/bn/package-builder/quick-quote");
  await page.getByRole("button", { name: "আমার আগে থেকেই রেকর্ডার আছে" }).click();
  await page.getByRole("button", { name: "রাতে রঙিন ছবি" }).click();
  await page.getByRole("button", { name: "অডিও" }).click();
  await expect(page.locator('[data-check="preference"]')).toBeVisible();
  expect(await englishWords(page)).toEqual([]);
});

test("/bn phone package sheet at 360 px: no English UI text, nothing cut off", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  // Longer Bangla labels never push a page sideways (fieldsets, Back / Next).
  for (const [name, path] of PAGES) {
    await page.goto(path);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect([name, width]).toEqual([name, 360]);
  }
  await page.goto(cctv({ answers: office, picks: {}, step: 2 }));
  await page
    .getByTestId("phone-package-bar")
    .getByRole("button", { name: /ক্যামেরা/ })
    .click();
  const sheet = page.getByRole("dialog", { name: "আপনার প্যাকেজ" });
  await expect(sheet).toBeVisible();
  expect(await englishWords(page, '[role="dialog"]')).toEqual([]);
});

test("/bn Bangla text and ৳ are drawn in Hind Siliguri", async ({ page }) => {
  await page.goto(cctv({ answers: office, picks: {}, step: 2 }));
  await page.evaluate(() => document.fonts.ready);
  expect(await renderedFonts(page, "main h1")).toContain("Hind Siliguri");
  // The total is "৳" + Latin digits: ৳ from Hind Siliguri, the digits from Inter.
  expect(await renderedFonts(page, 'aside [data-testid="package-total"]')).toContain(
    "Hind Siliguri",
  );
});
