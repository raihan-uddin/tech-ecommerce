import { expect, test } from "@playwright/test";
import { jsonLdProblems } from "../../apps/storefront/test/jsonld-rules.ts";
import {
  axeViolations,
  clientFaq,
  clientPage,
  expectNoPlaceholders,
  pageIndexable,
  plainText,
} from "./helpers.ts";

// Help Center, FAQ and the Contact form (#527, #249, #248). The contact form posts to the mock
// Store API (E2E_MOCK=1), which fails for names starting "fail".
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

// The questions are the client's own words (clients/<id>/content/faq.<locale>.md): the refund
// question, one that does not mention refunds, and the one whose answer is the delivery charge.
// Both language files keep the same questions in the same order.
const faq = clientFaq();
const refundAt = faq.findIndex((q) => /refund/i.test(q.question));
const refund = faq[refundAt]!;
const unrelated = faq.find((q) => !/refund/i.test(q.question + q.answer))!;
const charge = faq.find((q) => q.answer.includes("{{delivery.insideDhaka}}"))!;
/** The answer's opening words, up to its first emphasis, link or setting. */
const opening = (answer: string) => plainText(answer.split(/\*\*|\[|\{\{/)[0]!);

test("help center links to the info pages and the FAQ", async ({ page, isMobile }) => {
  await page.goto("/help");
  await expect(page.getByRole("heading", { level: 1, name: "How can we help?" })).toHaveCount(1);
  const main = page.locator("#main");
  // Names that exist on both the desktop cards and the shorter mobile cards.
  for (const [name, href] of [
    ["Frequently asked questions", "/faq"],
    ["Payments", "/how-to-buy"],
    ["Delivery", "/delivery"],
    ["Warranty", "/warranty"],
    // The way to the contact page: the form button on phones, the corporate card on desktop.
    [isMobile ? "Contact form" : "Corporate & B2B", "/contact"],
  ] as const) {
    await expect(main.getByRole("link", { name, exact: false }).first()).toHaveAttribute(
      "href",
      href,
    );
  }
  const before = page.url();
  await main.getByRole("searchbox", { name: "Search help" }).fill("refunds");
  await main.getByRole("searchbox", { name: "Search help" }).press("Enter");
  // The list is already on the page, so typing does not load /help again.
  await expect(page).toHaveURL(before);
  expect(new URL(page.url()).search).toBe("");
  await expect(main.getByText(refund.question, { exact: true })).toBeVisible();
  await expect(main.getByText(unrelated.question, { exact: true })).toHaveCount(0);
  await expectNoPlaceholders(page);
});

test("help center: no cards for features that are off (package builder, offers, live chat)", async ({
  page,
}) => {
  await page.goto("/help");
  const main = page.locator("#main");
  await expect(main.getByRole("link").first()).toBeVisible();
  await expect(main.locator('a[href*="/package-builder"]')).toHaveCount(0);
  await expect(main.locator('a[href*="/offers"]')).toHaveCount(0);
  await expect(main.getByText("Package Builder", { exact: false })).toHaveCount(0);
  await expect(main.getByText("Offers", { exact: false })).toHaveCount(0);
  await expect(main.getByText("Live chat", { exact: false })).toHaveCount(0);
  await expect(main.getByText("EMI", { exact: false })).toHaveCount(0);
  await expect(main.getByRole("searchbox", { name: "Search help" })).not.toHaveAttribute(
    "placeholder",
    /EMI/,
  );
});

test("help center: a search with no match says so", async ({ page }) => {
  await page.goto("/help?q=zzqqxx");
  const main = page.locator("#main");
  await expect(main.getByRole("searchbox", { name: "Search help" })).toHaveValue("zzqqxx");
  await expect(main.getByText("No answers match that search.")).toBeVisible();
  await expect(main.locator("details")).toHaveCount(0);
});

test("help center: search input shows a visible 2px focus outline on Tab (issue 1498)", async ({
  page,
}) => {
  await page.goto("/help");
  const main = page.locator("#main");
  const input = main.getByRole("searchbox", { name: "Search help" });
  await expect(input).toBeVisible();
  // Use the Skip to content link so keyboard Tab enters #main directly on both desktop and mobile.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  let focused = false;
  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press("Tab");
    if (await input.evaluate((el) => document.activeElement === el)) {
      focused = true;
      break;
    }
  }
  expect(focused).toBe(true);
  await expect(input).toBeFocused();
  const style = await input.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      outlineColor: cs.outlineColor,
    };
  });
  expect(style.outlineStyle).toBe("solid");
  expect(style.outlineWidth).toBe("2px");
  expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
});

