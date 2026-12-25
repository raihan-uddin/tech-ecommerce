import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { clientHasContent } from "./helpers.ts";

// Home banner copy that names the delivery fees (issue 1544): a slide saved in admin with
// {{delivery.insideDhaka}} / {{delivery.outsideDhaka}} shows the fees from the storefront settings,
// a changed fee shows after the `settings` revalidation, and without fees that sentence is left
// out (never a raw placeholder). Mutates shop-wide settings on the mock, so it runs in the serial
// shop-settings chain (playwright.config.ts).
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

async function revalidateSettings(request: APIRequestContext) {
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

async function setFees(
  request: APIRequestContext,
  fees: { inside_dhaka?: number | null; outside_dhaka?: number | null } | "default",
) {
  await request.post(`${MOCK}/__mock/delivery`, fees === "default" ? {} : { data: fees });
  await revalidateSettings(request);
}

/** One slide saved in admin → Home banners, naming both fees in its subtitle. */
const SLIDES = {
  heroSlides: [
    {
      category: "cctv-camera",
      tab: { en: "Cash on delivery", bn: "ক্যাশ অন ডেলিভারি" },
      title: { en: "Pay when it arrives", bn: "পণ্য হাতে পেয়ে টাকা দিন" },
      subtitle: {
        en: "Pay only when you receive your order. Delivery {{delivery.insideDhaka}} inside Dhaka, {{delivery.outsideDhaka}} outside Dhaka.",
        bn: "অর্ডার হাতে পেলে তবেই টাকা দিন। ডেলিভারি চার্জ ঢাকার ভেতরে {{delivery.insideDhaka}}, ঢাকার বাইরে {{delivery.outsideDhaka}}।",
      },
      cta: { en: "Shop cameras", bn: "ক্যামেরা দেখুন" },
    },
  ],
};

test.beforeAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/home-banners`, { data: SLIDES });
});

test.afterAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/home-banners`, {});
  await setFees(request, "default");
});

test("the banner shows the delivery fees from settings, and a changed fee (EN and বাংলা)", async ({
  page,
  request,
}) => {
  const hero = page.locator("main section").first();

  await setFees(request, { inside_dhaka: 70, outside_dhaka: 130 });
  await page.goto("/");
  await expect(hero).toContainText("Delivery ৳70 inside Dhaka, ৳130 outside Dhaka.");
  await page.goto("/bn");
  await expect(hero).toContainText("ডেলিভারি চার্জ ঢাকার ভেতরে ৳70, ঢাকার বাইরে ৳130।");

  // Staff change the inside-Dhaka fee in admin: the banner follows.
  await setFees(request, { inside_dhaka: 90 });
  await page.goto("/");
  await expect(hero).toContainText("Delivery ৳90 inside Dhaka, ৳130 outside Dhaka.");
  await page.goto("/bn");
  await expect(hero).toContainText("ঢাকার ভেতরে ৳90, ঢাকার বাইরে ৳130।");
  expect(await hero.innerText()).not.toMatch(/[০-৯]/);
});

test("without the fees the sentence is left out, never a raw placeholder", async ({
  page,
  request,
}) => {
  const hero = page.locator("main section").first();
  await setFees(request, { inside_dhaka: null, outside_dhaka: 130 });
  for (const [path, kept] of [
    ["/", "Pay only when you receive your order."],
    ["/bn", "অর্ডার হাতে পেলে তবেই টাকা দিন।"],
  ] as const) {
    await page.goto(path);
    await expect(hero).toContainText(kept);
    const text = await hero.innerText();
    expect(text).not.toContain("{{");
    expect(text).not.toMatch(/inside Dhaka|ঢাকার ভেতরে/);
  }
});

test("the delivery and FAQ pages never say ৳0 for a fee that is not set (issue 2021)", async ({
  page,
  request,
}) => {
  await setFees(request, { inside_dhaka: null, outside_dhaka: null });
  for (const slug of ["delivery", "faq"]) {
    for (const locale of ["en", "bn"] as const) {
      if (!clientHasContent(slug, locale)) continue;
      await page.goto(`${locale === "bn" ? "/bn" : ""}/${slug}`);
      const text = await page.locator("main").innerText();
      expect(text).not.toContain("{{");
      expect(text).not.toMatch(/৳0(?!\d|,)/);
    }
  }
});
