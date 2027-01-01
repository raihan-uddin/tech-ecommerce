import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Admin → Payments rules at checkout (#494, #512) on the mock Store API (E2E_MOCK=1): the order
// and names staff set, Bangla names on /bn, a method limited to some districts, and a maximum
// order. The mock applies the rules to this test's cart only (POST /__mock/carts/:id/payment-rules).
// Product: i=2 Hikvision IPC2102-4MP, ৳3,200.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";

type Rule = {
  code: string;
  name?: { en: string; bn: string };
  min_order?: number | null;
  max_order?: number | null;
  districts?: string[];
  logo?: { url: string; width: number; height: number };
};
const NAMES: Record<string, { en: string; bn: string }> = {
  cod: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
  sslcommerz: {
    en: "Card, mobile banking or net banking",
    bn: "কার্ড, মোবাইল ব্যাংকিং বা নেট ব্যাংকিং",
  },
};

/** Cart with the product and the rules saved for it. */
async function cartWithRules(page: Page, isMobile: boolean, rules: Rule[]) {
  await addFromProductPage(page, PRODUCT, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const methods = rules.map((r) => ({
    name: NAMES[r.code] ?? { en: r.code, bn: "" },
    min_order: null,
    max_order: null,
    districts: [],
    ...r,
  }));
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/payment-rules`, { data: { methods } });
  return cartId;
}

const paymentRadios = (page: Page) => page.locator('input[type="radio"][name="payment"]');

test("methods follow the admin order and names; the first is the default", async ({
  page,
  isMobile,
}) => {
  const cartId = await cartWithRules(page, isMobile, [
    { code: "sslcommerz", name: { en: "Card or mobile wallet", bn: "কার্ড বা মোবাইল ওয়ালেট" } },
    { code: "cod", name: { en: "Cash when it arrives", bn: "" } },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, { data: { state: "unpaid" } });
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await expect(paymentRadios(page)).toHaveCount(2);
  await expect(paymentRadios(page).nth(0)).toHaveAccessibleName(/Card or mobile wallet/);
  await expect(paymentRadios(page).nth(0)).toBeChecked();
  await expect(paymentRadios(page).nth(1)).toHaveAccessibleName(/Cash when it arrives/);

  // /bn: the Bangla name, or the English one while no Bangla name is set.
  await page.goto("/bn/checkout");
  await page.getByRole("radio", { name: /হোম ডেলিভারি/ }).check();
  await expect(paymentRadios(page).nth(0)).toHaveAccessibleName(/কার্ড বা মোবাইল ওয়ালেট/);
  await expect(paymentRadios(page).nth(1)).toHaveAccessibleName(/Cash when it arrives/);
});

test("methods are grouped; groups and the methods in them follow the admin order", async ({
  page,
  isMobile,
}) => {
  const cartId = await cartWithRules(page, isMobile, [
    { code: "bkash", name: { en: "bKash", bn: "bKash" } },
    { code: "cod" },
    { code: "sslcommerz" },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["sslcommerz", "bkash"] },
  });
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();

  // One step, three named groups, in the order of their first method.
  const step = page.getByRole("group", { name: "Payment Method" });
  await expect(step.getByRole("group")).toHaveCount(3);
  for (const [i, group, method] of [
    [0, /^Mobile wallets/, /bKash/],
    [1, /^Pay later/, /Cash on Delivery/],
    [2, /^Card & banking/, /Card, mobile banking or net banking/],
  ] as const) {
    await expect(step.getByRole("group").nth(i)).toHaveAccessibleName(group);
    await expect(step.getByRole("group").nth(i).getByRole("radio")).toHaveAccessibleName(method);
  }
  // The first method of the first group is the default, and one choice spans the groups.
  await expect(paymentRadios(page).nth(0)).toBeChecked();
  await paymentRadios(page).nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await expect(step.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
  await expect(paymentRadios(page).nth(0)).not.toBeChecked();

  await page.goto("/bn/checkout");
  await page.getByRole("radio", { name: /হোম ডেলিভারি/ }).check();
  const bn = page.getByRole("group", { name: "পেমেন্ট পদ্ধতি" });
  await expect(bn.getByRole("group").nth(0)).toHaveAccessibleName(/^মোবাইল ওয়ালেট/);
  await expect(bn.getByRole("group").nth(1)).toHaveAccessibleName(/^পরে পেমেন্ট/);
});

test("group names show on desktop and phones, not on tablets; choosing moves nothing", async ({
  page,
  isMobile,
}) => {
  const cartId = await cartWithRules(page, isMobile, [
    { code: "bkash", name: { en: "bKash", bn: "bKash" } },
    { code: "cod" },
    { code: "sslcommerz" },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["sslcommerz", "bkash"] },
  });
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  const step = page.getByRole("group", { name: "Payment Method" });
  const names = step.locator("fieldset > legend");
  const cards = step.locator("label");
  /** Each card's box on the page (not in the viewport: checking a radio may scroll). */
  const boxes = () =>
    cards.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
      }),
    );
  /** Picking each method in turn leaves every card where it was. */
  const steady = async () => {
    const before = await boxes();
    for (const radio of await paymentRadios(page).all()) {
      await radio.check({ force: true });
      expect(await boxes()).toEqual(before);
    }
  };

  // Desktop (T-07) and phones (M40): each group is named above its methods.
  await expect(names).toHaveCount(3);
  for (const name of await names.all())
    expect((await name.boundingBox())!.height).toBeGreaterThan(1);
  await steady();
  if (isMobile) return;

  // Tablet (TT-04 259:35118): one row of equal pills and no names to read, though the groups
  // keep them for screen readers.
  await page.setViewportSize({ width: 834, height: 1112 });
  for (const name of await names.all()) {
    const box = (await name.boundingBox())!;
    expect(Math.max(box.width, box.height)).toBeLessThanOrEqual(1);
  }
  await expect(step.getByRole("group").nth(0)).toHaveAccessibleName(/^Mobile wallets/);
  await expect(step.getByRole("group").nth(1)).toHaveAccessibleName(/^Pay later/);
  await expect(step.getByRole("group").nth(2)).toHaveAccessibleName(/^Card & banking/);
  const pills = await boxes();
  expect(pills).toHaveLength(3);
  expect(new Set(pills.map((b) => b.y)).size).toBe(1);
  expect(
    Math.max(...pills.map((b) => b.width)) - Math.min(...pills.map((b) => b.width)),
  ).toBeLessThan(1);
  // The pills start at the top of the step's content: no row of names above them.
  const top = await step.evaluate((el) => el.getBoundingClientRect().y + scrollY);
  expect(pills[0]!.y - top).toBeLessThan(1);
  await steady();
});

test("a method limited to some districts shows only once one of them is picked", async ({
  page,
  isMobile,
}) => {
  await cartWithRules(page, isMobile, [{ code: "cod", districts: ["dhaka", "gazipur"] }]);
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();

  await page.getByLabel("Division").selectOption("sylhet");
  await page.getByLabel("District").selectOption("sylhet");
  await expect(page.getByRole("radio", { name: /Cash on Delivery/ })).toHaveCount(0);
  await expect(
    page.getByText("No payment method is available for delivery to this district."),
  ).toBeVisible();

  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("gazipur");
  await expect(page.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
});

test("above COD's maximum order, home delivery (COD only) is not offered", async ({
  page,
  isMobile,
}) => {
  await cartWithRules(page, isMobile, [{ code: "cod", max_order: 3000 }]);
  await page.goto("/checkout");
  await expect(page.getByRole("radio", { name: /Store Pickup/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Home delivery/ })).toHaveCount(0);
});

test("a logo uploaded in Admin → Payments shows in the method's tile; others keep their icon (issue 1115)", async ({
  page,
  isMobile,
}) => {
  const file = new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url);
  const domain = (JSON.parse(readFileSync(file, "utf8")) as { domains: string[] }).domains[0];
  const logo = { url: `https://media.${domain}/e2e-bkash.png`, width: 300, height: 100 };
  // A plain 3:1 drawing stands in for the upload (the media host is not reachable in e2e).
  const WIDE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"/>';
  await page.route(`https://media.${domain}/**`, (r) =>
    r.fulfill({ status: 200, contentType: "image/svg+xml", body: WIDE }),
  );
  const cartId = await cartWithRules(page, isMobile, [
    { code: "bkash", name: { en: "bKash", bn: "bKash" }, logo },
    { code: "cod" },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["bkash"] },
  });
  for (const [path, delivery, cash] of [
    ["/checkout", /Home delivery/, /Cash on Delivery/],
    ["/bn/checkout", /হোম ডেলিভারি/, /ক্যাশ অন ডেলিভারি/],
  ] as const) {
    await page.goto(path);
    await page.getByRole("radio", { name: delivery }).check();
    const bkash = page.locator("label", { has: page.getByRole("radio", { name: /bKash/ }) });
    const img = bkash.locator("img");
    await expect(img).toHaveAttribute("src", logo.url);
    await expect(img).toHaveAttribute("alt", "");
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(300);
    // A wide logo widens its tile, up to 80 px, instead of shrinking into a square (issue 2267).
    const tile = (await img.locator("..").boundingBox())!;
    expect(tile.height).toBeLessThanOrEqual(30);
    expect(tile.width).toBeGreaterThan(70);
    expect(tile.width).toBeLessThanOrEqual(80);
    const cod = page.locator("label", { has: page.getByRole("radio", { name: cash }) });
    await expect(cod.locator("img")).toHaveCount(0);
    await expect(cod.locator("svg")).toHaveCount(1);
  }
});

