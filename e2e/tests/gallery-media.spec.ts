import { readdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// The product gallery's video and 360° slots (issue 733; Figma 198:3344 chip, 198:3359 eye thumb)
// on the mock Store API: a product with an uploaded MP4 on the client's media host (an absolute
// address, so the production Content Security Policy's media-src is checked) and eight 360°
// photos on the shop itself, and one without either. Desktop (1440) and mobile (390).

const WITH = "/imou-ipc2119-3mp";
const TITLE = "Imou IPC2119-3MP IP Camera";
const WITHOUT = "/uniview-ipc2101-3mp";
/** The client the storefront is built for (CLIENT), else the first one in clients/. */
const CLIENT_ID =
  process.env.CLIENT ??
  readdirSync(new URL("../../clients/", import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()[0]!;
/** The MP4 is on the client's media host (media.<domain>), as uploads are in production. */
const DOMAIN = (
  JSON.parse(
    readFileSync(new URL(`../../clients/${CLIENT_ID}/client.json`, import.meta.url), "utf8"),
  ) as { domains: string[] }
).domains[0]!;
const VIDEO = `https://media.${DOMAIN}/v/sample-video.mp4`;

/** Every request the page makes, by full address. */
function paths(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => seen.push(r.url()));
  return seen;
}

test("both slots, and nothing of the video or the 360° view loads before the tap", async ({
  page,
  isMobile,
}) => {
  const seen = paths(page);
  await page.goto(WITH);
  const gallery = page.getByRole("region", { name: "Product photos" });
  // The main photo is still the first photo (the page's LCP image), loaded with priority.
  const main = gallery.locator("button").first().locator("img");
  await expect(main).toHaveAttribute("fetchpriority", "high");
  await expect(main).toHaveAttribute("src", /favicon\.svg/);

  const chip = gallery.getByTestId("view-360-chip");
  await expect(chip).toHaveText("360° View");
  await expect(chip).toHaveAccessibleName(`360° View of ${TITLE}`);
  if (isMobile) {
    // Below desktop there are no thumbnails: the chip and the Video button.
    await expect(gallery.getByTestId("view-360-thumb")).toBeHidden();
    await expect(gallery.getByRole("button", { name: `Play the video of ${TITLE}` })).toBeVisible();
  } else {
    // The eye thumb is the row's last item; the play thumb second.
    const items = gallery.locator("ul > li");
    await expect(items.last().getByTestId("view-360-thumb")).toBeVisible();
    await expect(items.nth(1).getByTestId("video-thumb")).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  expect(seen.filter((p) => p === VIDEO)).toEqual([]);
  await expect(page.getByTestId("view-360")).toHaveCount(0);
});

test("360°: arrow keys, Home / End, buttons and drag turn it; Esc closes", async ({
  page,
  isMobile,
}) => {
  await page.goto(WITH);
  const gallery = page.getByRole("region", { name: "Product photos" });
  await (
    isMobile ? gallery.getByTestId("view-360-chip") : gallery.getByTestId("view-360-thumb")
  ).click();
  const dialog = page.getByRole("dialog", { name: `${TITLE} in 360°` });
  await expect(dialog).toBeVisible();
  const view = dialog.getByRole("slider", { name: `Turn ${TITLE}` });
  await expect(view).toHaveAttribute("aria-valuenow", "1");
  await expect(view).toHaveAttribute("aria-valuetext", "Angle 1 of 8");
  await expect(view).toHaveAttribute("aria-valuemax", "8");
  // One photo on show at a time.
  await expect(view.locator("img:visible")).toHaveCount(1);

  await view.focus();
  await page.keyboard.press("ArrowRight");
  await expect(view).toHaveAttribute("aria-valuenow", "2");
  await page.keyboard.press("End");
  await expect(view).toHaveAttribute("aria-valuenow", "8");
  await page.keyboard.press("ArrowRight");
  await expect(view).toHaveAttribute("aria-valuenow", "1");
  await page.keyboard.press("ArrowLeft");
  await expect(view).toHaveAttribute("aria-valuenow", "8");
  await page.keyboard.press("Home");
  await expect(view).toHaveAttribute("aria-valuenow", "1");

  // The button alternative.
  await dialog.getByRole("button", { name: "Turn right" }).click();
  await expect(view).toHaveAttribute("aria-valuenow", "2");
  await dialog.getByRole("button", { name: "Turn left" }).click();
  await expect(view).toHaveAttribute("aria-valuenow", "1");

  // A drag of 40 px to the right: three photos on (12 px each).
  const box = (await view.boundingBox())!;
  const y = box.y + box.height / 2;
  await view.dispatchEvent("pointerdown", { clientX: box.x + 100, clientY: y, pointerId: 1 });
  await view.dispatchEvent("pointermove", { clientX: box.x + 140, clientY: y, pointerId: 1 });
  await view.dispatchEvent("pointerup", { clientX: box.x + 140, clientY: y, pointerId: 1 });
  await expect(view).toHaveAttribute("aria-valuenow", "4");

  expect(await axeViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("video: the uploaded MP4 plays in the dialog, with the browser's controls, allowed by the CSP", async ({
  page,
  isMobile,
}) => {
  const seen = paths(page);
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) blocked.push(m.text());
  });
  await page.goto(WITH);
  const gallery = page.getByRole("region", { name: "Product photos" });
  await (
    isMobile
      ? gallery.getByRole("button", { name: `Play the video of ${TITLE}` })
      : gallery.getByTestId("video-thumb")
  ).click();
  const dialog = page.getByRole("dialog", { name: `${TITLE} video` });
  const video = dialog.locator("video");
  await expect(video).toHaveAttribute("src", VIDEO);
  await expect(video).toHaveAttribute("controls", "");
  // The shop's own file: no outside player and no "Watch on" link.
  await expect(dialog.locator("iframe")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: /^Watch on/ })).toHaveCount(0);
  // The browser asked the media host for the file: the policy did not refuse it.
  await expect.poll(() => seen.includes(VIDEO)).toBe(true);
  expect(blocked).toEqual([]);
});

test("reduced motion: the video waits for play, the 360° view never turns by itself", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(WITH);
  const gallery = page.getByRole("region", { name: "Product photos" });
  await (
    isMobile
      ? gallery.getByRole("button", { name: `Play the video of ${TITLE}` })
      : gallery.getByTestId("video-thumb")
  ).click();
  const player = page.getByRole("dialog", { name: `${TITLE} video` }).locator("video");
  await expect(player).toBeVisible();
  expect(await player.evaluate((v: HTMLVideoElement) => v.autoplay)).toBe(false);
  await page.keyboard.press("Escape");

  await gallery.getByTestId("view-360-chip").click();
  const view = page.getByRole("slider", { name: `Turn ${TITLE}` });
  await page.waitForTimeout(1000);
  await expect(view).toHaveAttribute("aria-valuenow", "1");
});