test("/bn/help is the Bangla page, not a redirect", async ({ page }) => {
  const response = await page.goto("/bn/help");
  expect(response?.status()).toBe(200);
  expect(response?.request().redirectedFrom()).toBeNull();
  expect(new URL(page.url()).pathname).toBe("/bn/help");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("কীভাবে সাহায্য করতে পারি?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
});

test("faq: accordion opens from the keyboard, all answers are in the HTML, charges from settings", async ({
  page,
}) => {
  await page.goto("/faq");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(clientPage("faq").title);
  const details = page.locator("main details", {
    has: page.getByText(refund.question, { exact: true }),
  });
  const summary = details.locator("summary");
  await expect(details).not.toHaveAttribute("open", "");
  // The answer is in the DOM before the item is opened.
  expect(await details.textContent()).toContain(opening(refund.answer));
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
  await expect(details.getByText(opening(refund.answer), { exact: false })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(details).not.toHaveAttribute("open", "");
  // Delivery charges come from admin settings (the mock has ৳60 and ৳120), never from the text.
  const cost = page.locator("main details", { hasText: charge.question });
  await expect(cost).toContainText("৳60");
  await expect(cost).toContainText("৳120");
  await expectNoPlaceholders(page);
});

test("faq: FAQPage JSON-LD is valid and matches the visible questions", async ({ page }) => {
  await page.goto("/faq");
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = scripts.map((s) => JSON.parse(s)).find((d) => d["@type"] === "FAQPage");
  expect(faq).toBeTruthy();
  expect(jsonLdProblems(faq)).toEqual([]);
  const visible = await page.locator("main details > summary").allTextContents();
  expect(faq.mainEntity.map((q: { name: string }) => q.name)).toEqual(visible.map((v) => v.trim()));
});

test("faq and help in Bangla, with axe clean pages", async ({ page }) => {
  for (const path of ["/help", "/faq", "/bn/help", "/bn/faq"]) {
    await page.goto(path);
    expect([path, await axeViolations(page)]).toEqual([path, []]);
  }
  await page.goto("/bn/faq");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(clientPage("faq", "bn").title);
  await expect(page.getByText(clientFaq("bn")[refundAt]!.question)).toBeVisible();
});

test("faq and how to buy send the shopper to checkout for the payment methods (issue 863)", async ({
  page,
}) => {
  // The pages name no gateway and no fixed number of methods, so switching one on in admin
  // never leaves them wrong. Both languages, whichever client this run is for.
  for (const [prefix, line] of [
    ["", /shown at checkout/],
    ["/bn", /চেকআউটে দেখানো হয়/],
  ] as const) {
    for (const slug of ["faq", "how-to-buy"]) {
      await page.goto(`${prefix}/${slug}`);
      const text = (await page.locator("#main").textContent()) ?? "";
      expect([prefix, slug, text]).toEqual([prefix, slug, expect.stringMatching(line)]);
      expect(text, `${prefix}/${slug}`).not.toMatch(/bkash|sslcommerz|two ways|দুইভাবে/i);
    }
  }
});

test("the footer links help and faq; the sitemaps list them once their text is approved", async ({
  page,
  request,
}) => {
  // Approved text is indexable and listed; a draft or placeholder page is noindex and left out.
  const pagesXml = await (await request.get("/sitemaps/pages.xml")).text();
  const bnXml = await (await request.get("/sitemaps/bn.xml")).text();
  for (const slug of ["help", "faq"]) {
    expect(pagesXml.includes(`/${slug}</loc>`), slug).toBe(pageIndexable(slug));
    expect(bnXml.includes(`/bn/${slug}</loc>`), `bn ${slug}`).toBe(pageIndexable(slug, "bn"));
  }
  await page.goto("/faq");
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(
    pageIndexable("faq") ? 0 : 1,
  );
  await expect(page.locator("footer").getByRole("link", { name: "FAQ" })).toHaveAttribute(
    "href",
    "/faq",
  );
  await expect(page.locator("footer").getByRole("link", { name: "Help Center" })).toHaveAttribute(
    "href",
    "/help",
  );
});

test("contact form: validation, then a success state", async ({ page }) => {
  await page.goto("/contact");
  const form = page.getByRole("form", { name: "Send us a message" });
  await form.getByRole("button", { name: "Send Message" }).click();
  await expect(form.getByText("Fill in this box").first()).toBeVisible();
  await expect(
    form.getByRole("alert").filter({ hasText: "Give a mobile number or an email so we can reply" }),
  ).toBeVisible();

  await form.getByLabel("Your name").fill("Rahim Uddin");
  await form.getByLabel("Mobile number").fill("01712345678");
  await form.getByLabel("Your message").fill("Do you stock 4MP dome cameras?");
  await form.getByRole("button", { name: "Send Message" }).click();
  const sent = page.getByRole("status").filter({ hasText: "Message sent" });
  await expect(sent).toBeVisible();
  await expect(sent).toContainText("C-2026-00001");
  await expect(form).toHaveCount(0);
});

test("contact form: a file over 5 MB is rejected and the form stays", async ({ page }) => {
  await page.goto("/contact");
  const form = page.getByRole("form", { name: "Send us a message" });
  await form.getByLabel("Attachment (optional)").setInputFiles({
    name: "invoice.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
  });
  await expect(form.getByRole("alert").filter({ hasText: "larger than 5 MB" })).toBeVisible();
  await expect(form.getByLabel("Your name")).toBeVisible();
});

test("contact form: when messages cannot be taken, it says to call the hotline", async ({
  page,
}) => {
  await page.goto("/contact");
  const form = page.getByRole("form", { name: "Send us a message" });
  await form.getByLabel("Your name").fill("fail Rahim");
  await form.getByLabel("Email").fill("rahim@example.com");
  await form.getByLabel("Your message").fill("Please call me back.");
  await form.getByRole("button", { name: "Send Message" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "can't take messages online right now. Please call 01700-000000" }),
  ).toBeVisible();
});

test("contact form in Bangla", async ({ page }) => {
  await page.goto("/bn/contact");
  const form = page.getByRole("form", { name: "আমাদের মেসেজ পাঠান" });
  await form.getByLabel("আপনার নাম").fill("রহিম");
  await form.getByLabel("ইমেইল").fill("rahim@example.com");
  await form.getByLabel("আপনার মেসেজ").fill("4MP ডোম ক্যামেরা আছে?");
  await form.getByRole("button", { name: "মেসেজ পাঠান" }).click();
  await expect(page.getByText("মেসেজ পাঠানো হয়েছে")).toBeVisible();
  await expect(page.getByText("C-2026-00001")).toBeVisible();
});
