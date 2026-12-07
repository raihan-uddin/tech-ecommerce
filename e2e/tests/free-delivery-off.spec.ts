import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Free-delivery strip off state (issue 1028): when `storefront.delivery.free_over` is null, no
// strip renders anywhere (drawer or phone cart, EN or /bn, desktop or mobile). Mutates shop-wide
// settings on the mock Store API, so this file runs serially after desktop, mobile and theme.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

async function setFreeOver(request: APIRequestContext, freeOver: number | null | "default") {
  await request.post(
    `${MOCK}/__mock/delivery`,
    freeOver === "default" ? {} : { data: { free_over: freeOver } },
  );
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
  await setFreeOver(request, "default");
});

for (const vp of [
  { name: "desktop", width: 1440, height: 900, isMobile: false },
  { name: "mobile", width: 390, height: 844, isMobile: true },
]) {
  for (const c of [
    {
      prefix: "",
      addLabel: "Add to Cart",
      freeText: /free delivery/i,
      cardFree: /free home delivery/i,
    },
    {
      prefix: "/bn",
      addLabel: "কার্টে যোগ করুন",
      freeText: /ফ্রি ডেলিভারি/,
      cardFree: /ফ্রি হোম ডেলিভারি/,
    },
  ]) {
    test(`free_over null (${vp.name}, ${c.prefix || "en"}): no strip in drawer or cart (issue 1028)`, async ({
      request,
      page,
    }) => {
      await setFreeOver(request, null);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const drawer = await addFromProductPage(
        page,
        `${c.prefix}/hikvision-ipc2102-4mp`,
        vp.isMobile,
        c.addLabel,
      );
      await expect(drawer.getByTestId("free-delivery-strip")).toHaveCount(0);
      await expect(drawer.getByRole("progressbar")).toHaveCount(0);
      await expect(drawer.getByText(c.freeText)).toHaveCount(0);

      await page.goto(`${c.prefix}/cart`);
      await expect(page.getByTestId("cart-line")).toHaveCount(1);
      await expect(page.getByTestId("free-delivery-strip")).toHaveCount(0);
      await expect(page.getByRole("progressbar")).toHaveCount(0);
    });

    test(`free_over null (${vp.name}, ${c.prefix || "en"}): the product delivery card keeps its fees, no free line (issue 906)`, async ({
      request,
      page,
    }) => {
      await setFreeOver(request, null);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${c.prefix}/hikvision-ipc2102-4mp`);
      const card = page.getByTestId("delivery-card").filter({ visible: true });
      await expect(card.getByTestId("zone-fee")).toContainText("৳60");
      await expect(page.getByTestId("free-over")).toHaveCount(0);
      await expect(card.getByText(c.cardFree)).toHaveCount(0);
    });
  }
}
