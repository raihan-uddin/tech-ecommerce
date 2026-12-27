import { expect, test } from "@playwright/test";
import { clientPage, expectNoPlaceholders, pageHeadings, plainText } from "./helpers.ts";

// About and Contact (#929, Figma 252:57897 and 252:58318) on the mock Store API: the Figma hero
// and cards, with the client's own Markdown printed in full under them. The mock's settings have
// a hotline, one more phone, an email, an address with a map link, opening hours, a trade
// licence, a TIN and a DBID, and no BIN.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

for (const c of [
  {
    path: "/contact",
    locale: "en",
    h1: "Get in touch",
    shopName: "Sample Store",
    street: "Shop 1, 1st floor, Sample Tower, Dhaka",
    topic: "Topic",
    topics: ["Order", "Product", "Warranty", "Something else"],
    cards: ["Phone", "Email", "Address", "Opening hours"],
    licence: "Trade licence: TRAD/0000",
    track: "/track-order",
  },
  {
    path: "/bn/contact",
    locale: "bn",
    h1: "যোগাযোগ করুন",
    shopName: "স্যাম্পল স্টোর",
    street: "দোকান ১, ১ম তলা, স্যাম্পল টাওয়ার, ঢাকা",
    topic: "বিষয়",
    topics: ["অর্ডার", "পণ্য", "ওয়ারেন্টি", "অন্য কিছু"],
    cards: ["ফোন", "ইমেইল", "ঠিকানা", "খোলার সময়"],
    licence: "ট্রেড লাইসেন্স: TRAD/0000",
    track: "/bn/track-order",
  },
] as const) {
  test(`${c.path}: one h1, topic, info cards and the business details`, async ({ page }) => {
    await page.goto(c.path);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(c.h1);
    await expect(page.locator("h1")).toHaveCount(1);

    // Topic: a labelled native select with the four topics. One optional file (PNG, JPEG, WebP, PDF).
    const topic = main.getByRole("combobox", { name: c.topic });
    await expect(topic.locator("option")).toHaveText([c.topic, ...c.topics]);
    const file = main.locator('input[type="file"]');
    await expect(file).toHaveCount(1);
    await expect(file).toHaveAttribute("accept", "image/png,image/jpeg,image/webp,application/pdf");

    // Info cards: one per setting the shop has filled in.
    const aside = main.getByTestId("contact-aside");
    await expect(aside.getByRole("heading", { level: 2 })).toHaveText(c.cards);
    await expect(aside.getByRole("link", { name: "01700-000000" })).toHaveAttribute(
      "href",
      "tel:01700000000",
    );
    await expect(aside.getByRole("link", { name: "support@example.com" })).toHaveAttribute(
      "href",
      "mailto:support@example.com",
    );

    // The client's text: other numbers, every section of its page (the order paragraph among
    // them) and the business details.
    const details = main.getByTestId("contact-details");
    await expect(details).toContainText("sales: 01700-000001");
    for (const name of pageHeadings(clientPage("contact", c.locale).body, 2)) {
      await expect(details.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    }
    await expect(details.locator(`a[href="${c.track}"]`)).toHaveCount(1);
    await expect(details).toContainText("Sample Store Ltd.");
    await expect(details).toContainText(c.licence);
    await expect(details).toContainText("TIN: 000000000000");
    await expect(details).toContainText("DBID: DBID-0000");
    // A setting with no value prints no line.
    await expect(details).not.toContainText("BIN");
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const store = blocks
      .map((raw) => JSON.parse(raw) as Record<string, unknown>)
      .find((b) => b["@type"] === "ElectronicsStore");
    expect(store).toMatchObject({
      name: c.shopName,
      address: { streetAddress: c.street, addressCountry: "BD" },
      taxID: "000000000000",
    });
    // The BIN is empty in the settings.
    expect(store).not.toHaveProperty("vatID");
    await expectNoPlaceholders(page);
  });
}

test("/about: one h1 from settings, the client's whole text, nothing invented", async ({
  page,
}) => {
  await page.goto("/about");
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  const org = scripts.map((s) => JSON.parse(s)).find((d) => d["@type"] === "Organization");
  expect(org?.["@context"]).toBe("https://schema.org");
  expect(typeof org?.name).toBe("string");
  expect(org?.name.length).toBeGreaterThan(0);
  const main = page.locator("main");
  await expect(page.locator("h1")).toHaveCount(1);
  // The headline is the shop's tagline (admin settings), with the page title above it.
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("CCTV & security solutions");
  await expect(main.getByTestId("about-hero")).toContainText("About us");

  const text = main.getByTestId("about-text");
  await expect(text.getByRole("heading", { level: 2 }).first()).toBeVisible();
  // The first paragraph of the client's file is printed once, and its last line is there. The
  // mock has a value for every setting the page names, so every bullet of the file is printed.
  const lines = clientPage("about").body.split("\n");
  const intro = lines.find((line) => line.trim() && !line.startsWith("#"))!;
  const sentence = plainText(intro.split(/\{\{[^}]+\}\}/).at(-1)!).split(". ")[0]!;
  await expect(main.getByText(sentence, { exact: false })).toHaveCount(1);
  await expect(text).toContainText("Trade licence: TRAD/0000");
  await expect(text.getByRole("listitem")).toHaveCount(
    lines.filter((line) => line.startsWith("- ")).length,
  );

  await expect(main.getByText("Join our team")).toHaveCount(0);
  await expect(main.getByText("Our story")).toHaveCount(0);
  for (const claim of ["Manufacturer", "Ask us"]) {
    await expect(main.getByText(claim, { exact: true })).toHaveCount(0);
  }
  await expectNoPlaceholders(page);
});
