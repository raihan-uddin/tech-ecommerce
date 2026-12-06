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
  await expect(marks(page, "আমরা গ্রহণ করি")).toHaveCount(2);
  await expect(page.locator("footer").getByText(/bKash|VISA|AMEX|দ্বারা সুরক্ষিত/)).toHaveCount(0);
});
