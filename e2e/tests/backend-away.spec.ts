import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext } from "@playwright/test";

// The backend goes away right after a change dropped the shop's stored pages and reads (issue
// 1940): visitors keep getting the last good page, and "temporarily unavailable" where there is
// none. The mock stops answering for the whole shop, so this file runs alone, last (the
// "backend-away" project in playwright.config.ts).
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";
const PAGES = [
  "/",
  "/brands",
  "/cctv-camera",
  PRODUCT,
  "/brand/hikvision",
  "/price-list/cctv-camera",
  "/about",
  "/stores",
].flatMap((p) => [p, p === "/" ? "/bn" : `/bn${p}`]);

const away = (request: APIRequestContext, state: "on" | "off") =>
  request.post(`${MOCK}/__mock/away?state=${state}`);
const stock = (request: APIRequestContext, id: string, state = "") =>
  request.post(`${MOCK}/__mock/stock?product=${id}${state && `&state=${state}`}`);

const wait = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));

/** What the backend sends after a product and a settings change. */
async function drop(request: APIRequestContext) {
  const body = JSON.stringify({
    tags: ["listing", "settings", `product:${PRODUCT.slice(1)}`, "category:cctv-camera"],
  });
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

/** The status, the title, and the prices on the page. */
async function shown(request: APIRequestContext, path: string) {
  const res = await request.get(path);
  const html = await res.text();
  return {
    path,
    status: res.status(),
    title: /<title>(.*?)<\/title>/.exec(html)?.[1],
    prices: [...new Set(html.match(/৳[\d,]+/g))].sort(),
  };
}
const all = async (request: APIRequestContext) => {
  const out = [];
  for (const path of PAGES) out.push(await shown(request, path));
  return out;
};
const soldOut = async (request: APIRequestContext) => {
  const res = await request.get(PRODUCT);
  expect(res.status()).toBe(200);
  return /schema\.org\/OutOfStock/.test(await res.text());
};

let product = "";
test.beforeAll(async ({ request }) => {
  const res = await request.get(`${MOCK}/store/products?handle=${PRODUCT.slice(1)}`);
  product = ((await res.json()) as { products: { id: string }[] }).products[0]!.id;
});
test.afterAll(async ({ request }) => {
  await away(request, "off");
  await stock(request, product);
  await drop(request);
});

test("every page stays as it was, on the first visit and the next", async ({ request }) => {
  test.setTimeout(90_000);
  // Every page rendered by this server: one kept on disk from before its start has no reads behind.
  await drop(request);
  const before = await all(request);
  for (const page of before) expect(page.status, page.path).toBe(200);
  await drop(request);
  await away(request, "on");
  expect(await all(request)).toEqual(before);
  expect(await all(request)).toEqual(before);
});

test("no good page: the visitor reads that the shop is unavailable, with an error status", async ({
  page,
  request,
}) => {
  await away(request, "on");
  // A product that no spec opens.
  for (const [path, title] of [
    ["/dahua-nvr4135-8p", "The shop is temporarily unavailable"],
    ["/bn/dahua-nvr4135-8p", "ওয়েবসাইটটি সাময়িকভাবে খোলা যাচ্ছে না"],
  ] as const) {
    const res = await page.goto(path);
    expect(res!.status(), path).toBe(500);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  }
});

test("in a longer outage a page made from old answers stays stored until the return", async ({
  request,
}) => {
  test.setTimeout(120_000);
  // The server's own log, where the run has it: one line at the return.
  const log = process.env.E2E_SERVER_LOG;
  const returns = () => (log ? readFileSync(log, "utf8").split("backend back after").length : 1);
  const cached = async (path: string) => {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    return res.headers()["x-nextjs-cache"];
  };
  await away(request, "off");
  await wait(12);
  await drop(request);
  for (const path of [PRODUCT, "/about"]) await cached(path);
  await drop(request);
  const before = returns();
  await away(request, "on");
  for (const path of [PRODUCT, "/about"]) await cached(path);
  // Longer than three looks of the server, which must not take a failed one for an answer.
  await wait(20);
  for (const path of [PRODUCT, "/about"]) {
    expect(await cached(path), path).toMatch(/^(HIT|STALE)$/);
  }
  expect(returns()).toBe(before);
  await away(request, "off");
  await wait(20);
  if (log) expect(returns()).toBe(before + 1);
});

test("a change made meanwhile shows to the first visitor after the backend's return", async ({
  request,
}) => {
  test.setTimeout(90_000);
  await away(request, "off");
  await drop(request);
  expect(await soldOut(request)).toBe(false);
  await stock(request, product, "out");
  await drop(request);
  await away(request, "on");
  expect(await soldOut(request)).toBe(false);
  await away(request, "off");
  // Nobody visits: the page is past its own 10 s, and only the server's own check can drop it.
  await wait(25);
  expect(await soldOut(request)).toBe(true);
});
