import { expect, test, type Page } from "@playwright/test";

// Product page content cards (issue 904). Needs the mock Store API (E2E_MOCK=1). fixtures.ts:
// i = 14 (imou-ipc2114-4mp) has every content field, i = 17 (hikvision-ipc2117-4mp) has none.
// The rule under test: a card shows only with data behind it, else nothing at all.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const FULL = "/imou-ipc2114-4mp";
const NONE = "/hikvision-ipc2117-4mp";
// Promises the shop does not make (EN and Bangla).
const UNBACKED = /7-day|replacement|site survey|রিপ্লেসমেন্ট|সার্ভে/i;

const locales = [
  {
    prefix: "",
    glance: "At a glance",
    take: "Our take",
    lists: ["Pros", "Cons", "Best for", "What’s in the box", "Warranty"],
    months: "12 months warranty",
    note: "Sample shop note in English.",
    noteLang: "en",
    reviewed: "Reviewed by Sample review team, 20 Dec 2026",
    compare: "vs Dahua IPC2115-2MP IP Camera",
    pdf: /Download spec sheet \(PDF\)/,
    help: "Need help choosing?",
    chat: "Chat Now (WhatsApp, opens in a new tab)",
    question: "Hello, I have a question about this product:",
    showroom: "Visit our showroom",
  },
  {
    prefix: "/bn",
    glance: "এক নজরে",
    take: "আমাদের মতামত",
    lists: ["সুবিধা", "অসুবিধা", "যাদের জন্য ভালো", "বাক্সে যা থাকে", "ওয়ারেন্টি"],
    months: "12 মাসের ওয়ারেন্টি",
    note: "নমুনা দোকানের নোট।",
    noteLang: "bn",
    reviewed: /^রিভিউ করেছেন Sample review team, 20 .+ 2026$/,
    compare: "বনাম Dahua IPC2115-2MP IP Camera",
    pdf: /স্পেসিফিকেশন শিট ডাউনলোড \(PDF\)/,
    help: "কোনটি নেবেন বুঝতে পারছেন না?",
    chat: "চ্যাট করুন (WhatsApp, নতুন ট্যাবে খুলবে)",
    question: "হ্যালো, এই পণ্যটি নিয়ে আমার একটি প্রশ্ন আছে:",
    showroom: "আমাদের শোরুমে আসুন",
  },
];

