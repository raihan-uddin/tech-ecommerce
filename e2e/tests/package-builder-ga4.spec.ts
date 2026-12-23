import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { freshen } from "./helpers.ts";

// Package Builder GA4 events (issue 569, part C1) on the client's production host, where gtag
// loads (cookieless until Accept, Consent Mode). gtag.js is stubbed, so nothing reaches Google; the
// events are read from window.dataLayer. Runs with the builder on, in its own project after
// "package-builder-bangla" (the switch changes the whole shop).

const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const base = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
const domain: string = process.env.CLIENT
  ? JSON.parse(
      readFileSync(
        new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url),
        "utf8",
      ),
    ).domains[0]
  : "example.invalid";
const prod = `http://${domain}:${base.port || 80}`;
const PAGES = ["/package-builder", "/package-builder/quick-quote", "/package-builder/cctv"];

test.use({
  // No saved choice, as on a first visit: GA4 is cookieless but events still go out.
  storageState: { cookies: [], origins: [] },
  launchOptions: { args: [`--host-resolver-rules=MAP ${domain} ${base.hostname}`] },
});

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

async function publish(request: APIRequestContext, theme: object | null) {
  await request.post(`${MOCK}/__mock/theme`, theme ? { data: theme } : {});
  await revalidate(request, ["theme", "settings"]);
  await freshen(request, ["/", ...PAGES]);
}

/** Every gtag("event", name, params) call so far, as [name, params]. */
const events = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { dataLayer?: IArguments[] }).dataLayer ?? [])
      .map((a) => Array.from(a))
      .filter((c) => c[0] === "event")
      .map((c) => [c[1], c[2]] as [string, Record<string, unknown>]),
  );

const named = async (page: Page, name: string) =>
  (await events(page)).filter(([n]) => n === name).map(([, p]) => p);

async function stubGoogle(page: Page) {
  await page.route(/googletagmanager\.com|google-analytics\.com/, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
}

test.beforeAll(async ({ request }) => {
  await publish(request, { flags: { package_builder: true } });
});

test.afterAll(async ({ request }) => {
  await publish(request, null);
});

const nextStep = (page: Page) =>
  page
    .getByRole("button", { name: /Next: / })
    .first()
    .click();

test("builder: builder_start once, builder_step on a step change, no contents sent", async ({
  page,
}) => {
  await stubGoogle(page);
  await page.goto(`${prod}/package-builder/cctv`);
  await nextStep(page);

  await expect.poll(() => named(page, "builder_start")).toEqual([{ type: "cctv" }]);
  await expect.poll(() => named(page, "builder_step")).toEqual([{ step: 2, type: "cctv" }]);

  // A second change on the same page is not a second start, and without Accept the once key is
  // not stored (issue 1597).
  await nextStep(page);
  await expect.poll(() => named(page, "builder_step")).toHaveLength(2);
  expect(await named(page, "builder_start")).toHaveLength(1);
  expect(await page.evaluate(() => window.localStorage.getItem("tn_ga_once"))).toBeNull();
});

test("builder, analytics accepted: a reload the same day is not a second start", async ({
  page,
}) => {
  await stubGoogle(page);
  await page.addInitScript(() => window.localStorage.setItem("tn_consent", "granted"));
  await page.goto(`${prod}/package-builder/cctv`);
  await nextStep(page);
  await expect.poll(() => named(page, "builder_start")).toEqual([{ type: "cctv" }]);

  // The next step change still counts.
  await page.reload();
  await nextStep(page);
  await expect.poll(() => named(page, "builder_step")).toHaveLength(1);
  expect(await named(page, "builder_start")).toEqual([]);
  expect((await named(page, "builder_step"))[0]).toMatchObject({ type: "cctv" });
});

test("quick quote: builder_start on the first tap, then quick_quote_complete with value and count", async ({
  page,
}) => {
  await stubGoogle(page);
  await page.goto(`${prod}/package-builder/quick-quote`);
  await expect(page.getByTestId("camera-count")).toContainText("4 cameras");
  expect(await named(page, "builder_start")).toEqual([]);

  await page.getByRole("button", { name: /Stairs/ }).click();
  await expect(page.getByTestId("camera-count")).toContainText("5 cameras");

  await expect.poll(() => named(page, "builder_start")).toEqual([{ type: "quick_quote" }]);
  await expect
    .poll(() => named(page, "quick_quote_complete"))
    .toEqual([{ value: expect.any(Number), currency: "BDT", item_count: expect.any(Number) }]);
});
