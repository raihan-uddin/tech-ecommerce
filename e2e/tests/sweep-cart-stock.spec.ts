import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, signIn } from "./helpers.ts";

// QA sweep evidence for #198 (stock checked again at checkout), #199 (sign-in keeps guest lines
// once) and #183 (out-of-stock products after every in-stock one, for each sort), on the mock
// Store API. One product per project: the mock's stock override is shared.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

test("#198 checkout: stock that ran out after the cart was made stops the order with a message", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await addFromProductPage(
    page,
    isMobile ? "/imou-ipc2114-4mp" : "/hikvision-ipc2122-3mp",
    isMobile,
  );
  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByRole("radio", { name: /Store pickup/i }).check();
  await page.getByLabel(/I agree to the/).check();

  // The last unit goes while the shopper is still typing (the mock's per-cart hook).
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const cart = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
    cart: { items: { variant_id: string }[] };
  };
  const variants = cart.cart.items.map((i) => i.variant_id);
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/sold-out`, { data: { variants } });

  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(
    page.getByText("Some items are no longer available in that quantity. Please review your cart."),
  ).toBeVisible();
  await expect(page).not.toHaveURL(/order-confirmed/);
  const res = await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`);
  expect(((await res.json()) as { orders: unknown[] }).orders).toHaveLength(0);
  // The cart is kept, so the shopper can fix it.
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
});

async function lines(page: Page) {
  return page
    .getByTestId("cart-line")
    .evaluateAll((all) => all.map((l) => l.querySelector("a")?.getAttribute("href") ?? ""));
}

test("#199 sign in: the guest's lines arrive once each, with their quantities", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/hikvision-ipc2102-4mp");
  // The same product again: one line, quantity 2 (no second line).
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await page.getByRole("dialog").waitFor();
  await addFromProductPage(page, "/hikvision-ipc2127-2mp", isMobile);
  await page.goto("/cart");
  const before = await lines(page);
  expect(before).toHaveLength(2);
  expect(new Set(before).size).toBe(2);
  await expect(page.getByText("Subtotal (3 items)")).toBeVisible();

  await signIn(page, phone, "/cart");
  const after = await lines(page);
  expect(after).toHaveLength(2);
  expect(new Set(after).size).toBe(2);
  expect(after.sort()).toEqual(before.sort());
  await expect(page.getByText("Subtotal (3 items)")).toBeVisible();
  // A second sign-in visit does not add them again.
  await page.reload();
  await expect(page.getByTestId("cart-line")).toHaveCount(2);
});

for (const [path, name] of [
  ["/cctv-camera", "category"],
  ["/cctv-camera/ip-camera", "sub-category"],
  ["/search?q=camera", "search"],
] as const) {
  for (const prefix of ["", "/bn"]) {
    test(`#183 ${name}${prefix ? " (bn)" : ""}: out-of-stock cards come after every in-stock one, for each sort`, async ({
      page,
    }) => {
      for (const sort of ["recommended", "newest", "price_asc", "price_desc"]) {
        const sep = path.includes("?") ? "&" : "?";
        await page.goto(`${prefix}${path}${sep}limit=60&sort=${sort}`);
        const seq = await page
          .getByTestId("product-grid")
          .locator("li[data-stock]")
          .evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.stock));
        const firstOut = seq.indexOf("out_of_stock");
        // The mock has out-of-stock products: the rule is tested, not skipped.
        expect(firstOut, `${sort}: no out-of-stock card to check`).toBeGreaterThan(0);
        expect(
          seq.slice(firstOut).every((s) => s === "out_of_stock"),
          sort,
        ).toBe(true);
        expect(seq.slice(0, firstOut).length).toBeGreaterThan(0);
      }
    });
  }
}