test("a product without a video or 360° photos has neither slot", async ({ page }) => {
  await page.goto(WITHOUT);
  const gallery = page.getByRole("region", { name: "Product photos" });
  await expect(gallery).toBeVisible();
  await expect(gallery.getByTestId("view-360-chip")).toHaveCount(0);
  await expect(gallery.getByTestId("view-360-thumb")).toHaveCount(0);
  await expect(gallery.getByTestId("video-thumb")).toHaveCount(0);
});

test("/bn: Bangla labels with Latin digits", async ({ page }) => {
  await page.goto(`/bn${WITH}`);
  const gallery = page.getByRole("region", { name: "পণ্যের ছবি" });
  const chip = gallery.getByTestId("view-360-chip");
  await expect(chip).toHaveText("360° ভিউ");
  await expect(chip).toHaveAccessibleName(`360° ভিউ: ${TITLE}`);
  await chip.click();
  const dialog = page.getByRole("dialog", { name: `${TITLE} 360°-এ` });
  const view = dialog.getByRole("slider", { name: `${TITLE} ঘোরান` });
  await expect(view).toHaveAttribute("aria-valuetext", "8টির মধ্যে 1 নম্বর কোণ");
  await expect(dialog.getByRole("button", { name: "ডানে ঘোরান" })).toBeVisible();
  await expect(dialog).toContainText("ঘোরাতে টানুন, সোয়াইপ করুন বা অ্যারো কী চাপুন।");
  expect(await dialog.innerText()).not.toMatch(/[০-৯]/);
});
