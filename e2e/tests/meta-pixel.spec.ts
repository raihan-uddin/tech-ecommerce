import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addFromProductPage, typeArea } from "./helpers.ts";

// Meta Pixel and the Conversions API relay (issue 558). Needs the mock Store API: this file
// switches the shop's pixel id on in its settings (and off again), so it runs alone. Meta's
// script and endpoint are stubbed: no request ever reaches Meta. The pixel id is made up.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const PIXEL = "123456789012345";
const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";
const base = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
// The client's production domain (clients/<CLIENT>/client.json), resolved to this server below.
const domain: string = process.env.CLIENT
  ? JSON.parse(
      readFileSync(
        new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url),
        "utf8",
      ),
    ).domains[0]
  : "example.invalid";
const prod = `http://${domain}:${base.port || 80}`;

test.use({
  // No saved choice: the banner must show.
  storageState: { cookies: [], origins: [] },
  launchOptions: { args: [`--host-resolver-rules=MAP ${domain} ${base.hostname}`] },
});

async function setAnalytics(request: APIRequestContext, analytics: object | null) {
  await request.post(`${MOCK}/__mock/analytics`, analytics ? { data: analytics } : {});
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

test.beforeAll(async ({ request }) => {
  await setAnalytics(request, { meta_pixel_id: PIXEL, meta_server_events: true });
});
test.afterAll(async ({ request }) => {
  await setAnalytics(request, null);
});

/** Records every request to Meta and Google and answers it with an empty script. */
async function stubTags(page: Page): Promise<string[]> {
  const meta: string[] = [];
  await page.route(/facebook\.net|facebook\.com/, (route) => {
    meta.push(route.request().url());
    return route.fulfill({ contentType: "text/javascript", body: "" });
  });
  await page.route(/googletagmanager\.com|google-analytics\.com/, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  return meta;
}

type Call = [string, string, Record<string, unknown>?, { eventID?: string }?];
/** What the shop asked the pixel to do: the stubbed fbevents.js never drains the queue. */
const calls = (page: Page) =>
  page.evaluate(
    () => ((window as unknown as { fbq?: { queue: unknown[][] } }).fbq?.queue ?? []) as Call[],
  );
const tracked = async (page: Page, name: string) =>
  (await calls(page)).filter((c) => c[0] === "track" && c[1] === name);
const relayed = async (request: APIRequestContext) =>
  (
    (await (await request.get(`${MOCK}/__mock/meta-events`)).json()) as {
      events: Record<string, unknown>[];
    }
  ).events;

const banner = (page: Page) => page.getByRole("region", { name: "Cookie consent" });

test("before a choice nothing of Meta loads; the banner names Meta; the page HTML has no tag", async ({
  page,
  request,
}) => {
  const meta = await stubTags(page);
  await page.goto(`${prod}${PRODUCT}`);
  await expect(banner(page)).toContainText("Meta Pixel");
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/_fbp|_fbc/);
  expect(await page.evaluate(() => window.localStorage.getItem("tn_fb_once"))).toBeNull();
  // The server HTML is the same for every visitor (ADR 0006): it never holds the pixel's script.
  const html = await (await request.get(PRODUCT)).text();
  expect(html).not.toContain("connect.facebook.net");
  expect(html).not.toContain("fbevents");
  // The policy allows Meta's hosts, for every visitor alike.
  const policy = async (cookie: string) =>
    (await request.get(PRODUCT, { headers: { host: new URL(prod).host, cookie } })).headers()[
      "content-security-policy"
    ];
  expect(await policy("a=1")).toContain("https://connect.facebook.net");
  expect(await policy("tn_consent=granted")).toBe(await policy("a=1"));
  expect(await relayed(request)).toEqual([]);
});

test("accept: the pixel starts, this page's view is sent, and an add to cart goes to the browser and the relay under one id", async ({
  page,
  request,
  isMobile,
}) => {
  const meta = await stubTags(page);
  await page.goto(`${prod}${PRODUCT}?utm_source=test`);
  await banner(page).getByRole("button", { name: "Accept" }).click();
  await expect.poll(() => meta.some((u) => u.includes("/en_US/fbevents.js"))).toBe(true);
  const queue = await calls(page);
  expect(queue.slice(0, 3)).toEqual([
    ["set", "autoConfig", false, PIXEL],
    ["init", PIXEL],
    ["track", "PageView"],
  ]);
  const [view] = await tracked(page, "ViewContent");
  expect(view![2]).toMatchObject({ content_type: "product", currency: "BDT", value: 3200 });
  expect(view![3]!.eventID).toMatch(/^ViewContent\./);
  expect(await page.evaluate(() => window.localStorage.getItem("tn_consent_ads"))).toBe("granted");

  const buttons = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  await page.getByRole("dialog").waitFor();
  await expect.poll(() => tracked(page, "AddToCart")).toHaveLength(1);
  const [add] = await tracked(page, "AddToCart");
  const id = add![3]!.eventID!;
  expect(id).toMatch(/^AddToCart\.[\w-]{8,}$/);
  expect(add![2]).toMatchObject({ currency: "BDT", value: 3200, content_type: "product" });

  // The server copy: the same event id, the page without its query, no contact details.
  await expect.poll(() => relayed(request)).toHaveLength(1);
  const [event] = await relayed(request);
  expect(event).toMatchObject({
    // The backend refuses a call that does not say so.
    consent: "granted",
    event_name: "AddToCart",
    event_id: id,
    value: 3200,
    contents: [{ quantity: 1 }],
  });
  expect(String(event!.event_source_url)).toMatch(new RegExp(`${PRODUCT}$`));
  expect(Object.keys(event!).sort()).toEqual([
    "consent",
    "contents",
    "event_id",
    "event_name",
    "event_source_url",
    "user_agent",
    "value",
  ]);
  // A product view is browser-only.
  expect((await relayed(request)).some((e) => e.event_name === "ViewContent")).toBe(false);
});

test("client-side navigation: a page view per clean page, nothing from search or sign-in with a phone number", async ({
  page,
}) => {
  await stubTags(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("tn_consent", "granted");
    window.localStorage.setItem("tn_consent_ads", "granted");
  });
  await page.goto(`${prod}${PRODUCT}`);
  await expect.poll(() => tracked(page, "PageView")).toHaveLength(1);
  // The pixel's own history listener is off: it would report every address.
  expect(
    await page.evaluate(
      () => (window as unknown as { fbq: { disablePushState: boolean } }).fbq.disablePushState,
    ),
  ).toBe(true);
  // The App Router's own navigation: no reload, so the pixel is still on the page.
  const go = async (path: string) => {
    await page.evaluate(
      (p) =>
        (window as unknown as { next: { router: { push(p: string): void } } }).next.router.push(p),
      path,
    );
    await page.waitForURL(`${prod}${path}`);
    await page.waitForLoadState("networkidle");
  };
  const events = async () => (await calls(page)).filter((c) => c[0] === "track").map((c) => c[1]);
  const before = await events();
  await go("/account/login?phone=01712345678");
  await go("/search?q=shopper@example.test");
  await go("/track-order");
  expect(await events()).toEqual(before);
  await go("/cart");
  await expect.poll(() => tracked(page, "PageView")).toHaveLength(2);
  expect(JSON.stringify(await calls(page))).not.toMatch(/01712345678|example\.test/);
});