for (const l of locales) {
  const name = l.prefix || "/en";

  test(`${name}: a product with full data shows every content card`, async ({ page }) => {
    await page.goto(`${l.prefix}${FULL}`);
    const main = page.getByRole("main");

    // At a glance: the first specs, one box per width.
    const glance = main.getByRole("region", { name: l.glance }).filter({ visible: true });
    await expect(glance).toHaveCount(1);
    await expect(glance).toContainText("4MP");
    await expect(glance).toContainText("2.8 mm");

    // Our take: each written field, the warranty months and the Bangla summary.
    const take = main.getByRole("region", { name: l.take });
    await expect(take.getByRole("heading", { level: 2, name: l.take })).toBeVisible();
    for (const heading of l.lists) {
      await expect(
        take.getByRole("heading", { level: 3, name: heading, exact: true }),
      ).toBeVisible();
    }
    // The Bangla summary shows on the Bangla page only; the English page stays English.
    const summary = take.getByRole("heading", { level: 3, name: "বাংলায় সংক্ষেপে", exact: true });
    if (l.prefix === "/bn") await expect(summary).toBeVisible();
    else await expect(summary).toHaveCount(0);
    for (const text of ["Sample pro one", "Sample con one", "Sample use two", "Sample item one"]) {
      await expect(take.getByText(text)).toBeVisible();
    }
    await expect(take.getByText(l.months)).toBeVisible();
    const lang = (text: string) =>
      take.getByText(text).evaluate((el) => el.closest("[lang]")?.getAttribute("lang"));
    if (l.prefix === "/bn") {
      expect(await lang("নমুনা বাংলা সারাংশ: মক স্টোরের জন্য লেখা।")).toBe("bn");
    }
    // Product text stays English, and is marked as English.
    expect(await lang("Sample pro one")).toBe("en");

    // Compare with: only the product that exists; the unknown handle makes no link.
    const links = take.getByRole("link");
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAccessibleName(l.compare);
    await expect(links).toHaveAttribute("href", `${l.prefix}/dahua-ipc2115-2mp`);

    // Warranty card: the product's months, nothing else.
    await expect(main.getByTestId("warranty-card")).toHaveText(l.months);

    // Spec sheet: the product's own PDF.
    const pdf = main.getByRole("link", { name: l.pdf });
    await expect(pdf).toBeVisible();
    await expect(pdf).toHaveAttribute("href", "https://files.example.com/sample-spec-sheet.pdf");

    // Need help choosing: the hotline and the WhatsApp number from business settings. The chat
    // opens with the product's name and link already written.
    const help = main.getByRole("region", { name: l.help });
    await expect(help).toContainText("01700-000000");
    // The number is on one line at every width (it used to break at its hyphen on phones).
    const number = await help.getByText("01700-000000", { exact: true }).boundingBox();
    expect(number!.height).toBeLessThan(30);
    const chat = help.getByRole("link", { name: l.chat, exact: true });
    await expect(chat).toHaveAttribute("target", "_blank");
    const wa = new URL((await chat.getAttribute("href"))!);
    expect(wa.origin + wa.pathname).toBe("https://wa.me/8801700000000");
    const message = wa.searchParams.get("text")!;
    expect(message).toContain(l.question);
    expect(message).toContain("Imou IPC2114-4MP");
    expect(message).toMatch(new RegExp(`${l.prefix}${FULL}$`));
    // The floating button carries the same message (issue 1071): name and page link, encoded.
    const float = page.getByTestId("whatsapp-float");
    const floatUrl = new URL((await float.getAttribute("href"))!);
    expect(floatUrl.origin + floatUrl.pathname).toBe("https://wa.me/8801700000000");
    expect(floatUrl.searchParams.get("text")).toBe(message);
    await expect(help.getByRole("link", { name: l.showroom })).toHaveAttribute(
      "href",
      `${l.prefix}/stores`,
    );

    await expect(main).not.toContainText(UNBACKED);

    // No sideways scroll at this width.
    const width = page.viewportSize()!.width;
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });

  // Issue 1501: the reviewed-by line beside the title, the shop note above Pros and Cons.
  test(`${name}: Our take shows the reviewer line and the shop note above the lists`, async ({
    page,
  }) => {
    await page.goto(`${l.prefix}${FULL}`);
    const take = page.getByRole("main").getByRole("region", { name: l.take });
    await expect(take.getByText(l.reviewed)).toBeVisible();
    const note = take.getByText(l.note, { exact: true });
    await expect(note).toBeVisible();
    expect(await note.getAttribute("lang")).toBe(l.noteLang);
    // The English page never shows the Bangla note (and the other way round).
    await expect(
      take.getByText(l.prefix ? "Sample shop note in English." : "নমুনা দোকানের নোট।"),
    ).toHaveCount(0);
    const noteBox = (await note.boundingBox())!;
    const prosBox = (await take
      .getByRole("heading", { level: 3, name: l.lists[0], exact: true })
      .boundingBox())!;
    expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(prosBox.y);
    const takeBox = (await take.boundingBox())!;
    expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(takeBox.x + takeBox.width);
  });

  test(`${name}: a product with no data shows no product content card`, async ({ page }) => {
    const res = await page.goto(`${l.prefix}${NONE}`);
    expect(res?.status()).toBe(200);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(main.getByRole("region", { name: l.glance })).toHaveCount(0);
    await expect(main.getByRole("region", { name: l.take })).toHaveCount(0);
    await expect(main.getByTestId("warranty-card")).toHaveCount(0);
    await expect(main.getByRole("link", { name: l.pdf })).toHaveCount(0);
    await expect(main.getByText(l.lists[0]!, { exact: true })).toHaveCount(0);
    await expect(main).not.toContainText(UNBACKED);
    // The help card needs no product data: the business settings back it.
    await expect(
      main.getByRole("region", { name: l.help }).getByRole("link", { name: l.chat, exact: true }),
    ).toHaveAttribute("href", /^https:\/\/wa\.me\/8801700000000\?text=/);
  });
}

// Issue 303: the Bangla name and description show on /bn only, each with the English fallback;
// the warranty terms show under Warranty; stored HTML is printed as text and never runs.
// fixtures.ts: i = 26 (uniview-ipc2126-4mp) has them, with a script and an `onerror` image inside.
const TRANSLATED = "/uniview-ipc2126-4mp";
const NAME_EN = "Uniview IPC2126-4MP IP Camera";
const NAME_BN = "ইউনিভিউ IPC2126-4MP আইপি ক্যামেরা";

const productLd = (page: Page) =>
  page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) =>
      els
        .map((e) => JSON.parse(e.textContent ?? "{}") as Record<string, string>)
        .find((x) => x["@type"] === "Product")!,
    );

