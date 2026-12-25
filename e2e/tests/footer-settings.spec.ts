import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Footer payment marks (issue 945): "We accept" shows the marks of the gateways the shop has
// switched on for checkout, and nothing online once they are off. The switches are one setting
// for the whole shop, so this file runs alone, after every other test (the "footer-settings"
// project in playwright.config.ts).
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

/** What saving a gateway in admin does: the Store API answers anew, the `settings` tag is dropped. */
async function switchGateways(
  request: APIRequestContext,
  on: { sslcommerz?: boolean; bkash?: boolean } | "default",
) {
  await request.post(`${MOCK}/__mock/gateways`, on === "default" ? {} : { data: on });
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

test.afterAll(async ({ request }) => {
  await switchGateways(request, "default");
});

const marks = (page: Page, weAccept: string) =>
  page
    .locator("footer")
    .getByText(weAccept)
    .locator("xpath=following-sibling::ul[1]")
    .getByRole("listitem");
const OFFLINE = ["CODCash on Delivery", "Pay at showroom"];

test("both gateways on: bKash and the card marks, secured by the card gateway", async ({
  request,
  page,
}) => {
  await switchGateways(request, { sslcommerz: true, bkash: true });
  await page.goto("/");
  await expect(marks(page, "We accept")).toHaveText([
    "bKash",
    "VISA",
    "Mastercard",
    "AMEX",
    ...OFFLINE,
  ]);
  await expect(page.locator("footer").getByText(/secured by/)).toHaveText(
    "Card payments secured by SSLCOMMERZ",
  );
});

test("card gateway off: only bKash stays, and no secured line", async ({ request, page }) => {
  await switchGateways(request, { bkash: true });
  await page.goto("/");
  await expect(marks(page, "We accept")).toHaveText(["bKash", ...OFFLINE]);
  await expect(page.locator("footer").getByText(/secured by/)).toHaveCount(0);
});

test("every gateway off: cash on delivery and pay at showroom only, EN and /bn", async ({
  request,
  page,
}) => {
  await switchGateways(request, {});
  await page.goto("/");
  await expect(marks(page, "We accept")).toHaveText(OFFLINE);
  await expect(page.locator("footer").getByText(/secured by/)).toHaveCount(0);

  await page.goto("/bn");
  await expect(marks(page, "পেমেন্ট পদ্ধতি")).toHaveCount(2);
  await expect(page.locator("footer").getByText(/bKash|VISA|AMEX|দ্বারা সুরক্ষিত/)).toHaveCount(0);
});

// Issue 2106: the product page says "online" only while a gateway is on, and a phone shows what
// a sale cost before (fixtures.ts, i = 2: 3,600 down to 3,200).
test("product page: 'cash' without a gateway, 'cash / online' with one; a phone shows the old price", async ({
  request,
  page,
}) => {
  const SALE = "/hikvision-ipc2102-4mp";
  const main = page.locator("main");
  await switchGateways(request, {});
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SALE);
  await expect(main.getByText("cash", { exact: true })).toBeVisible();
  await expect(main.getByText("cash / online", { exact: true })).toHaveCount(0);
  const card = main.getByText("cash", { exact: true }).locator("xpath=ancestor::div[1]");
  await expect(card).toContainText("৳3,200");
  await expect(card.locator("s")).toHaveText("Previous price: ৳3,600");
  await page.goto(`/bn${SALE}`);
  await expect(main.getByText("ক্যাশ", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(SALE);
  await expect(main.locator("dl > div").filter({ hasText: "Cash Price" })).toContainText("৳3,200");
  await expect(main.getByText("Cash / Online Price")).toHaveCount(0);

  await switchGateways(request, { bkash: true });
  await page.goto(SALE);
  await expect(main.getByText("Cash / Online Price")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SALE);
  await expect(main.getByText("cash / online", { exact: true })).toBeVisible();
});