test("a full load of a page with a phone number in its address, or after one, starts no pixel", async ({
  page,
}) => {
  const meta = await stubTags(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("tn_consent", "granted");
    window.localStorage.setItem("tn_consent_ads", "granted");
  });
  const login = `${prod}/account/login?phone=01712345678`;
  await page.goto(login);
  await page.waitForLoadState("networkidle");
  await page.goto(`${prod}/cart`, { referer: login });
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
});

test("purchase: once per order, under the order number's id, with the order found by the server", async ({
  page,
  request,
  isMobile,
}) => {
  await setAnalytics(request, { meta_pixel_id: PIXEL, meta_server_events: true });
  await stubTags(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("tn_consent", "granted");
    window.localStorage.setItem("tn_consent_ads", "granted");
  });
  // The order is placed on the test host: the shop's cookies are Secure, so the production
  // domain over plain http cannot keep a cart. Nothing of Meta runs there (not production).
  await addFromProductPage(page, PRODUCT, isMobile);
  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  await page.getByLabel("Mobile number").fill("01712345678");
  await page.getByLabel("Email (optional)").fill("shopper@example.test");
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await typeArea(page, "Upazila / Thana", "Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
  expect(await relayed(request)).toEqual([]);

  // The same browser on the production domain: its order cookie, copied over without Secure.
  const cookies = await page.context().cookies(base.origin);
  await page.context().addCookies(
    cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain,
      path: "/",
      httpOnly: c.httpOnly,
      secure: false,
      sameSite: "Lax" as const,
    })),
  );
  await page.goto(`${prod}/order-confirmed`);

  await expect.poll(() => tracked(page, "Purchase")).toHaveLength(1);
  const [purchase] = await tracked(page, "Purchase");
  const id = purchase![3]!.eventID!;
  expect(id).toMatch(/^purchase\.\d+$/);
  expect(purchase![2]).toMatchObject({ currency: "BDT", value: 3200, num_items: 1 });
  // Nothing about the shopper goes to the browser pixel.
  const sent = JSON.stringify(await calls(page));
  for (const personal of ["Rahim", "01712345678", "1712345678", "example.test", "Mirpur"]) {
    expect(sent).not.toContain(personal);
  }

  await expect
    .poll(async () => (await relayed(request)).filter((e) => e.event_name === "Purchase"))
    .toHaveLength(1);
  const event = (await relayed(request)).find((e) => e.event_name === "Purchase")!;
  // Only the order's id goes on, from the server's own reading of the order cookie: the backend
  // reads the value, the products, the email and the phone from that order itself.
  expect(Object.keys(event).sort()).toEqual([
    "consent",
    "event_id",
    "event_name",
    "event_source_url",
    "order_id",
    "user_agent",
  ]);
  expect(event).toMatchObject({ consent: "granted", event_id: id });
  expect(String(event.order_id)).toMatch(/^[\w-]+$/);
  expect(String(event.event_source_url)).toMatch(/\/order-confirmed$/);
  expect(JSON.stringify(event)).not.toMatch(/Rahim|01712345678|example\.test/);

  // A reload is not a second purchase, in the browser or on the server.
  await page.reload();
  await expect.poll(() => tracked(page, "PageView")).toHaveLength(1);
  await page.waitForLoadState("networkidle");
  expect(await tracked(page, "Purchase")).toEqual([]);
  expect((await relayed(request)).filter((e) => e.event_name === "Purchase")).toHaveLength(1);
});

