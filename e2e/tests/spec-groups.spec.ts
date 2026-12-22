import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Spec table group headers on the product page (issue 1500, T-03 198:3482, header 198:3486).
// Mock Store API: imou-ipc2104-3mp has Lens (group "Lens", rank 5), Resolution (group "Image",
// rank 10) and Audio (no group). Desktop shows a header row where each group starts, and "Other"
// before the ungrouped rows; phones (TM-03 198:11023) keep the plain list.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PRODUCT = "/imou-ipc2104-3mp";

const COPY = {
  "": {
    headers: ["Lens", "Image", "Other"],
    rows: ["Lens", "Lens", "Image", "Resolution", "Other", "Audio"],
  },
  "/bn": {
    headers: ["লেন্স", "ছবি", "অন্যান্য"],
    rows: ["লেন্স", "লেন্স", "ছবি", "রেজোলিউশন", "অন্যান্য", "অডিও"],
  },
};

/** The fonts Chromium really drew a node's text with. */
async function renderedFonts(page: Page, selector: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  await cdp.detach();
  return fonts.map((f) => f.familyName);
}

for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: group header rows on desktop only, in rank order, ungrouped rows last`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(prefix + PRODUCT);
    const table = page.locator("#product-specs table");
    const headers = table.locator('th[scope="colgroup"]');
    await expect(headers).toHaveCount(3);
    // Grouped rows by rank, then the ungrouped Audio row under "Other".
    expect(
      await table
        .locator("tr")
        .evaluateAll((rows) => rows.map((r) => r.firstElementChild!.textContent)),
    ).toEqual(COPY[prefix].rows);
    await expect(headers.first()).toHaveAttribute("lang", prefix ? "bn" : "en");
    await expect(headers.first()).toHaveAttribute("colspan", "2");

    if (isMobile) {
      await expect(headers.first()).toBeHidden();
      await expect(headers.last()).toBeHidden();
      await expect(table.getByRole("rowheader").first()).toBeVisible();
    } else {
      await expect(headers).toHaveText(COPY[prefix].headers);
      // Token colours, whatever the client theme: the same utilities on a probe.
      const expected = await page.evaluate(() => {
        const probe = document.createElement("i");
        probe.className = "bg-brand-primary-soft text-brand-primary-text";
        document.body.append(probe);
        const s = getComputedStyle(probe);
        const out = { bg: s.backgroundColor, color: s.color };
        probe.remove();
        return out;
      });
      const style = await headers.first().evaluate((e) => {
        const s = getComputedStyle(e);
        return {
          bg: s.backgroundColor,
          color: s.color,
          radius: s.borderTopLeftRadius,
          weight: s.fontWeight,
          size: s.fontSize,
          padding: s.padding,
          border: s.borderBottomWidth,
        };
      });
      expect(style).toEqual({
        ...expected,
        radius: "6px",
        weight: "600",
        size: "14px",
        padding: "10px 16px",
        border: "0px",
      });
      // Full width of the table; 10 px padding around one line: 40 px in English (198:3486),
      // the token's taller Bangla line height on /bn.
      const box = (await headers.first().boundingBox())!;
      expect(box.width).toBe((await table.boundingBox())!.width);
      const line = await headers
        .first()
        .evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
      expect(box.height).toBe(line + 20);
      if (!prefix) expect(box.height).toBe(40);
      if (prefix) {
        // The semibold face of Hind Siliguri ("Hind Siliguri SemiBold").
        expect((await renderedFonts(page, '#product-specs th[scope="colgroup"]')).join()).toMatch(
          /^Hind Siliguri/,
        );
      }
    }
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("a product with no groups has no header rows", async ({ page }) => {
  await page.goto("/uniview-ipc2101-3mp");
  await expect(page.locator("#product-specs table tr").first()).toBeAttached();
  await expect(page.locator('#product-specs th[scope="colgroup"]')).toHaveCount(0);
});
