import { expect, test } from "@playwright/test";

// Product page extras (issue 907): Frequently Bought Together from the staff's `bought_with`,
// the product video (played in a dialog) and the desktop Similar Products side list. Mock product
// i = 14 lists an NVR, the per-metre cable and an out-of-stock NVR, and has a video; i = 1 has
// none of them. Prices: own ৳13,400, NVR ৳27,850, cable ৳45 a metre.
// Issue 175: the out-of-stock NVR is listed too, unticked and disabled, and is never added.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const WITH = "/imou-ipc2114-4mp";
const WITHOUT = "/uniview-ipc2101-3mp";

test("bought together: a live total, the out-of-stock pick left out of it, and Add all puts the rest in the cart", async ({
  page,
}) => {
  await page.goto(WITH);
  const card = page.getByTestId("bought-together");
  await expect(card.getByRole("heading", { name: "Frequently Bought Together" })).toBeVisible();
  await expect(card.getByRole("checkbox")).toHaveCount(3);
  // The out-of-stock NVR: unticked, cannot be ticked, and says why in words.
  const out = card.getByRole("checkbox", { name: /NVR4132/ });
  await expect(out).not.toBeChecked();
  await expect(out).toBeDisabled();
  await expect(out).toHaveAccessibleDescription("Out of stock");
  const row = card.getByRole("listitem").filter({ hasText: "NVR4132" });
  await expect(row.getByText("Out of stock")).toBeVisible();
  await row.getByText("NVR4132").click({ force: true });
  await expect(out).not.toBeChecked();
  for (const name of [/NVR4131/, /CAT6/])
    await expect(card.getByRole("checkbox", { name })).toBeChecked();
  // Neither the total nor the count has it.
  await expect(card.getByText("per metre")).toBeVisible();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,295");
  const add = card.getByRole("button", { name: "Add All 3 to Cart" });
  await expect(add).toBeVisible();

  // Untick the cable: total and button follow.
  await card.getByRole("checkbox", { name: /CAT6/ }).uncheck();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,250");
  await card.getByRole("button", { name: "Add All 2 to Cart" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("IPC2114");
  await expect(drawer).toContainText("NVR4131");
  await expect(drawer).not.toContainText("CAT6");
  await expect(drawer).not.toContainText("NVR4132");
});

test("bought together, /bn: Bangla labels, Latin digits", async ({ page }) => {
  await page.goto(`/bn${WITH}`);
  const card = page.getByTestId("bought-together");
  await expect(card.getByRole("heading", { name: "প্রায়ই একসাথে কেনা হয়" })).toBeVisible();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,295");
  await expect(card.getByRole("button", { name: "3টিই কার্টে যোগ করুন" })).toBeVisible();
  // Issue 175: the out-of-stock pick, in Bangla.
  const out = card.getByRole("checkbox", { name: /NVR4132/ });
  await expect(out).toBeDisabled();
  await expect(out).not.toBeChecked();
  await expect(out).toHaveAccessibleDescription("স্টকে নেই");
  await expect(card.getByText("স্টকে নেই")).toBeVisible();
});

// The product video plays on the page in YouTube's privacy mode, and only after a tap: before
// it, no frame and no request to a YouTube or Google host. The player itself never loads here.
const EMBED = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";
const GOOGLE = /youtube|ytimg|ggpht|google|gstatic|doubleclick/;

for (const [locale, path, play, title, close, watch] of [
  ["EN", WITH, /^Play the video of /, /IPC2114.* video$/, "Close", "Watch on YouTube"],
  ["বাংলা", `/bn${WITH}`, /-এর ভিডিও চালান$/, /IPC2114.*-এর ভিডিও$/, "বন্ধ করুন", "YouTube-এ দেখুন"],
] as const) {
  test(`video (${locale}): nothing from YouTube before the tap, then the privacy-mode player in a dialog`, async ({
    page,
    isMobile,
  }) => {
    const hosts: string[] = [];
    page.on("request", (r) => hosts.push(new URL(r.url()).host));
    await page.route(/youtube/, (route) => route.abort());
    await page.goto(path);
    // Desktop: the play thumbnail in the strip. Below desktop: the "Video" button.
    const trigger = isMobile
      ? page.getByRole("button", { name: play }).filter({ visible: true })
      : page.getByTestId("video-thumb");
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAccessibleName(play);
    if (isMobile) expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("iframe")).toHaveCount(0);
    expect(hosts.filter((h) => GOOGLE.test(h))).toEqual([]);

    await trigger.click();
    const dialog = page.getByRole("dialog", { name: title });
    const frame = dialog.locator("iframe");
    await expect(frame).toHaveAttribute("src", `${EMBED}?autoplay=1&rel=0`);
    await expect(frame).toHaveAttribute("title", title);
    await expect(frame).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    // 16:9.
    const box = (await frame.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
    // Focus is inside the dialog; the link is for when the frame is blocked.
    await expect(dialog.getByRole("button", { name: close })).toBeFocused();
    const link = dialog.getByRole("link", { name: watch });
    await expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    // Only the privacy-mode host was asked for.
    await expect
      .poll(() => [...new Set(hosts.filter((h) => GOOGLE.test(h)))])
      .toEqual(["www.youtube-nocookie.com"]);

    // Closing removes the player (playback stops) and gives the focus back.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test("video: no autoplay for people who asked for reduced motion", async ({ page, isMobile }) => {
  await page.route(/youtube/, (route) => route.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(WITH);
  await (
    isMobile
      ? page.getByRole("button", { name: /^Play the video of / }).filter({ visible: true })
      : page.getByTestId("video-thumb")
  ).click();
  await expect(page.getByRole("dialog").locator("iframe")).toHaveAttribute("src", `${EMBED}?rel=0`);
});

test("video: on a phone held sideways the close button and the whole player stay on screen", async ({
  page,
}) => {
  await page.route(/youtube/, (route) => route.abort());
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(WITH);
  await page
    .getByRole("button", { name: /^Play the video of / })
    .filter({ visible: true })
    .click();
  const dialog = page.getByRole("dialog");
  const frame = dialog.locator("iframe");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
  await expect(frame).toBeInViewport({ ratio: 1 });
  const box = (await frame.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
});

test("without picks or a video, neither shows (and no 360° view anywhere)", async ({ page }) => {
  await page.goto(WITHOUT);
  await expect(page.getByTestId("bought-together")).toHaveCount(0);
  await expect(page.getByTestId("video-thumb")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Play the video/ })).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toMatch(/360/);
});

test("similar side list: desktop only, other products than the grid, + Compare on each row", async ({
  page,
  isMobile,
}) => {
  await page.goto(WITHOUT);
  const side = page.getByTestId("similar-side");
  if (isMobile) {
    await expect(side).toBeHidden();
    return;
  }
  await expect(side.getByRole("heading", { name: "More similar products" })).toBeVisible();
  const sideLinks = await side
    .getByRole("link")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  expect(sideLinks.length).toBeGreaterThan(0);
  expect(sideLinks.length).toBeLessThanOrEqual(4);
  const gridLinks = await page
    .locator("main a[href]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  // Each side product appears once on the page: not also in the related grid.
  for (const h of sideLinks) expect(gridLinks.filter((g) => g === h)).toHaveLength(1);
  // "+ Compare" on every row (#192, Figma 198:3847), beside the product link, not inside it.
  const rows = side.getByRole("listitem");
  const toggles = side.getByTestId("compare-toggle");
  await expect(toggles).toHaveCount(await rows.count());
  await expect(side.getByRole("link").getByRole("button")).toHaveCount(0);
  const first = toggles.first();
  await expect(first).toHaveText("+ Compare");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
});
