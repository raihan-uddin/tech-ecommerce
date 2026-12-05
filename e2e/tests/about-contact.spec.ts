import { expect, test } from "@playwright/test";

// About and Contact (#929, Figma 252:57897 and 252:58318) on the mock Store API: the Figma hero
// and cards, with the client's own Markdown printed in full under them. The mock's settings have
// a hotline, one more phone, an email, an address with a map link, opening hours, a trade
// licence, a TIN and a DBID, and no BIN.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

for (const c of [
  {
    path: "/contact",
    h1: "Get in touch",
    topic: "Topic",
    topics: ["Order", "Product", "Warranty", "Something else"],
    cards: ["Phone", "Email", "Address", "Opening hours"],
    order: "About an order",
    licence: "Trade licence: TRAD/0000",
    track: "/track-order",
  },
  {
    path: "/bn/contact",
    h1: "যোগাযোগ করুন",
    topic: "বিষয়",
    topics: ["অর্ডার", "পণ্য", "ওয়ারেন্টি", "অন্য কিছু"],
    cards: ["ফোন", "ইমেইল", "ঠিকানা", "খোলার সময়"],
    order: "অর্ডার নিয়ে যোগাযোগ",
    licence: "ট্রেড লাইসেন্স: TRAD/0000",
    track: "/bn/track-order",
  },
]) {
  test(`${c.path}: one h1, topic, info cards and the business details`, async ({ page }) => {
    await page.goto(c.path);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(c.h1);
    await expect(page.locator("h1")).toHaveCount(1);

    // Topic: a labelled native select with the four topics, and no file picker.
    const topic = main.getByRole("combobox", { name: c.topic });
    await expect(topic.locator("option")).toHaveText([c.topic, ...c.topics]);
    await expect(main.locator('input[type="file"]')).toHaveCount(0);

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

    // The client's text: other numbers, the order paragraph and the business details.
    const details = main.getByTestId("contact-details");
    await expect(details).toContainText("sales: 01700-000001");
    await expect(details.getByRole("heading", { level: 2, name: c.order })).toBeVisible();
    await expect(details.locator(`a[href="${c.track}"]`)).toHaveCount(1);
    await expect(details).toContainText("Sample Store Ltd.");
    await expect(details).toContainText(c.licence);
    await expect(details).toContainText("TIN: 000000000000");
    await expect(details).toContainText("DBID: DBID-0000");
    // A setting with no value prints no line.
    await expect(details).not.toContainText("BIN");
    expect(await page.locator("body").innerText()).not.toContain("{{");
  });
}

test("/about: one h1 from settings, the client's whole text, nothing invented", async ({
  page,
}) => {
  await page.goto("/about");
  const main = page.locator("main");
  await expect(page.locator("h1")).toHaveCount(1);
  // The headline is the shop's tagline (admin settings), with the page title above it.
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("CCTV & security solutions");
  await expect(main.getByTestId("about-hero")).toContainText("About us");

  const text = main.getByTestId("about-text");
  await expect(text.getByRole("heading", { level: 2 }).first()).toBeVisible();
  // The first paragraph is printed once, and the last line of the file is there.
  await expect(
    main.getByText("is a CCTV and security shop in Dhaka", { exact: false }),
  ).toHaveCount(1);
  await expect(text).toContainText("Trade licence: TRAD/0000");
  await expect(text.getByRole("listitem")).toHaveCount(8);

  await expect(main.getByText("Join our team")).toHaveCount(0);
  await expect(main.getByText("Our story")).toHaveCount(0);
  for (const claim of ["Manufacturer", "Ask us"]) {
    await expect(main.getByText(claim, { exact: true })).toHaveCount(0);
  }
  expect(await page.locator("body").innerText()).not.toContain("{{");
});