test("reject: no script, no cookie, no event, no relay; and a forged relay call is dropped", async ({
  page,
  request,
  isMobile,
}) => {
  await setAnalytics(request, { meta_pixel_id: PIXEL, meta_server_events: true });
  const meta = await stubTags(page);
  await page.goto(`${prod}${PRODUCT}`);
  await banner(page).getByRole("button", { name: "Reject" }).click();
  await expect(banner(page)).toBeHidden();
  const buttons = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  await page.getByRole("dialog").waitFor();
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
  expect(await page.evaluate(() => window.localStorage.getItem("tn_consent_ads"))).toBe("denied");

  // Calls the relay must refuse: no consent in the body, another site's page, a product view.
  // Sent to the test server under the production Host (never to the real domain), with one
  // well-formed call last to show the others were refused for what they are.
  const host = new URL(prod).host;
  const post = (data: object, origin: string) =>
    request.post("/api/meta/events", { data, headers: { host, origin } });
  const body = { name: "AddToCart", id: "AddToCart.forged-0001", path: PRODUCT, value: 1 };
  for (const res of [
    await post(body, prod),
    await post({ ...body, consent: "granted" }, "https://evil.example"),
    await post({ ...body, consent: "granted", name: "ViewContent" }, prod),
  ]) {
    expect(res.status()).toBe(204);
  }
  expect(await relayed(request)).toEqual([]);
  expect((await post({ ...body, consent: "granted" }, prod)).status()).toBe(204);
  await expect.poll(() => relayed(request)).toHaveLength(1);
});

test("an Accept given before the banner named Meta is not consent to Meta: asked again", async ({
  page,
}) => {
  const meta = await stubTags(page);
  await page.addInitScript(() => {
    if (!window.localStorage.getItem("tn_consent")) {
      window.localStorage.setItem("tn_consent", "granted");
    }
  });
  await page.goto(`${prod}/`);
  await expect(banner(page)).toBeVisible();
  await expect(banner(page)).toContainText("Meta Pixel");
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);

  await banner(page).getByRole("button", { name: "Accept" }).click();
  await expect.poll(() => meta.some((u) => u.includes("fbevents.js"))).toBe(true);
  // Remembered: the next page starts the pixel without asking.
  await page.goto(`${prod}/`);
  await expect(banner(page)).toBeHidden();
  await expect.poll(() => tracked(page, "PageView")).toHaveLength(1);
});

test("staging / localhost: accepted, and still nothing of Meta loads or is relayed", async ({
  page,
  request,
  isMobile,
}) => {
  await setAnalytics(request, { meta_pixel_id: PIXEL, meta_server_events: true });
  const meta = await stubTags(page);
  await page.goto(PRODUCT);
  await banner(page).getByRole("button", { name: "Accept" }).click();
  const buttons = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  await page.getByRole("dialog").waitFor();
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
  expect(await relayed(request)).toEqual([]);
});

test("no pixel id saved: the banner speaks of Google Analytics only and nothing of Meta runs", async ({
  page,
  request,
}) => {
  await setAnalytics(request, null);
  const meta = await stubTags(page);
  await page.goto(`${prod}/`);
  await expect(banner(page)).toContainText("Google Analytics");
  await expect(banner(page)).not.toContainText("Meta");
  const res = await request.get("/", { headers: { host: new URL(prod).host } });
  expect(res.headers()["content-security-policy"]).not.toContain("facebook");
  await banner(page).getByRole("button", { name: "Accept" }).click();
  await page.waitForLoadState("networkidle");
  expect(meta).toEqual([]);
  expect(await page.evaluate(() => "fbq" in window)).toBe(false);
  expect(await page.evaluate(() => window.localStorage.getItem("tn_consent_ads"))).toBeNull();
});