test("a method alone in its group fills the payment step's width (issue 2267)", async ({
  page,
  isMobile,
}) => {
  const cartId = await cartWithRules(page, isMobile, [
    { code: "cod" },
    { code: "sslcommerz" },
    { code: "bkash", name: { en: "bKash", bn: "bKash" } },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["sslcommerz", "bkash"] },
  });
  if (isMobile) await page.setViewportSize({ width: 360, height: 800 });
  for (const [path, delivery] of [
    ["/checkout", /Home delivery/],
    ["/bn/checkout", /হোম ডেলিভারি/],
  ] as const) {
    await page.goto(path);
    await page.getByRole("radio", { name: delivery }).check();
    await expect(paymentRadios(page)).toHaveCount(3);
    const step = page.locator('section[aria-labelledby="step-3"] > fieldset');
    const width = (await step.boundingBox())!.width;
    const tiles = await step.locator("label").evaluateAll((labels) =>
      labels.map((l) => ({
        width: l.getBoundingClientRect().width,
        overflow: l.scrollWidth - l.clientWidth,
      })),
    );
    for (const tile of tiles) {
      expect(Math.abs(tile.width - width)).toBeLessThanOrEqual(1);
      expect(tile.overflow).toBeLessThanOrEqual(0); // the long card name wraps
    }
  }
});