/** Nothing the stored HTML asked for happened: no script ran, no element was made of it. */
async function expectNoInjection(page: Page) {
  expect(await page.evaluate(() => (window as { __xss?: string }).__xss)).toBeUndefined();
  await expect(page.locator('img[src="x"], [onerror]')).toHaveCount(0);
  await expect(
    page.locator("script", { hasText: "__xss" }).and(page.locator("main script")),
  ).toHaveCount(0);
}

test("/bn: the Bangla name and description, in the heading, the tab and the structured data", async ({
  page,
}) => {
  await page.goto(`/bn${TRANSLATED}`);
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText(NAME_BN);
  await expect(h1).toHaveAttribute("lang", "bn");
  // The specifications and features are still English, so the notice stays.
  await expect(page.getByText("এই পণ্যের কিছু তথ্য আপাতত ইংরেজিতে দেখানো হচ্ছে।")).toBeVisible();
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    new RegExp(NAME_BN),
  );
  const ld = await productLd(page);
  expect(ld.name).toBe(NAME_BN);
  expect(ld.description).toContain("নমুনা বাংলা বিবরণ।");
  expect(ld.description).toContain("<script>");

  const section = page.locator("#product-specs");
  await section.getByRole("tab", { name: "বিবরণ" }).click();
  const description = section.getByRole("tabpanel").locator("p[lang]");
  await expect(description).toHaveAttribute("lang", "bn");
  // The stored HTML is there as words, tag by tag.
  await expect(description).toContainText("নমুনা বাংলা বিবরণ।");
  await expect(description).toContainText('<script>window.__xss = "description"</script>');
  await expect(description).toContainText("<img src=x onerror=");

  await section.getByRole("tab", { name: "ওয়ারেন্টি" }).click();
  const terms = section.getByRole("tabpanel").locator("p[lang]");
  await expect(terms).toHaveText("নমুনা ওয়ারেন্টির শর্ত।");
  await expect(terms).toHaveAttribute("lang", "bn");
  await expect(section.getByRole("tabpanel")).toContainText("12 মাসের ওয়ারেন্টি");

  await expectNoInjection(page);
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

test("the English page keeps the English name and description; warranty terms and the note are text", async ({
  page,
}) => {
  await page.goto(TRANSLATED);
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText(NAME_EN);
  await expect(h1).toHaveAttribute("lang", "en");
  const ld = await productLd(page);
  expect(ld.name).toBe(NAME_EN);
  expect(ld.description).toContain("sample description");
  await expect(page.getByRole("main")).not.toContainText("নমুনা বাংলা বিবরণ।");

  // Our take: the shop note with its HTML as words.
  const take = page.getByRole("main").getByRole("region", { name: "Our take" });
  await expect(take).toContainText('Sample note. <script>window.__xss = "note"</script>');

  const section = page.locator("#product-specs");
  await section.getByRole("tab", { name: "Description" }).click();
  await expect(section.getByRole("tabpanel").locator("p[lang]")).toHaveAttribute("lang", "en");
  await section.getByRole("tab", { name: "Warranty" }).click();
  const panel = section.getByRole("tabpanel");
  await expect(panel).toContainText("12 months warranty");
  await expect(panel.locator("p[lang]")).toHaveText(
    `Sample warranty terms in English. <img src=x onerror="window.__xss = 'warranty'">`,
  );
  await expectNoInjection(page);
});

test("/bn without Bangla text: the English name and description with the notice, as before", async ({
  page,
}) => {
  await page.goto(`/bn${NONE}`);
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("Hikvision IPC2117-4MP IP Camera");
  await expect(h1).toHaveAttribute("lang", "en");
  await expect(page.getByText("এই পণ্যের কিছু তথ্য আপাতত ইংরেজিতে দেখানো হচ্ছে।")).toBeVisible();
});

test("a product without warranty terms keeps one plain line under Warranty (issue 1739)", async ({
  page,
}) => {
  for (const [path, line] of [
    [FULL, "12 months warranty"],
    [NONE, null],
  ] as const) {
    await page.goto(path);
    const section = page.locator("#product-specs");
    await section.getByRole("tab", { name: "Warranty" }).click();
    const panel = section.getByRole("tabpanel");
    // The heading, then the line itself: no wrapper around it, no language mark on it.
    const text = panel.locator("h2 + p");
    await expect(text).toHaveAttribute("class", "text-body-lg text-fg-secondary");
    if (line) await expect(text).toHaveText(line);
    await expect(panel.locator("p")).toHaveCount(1);
  }
});
