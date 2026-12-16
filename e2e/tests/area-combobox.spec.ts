import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { addFromProductPage, areaField, newCustomer, signIn, typeArea } from "./helpers.ts";

// Issue 1297: the searchable upazila / thana field at checkout and in the address book, EN and
// /bn, desktop and mobile (Playwright projects), on the mock Store API (E2E_MOCK=1).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function ordersFor(request: APIRequestContext, phone: string) {
  const res = await request.get(`${MOCK}/__mock/orders?phone=${phone}`);
  return ((await res.json()) as { orders: { shipping_address?: { address_2?: string } }[] }).orders;
}

const LOCALES = [
  {
    name: "EN",
    prefix: "",
    addToCart: "Add to Cart",
    fullName: "Full name",
    mobile: "Mobile number",
    division: "Division",
    district: "District",
    area: "Upazila / Thana",
    clear: "Clear upazila / thana",
    line: "Full address",
    terms: /I agree to the/,
    place: "Place Order",
    mirpur: "Mirpur Model",
    muladi: "Muladi",
    save: "Save Address",
    found: /areas? found/,
  },
  {
    name: "বাংলা",
    prefix: "/bn",
    addToCart: "কার্টে যোগ করুন",
    fullName: "পুরো নাম",
    mobile: "মোবাইল নম্বর",
    division: "বিভাগ",
    district: "জেলা",
    area: "উপজেলা / থানা",
    clear: "উপজেলা / থানা মুছুন",
    line: "পূর্ণ ঠিকানা",
    terms: /মেনে নিচ্ছি/,
    place: "অর্ডার করুন",
    mirpur: "মিরপুর মডেল",
    muladi: "মুলাদী",
    save: "ঠিকানা সেভ করুন",
    found: /এলাকা পাওয়া গেছে/,
  },
] as const;
type Locale = (typeof LOCALES)[number];

async function chooseDistrict(
  scope: Page | Locator,
  l: Locale,
  division: string,
  district: string,
) {
  await scope.getByLabel(l.division, { exact: true }).selectOption(division);
  const field = scope.getByLabel(l.district, { exact: true });
  await expect(field).toBeEnabled();
  await field.selectOption(district);
}

/** Type "mir" in Dhaka: Mirpur Model is offered and picked; the list is not cut off by the card. */
async function pickMirpur(page: Page, scope: Page | Locator, l: Locale) {
  await chooseDistrict(scope, l, "dhaka", "dhaka");
  const area = areaField(scope, l.area);
  await area.fill("mir");
  await expect(area).toHaveAttribute("aria-expanded", "true");
  await expect(scope.getByRole("status").filter({ hasText: l.found })).toHaveCount(1);
  const option = scope.getByRole("listbox", { name: l.area }).getByRole("option", {
    name: l.mirpur,
  });
  await expect(option).toBeVisible();
  // On screen above any sticky bar and not clipped: the option is the topmost element there.
  await expect
    .poll(() =>
      option.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }),
    )
    .toBe(true);
  await option.click();
  await expect(area).toHaveValue(l.mirpur);
  await expect(area).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

for (const l of LOCALES) {
  test(`checkout (${l.name}): pick from the list, clear, keep a name that is not listed`, async ({
    page,
    request,
    isMobile,
  }) => {
    const phone = newPhone();
    await addFromProductPage(page, `${l.prefix}${PRODUCT}`, isMobile, l.addToCart);
    await page.goto(`${l.prefix}/checkout`);
    await page.getByLabel(l.fullName).fill("Rahim Ahmed");
    await page.getByLabel(l.mobile).fill(phone);
    await pickMirpur(page, page, l);
    // Clear, then a name that is not on the list, kept with the last item.
    await page.getByRole("button", { name: l.clear }).click();
    const area = areaField(page, l.area);
    await expect(area).toHaveValue("");
    await expect(area).toBeFocused();
    await typeArea(page, l.area, "Notun Para Lane");
    await page.getByLabel(l.line).fill("House 12");
    await page.getByLabel(l.terms).check();
    await page.getByRole("button", { name: l.place }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(page.locator("main")).toContainText("House 12, Notun Para Lane");
    const orders = await ordersFor(request, phone);
    expect(orders[0]!.shipping_address?.address_2).toBe("Notun Para Lane");
  });

  test(`checkout (${l.name}): a listed name typed in full is selected when the field is left`, async ({
    page,
    request,
    isMobile,
  }) => {
    const phone = newPhone();
    await addFromProductPage(page, `${l.prefix}${PRODUCT}`, isMobile, l.addToCart);
    await page.goto(`${l.prefix}/checkout`);
    await page.getByLabel(l.fullName).fill("Rahim Ahmed");
    await page.getByLabel(l.mobile).fill(phone);
    await chooseDistrict(page, l, "barishal", "barishal");
    const area = areaField(page, l.area);
    await area.fill("muladi");
    await page.getByLabel(l.line).click();
    await expect(area).toHaveValue(l.muladi);
    await page.getByLabel(l.line).fill("House 12");
    await page.getByLabel(l.terms).check();
    await page.getByRole("button", { name: l.place }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(page.locator("main")).toContainText(`House 12, ${l.muladi}`);
    // Stored by its English name, as when picked from the list.
    const orders = await ordersFor(request, phone);
    expect(orders[0]!.shipping_address?.address_2).toBe("Muladi");
  });

  test(`address book (${l.name}): pick, save, then change to a typed name and back`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await signIn(page, phone, `${l.prefix}/account/addresses`);
    await page.goto(`${l.prefix}/account/addresses?add=1`);
    const form = page.locator("main form").filter({ hasText: l.save });
    await pickMirpur(page, form, l);
    await form.getByLabel(l.line).fill("House 7");
    await form.getByRole("button", { name: l.save }).click();
    const card = page.locator("main").getByTestId("address-card");
    await expect(card).toContainText(`House 7, ${l.mirpur}`);

    // Editing: the saved area shows selected; a typed name replaces it, then a listed one again.
    await card.getByRole("link", { name: /^(Edit address|ঠিকানা এডিট করুন)/ }).click();
    const edit = page.locator("main form").filter({ hasText: l.save });
    const area = areaField(edit, l.area);
    await expect(area).toHaveValue(l.mirpur);
    await area.click();
    await expect(edit.getByRole("option", { name: l.mirpur, exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await area.press("Escape");
    await edit.getByRole("button", { name: l.clear }).click();
    await typeArea(edit, l.area, "Notun Para Lane");
    await edit.getByRole("button", { name: l.clear }).click();
    await area.fill("মিরপুর");
    await area.press("Enter");
    await expect(area).toHaveValue(l.mirpur);
    await edit.getByRole("button", { name: l.save }).click();
    await expect(page.locator("main").getByTestId("address-card")).toContainText(
      `House 7, ${l.mirpur}`,
    );
  });
}