test("every tile of every group: fills its row, nothing cut off, a picture in each (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const file = new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url);
  const domain = (JSON.parse(readFileSync(file, "utf8")) as { domains: string[] }).domains[0];
  const media = `https://media.${domain}`;
  const logo = (name: string) => ({ url: `${media}/${name}`, width: 300, height: 100 });
  const WIDE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"/>';
  await page.route(`${media}/**`, (r) =>
    r.request().url().endsWith("gone.png")
      ? r.fulfill({ status: 404 })
      : r.fulfill({ status: 200, contentType: "image/svg+xml", body: WIDE }),
  );
  const cartId = await cartWithRules(page, isMobile, [
    // Its logo does not load: the icon stands in for it.
    { code: "bkash", name: { en: "bKash", bn: "bKash" }, logo: logo("gone.png") },
    { code: "nagad", name: { en: "Nagad", bn: "Nagad" }, logo: logo("nagad.png") },
    { code: "sslcommerz" },
    { code: "cod" },
  ]);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["sslcommerz", "bkash", "nagad"] },
  });
  for (const [path, delivery] of [
    ["/checkout", /Home delivery/],
    ["/bn/checkout", /হোম ডেলিভারি/],
  ] as const) {
    await page.goto(path);
    await page.getByRole("radio", { name: delivery }).check();
    await expect(paymentRadios(page)).toHaveCount(4);
    const tiles = page.locator('section[aria-labelledby="step-3"] fieldset fieldset label');
    await expect(tiles).toHaveCount(4);
    // bKash's logo is gone, before or after the page's scripts were ready; Nagad's is drawn.
    await expect(tiles.nth(0).locator("img")).toHaveCount(0);
    await expect(tiles.nth(1).locator("img")).toHaveAttribute("src", `${media}/nagad.png`);

    for (const width of isMobile ? [360, 390] : [834, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const tablet = width === 834;
      const boxes = await tiles.evaluateAll((labels) =>
        labels.map((l) => {
          const row = l.parentElement!.getBoundingClientRect();
          const r = l.getBoundingClientRect();
          return {
            row: [row.left, row.right],
            left: r.left,
            right: r.right,
            top: Math.round(r.top),
            overflow: l.scrollWidth - l.clientWidth,
            pictures: [...l.querySelectorAll("img, svg")].filter(
              (p) => p.getBoundingClientRect().width > 0,
            ).length,
          };
        }),
      );
      for (const box of boxes) {
        const at = `${path} at ${width}`;
        expect(box.overflow, at).toBeLessThanOrEqual(0);
        // TT-04 draws names only.
        expect(box.pictures, at).toBe(tablet ? 0 : 1);
        // The tiles beside it in its group reach from edge to edge.
        const line = boxes.filter((b) => b.top === box.top && b.row[0] === box.row[0]);
        expect(Math.abs(Math.min(...line.map((b) => b.left)) - box.row[0]!), at).toBeLessThan(1);
        expect(Math.abs(Math.max(...line.map((b) => b.right)) - box.row[1]!), at).toBeLessThan(1);
        if (isMobile) expect(line, at).toHaveLength(1);
      }
      if (tablet) expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
      // The two wallets share a row from 1024 px.
      if (width >= 1024) expect(boxes[0]!.top).toBe(boxes[1]!.top);
    }
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  }
});
