import { expect, test } from "@playwright/test";

// The product page's Downloads block (issue 808). Needs the mock Store API (E2E_MOCK=1).
// fixtures.ts: imou-ipc2114-4mp has two PDF documents (the first with a Bangla title),
// hikvision-ipc2117-4mp has none.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const FULL = "/imou-ipc2114-4mp";
const NONE = "/hikvision-ipc2117-4mp";

for (const l of [
  { prefix: "", heading: "Downloads", first: "Sample datasheet", size: "PDF · 1.5 MB" },
  { prefix: "/bn", heading: "ডাউনলোড", first: "নমুনা ডেটাশিট", size: "PDF · 1.5 MB" },
]) {
  test(`${l.prefix || "/en"}: the PDFs are listed in order, as links that open in a new tab`, async ({
    page,
  }) => {
    await page.goto(`${l.prefix}${FULL}`);
    const block = page.getByTestId("downloads");
    await expect(block).toHaveCount(1);
    await expect(block.getByRole("heading", { level: 3 })).toHaveText(l.heading);
    const links = block.getByRole("link");
    await expect(links).toHaveCount(2);
    await expect(links.first()).toContainText(l.first);
    await expect(links.first()).toContainText(l.size);
    await expect(links.first()).toHaveAttribute(
      "href",
      "https://files.example.com/media-sample-datasheet.pdf",
    );
    await expect(links.first()).toHaveAttribute("target", "_blank");
    await expect(links.first()).toHaveAttribute("rel", /noopener/);
    // The second has no Bangla title: both languages show its English title.
    await expect(links.nth(1)).toContainText("Sample user manual");
  });
}

test("a product without documents shows no Downloads block", async ({ page }) => {
  await page.goto(NONE);
  await expect(page.getByTestId("downloads")).toHaveCount(0);
});

test("the Downloads block does not widen the page", async ({ page }) => {
  await page.goto(FULL);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
