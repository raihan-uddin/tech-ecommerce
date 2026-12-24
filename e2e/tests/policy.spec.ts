import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { expectNoPlaceholders } from "./helpers.ts";

// Policy pages: last-updated caption and "In short" summary box under the title (#930, Figma
// 252:59683). Both come from the page's own Markdown; pages without them are unchanged.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

for (const { path, prefix, title } of [
  { path: "/privacy", prefix: "Last updated:", title: "In short" },
  { path: "/bn/privacy", prefix: "সর্বশেষ আপডেট:", title: "সংক্ষেপে" },
]) {
  test(`${path}: caption above the article, summary box with its title and three items`, async ({
    page,
  }) => {
    await page.goto(path);
    const main = page.locator("main");
    await expect(page.locator("h1")).toHaveCount(1);

    const caption = main.getByTestId("last-updated");
    await expect(caption).toHaveCount(1);
    const captionText = ((await caption.textContent()) ?? "").trim();
    expect(captionText.startsWith(prefix)).toBe(true);
    const date = captionText.slice(prefix.length).trim();
    expect(date).not.toBe("");
    // The date is shown once: the line is taken out of the article body.
    expect(((await main.textContent()) ?? "").split(date)).toHaveLength(2);
    expect(((await main.textContent()) ?? "").split(prefix)).toHaveLength(2);

    const box = main.getByTestId("in-short");
    await expect(box).toHaveCount(1);
    await expect(box.getByRole("heading", { level: 2 })).toHaveText(title);
    await expect(box.getByRole("listitem")).toHaveCount(3);

    // Order: title, caption, summary box, article body.
    const body = main.locator('[data-testid="in-short"] + div');
    await expect(body.locator("h2").first()).toBeVisible();
    const before = (a: string, b: string) =>
      page.evaluate(
        ([first, second]) =>
          Boolean(
            document
              .querySelector(first!)!
              .compareDocumentPosition(document.querySelector(second!)!) &
            Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        [a, b],
      );
    expect(await before("main h1", '[data-testid="last-updated"]')).toBe(true);
    expect(await before('[data-testid="last-updated"]', '[data-testid="in-short"]')).toBe(true);
    expect(await before('[data-testid="last-updated"]', '[data-testid="in-short"] + div')).toBe(
      true,
    );
    await expectNoPlaceholders(page);
  });
}

test("/about has no last-updated caption and no summary box", async ({ page }) => {
  await page.goto("/about");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByTestId("last-updated")).toHaveCount(0);
  await expect(page.getByTestId("in-short")).toHaveCount(0);
});

// Issue 586: an image brings its info pages prerendered from the release's files. The signal that
// deploy.sh sends after the start must drop them, else a page unpublished in the CMS is back.
test("the CMS's signal drops an info page that came with the release", async ({ request }) => {
  const secret = process.env.REVALIDATE_SECRET;
  test.skip(!secret, "needs REVALIDATE_SECRET");
  const copy = async () =>
    (await request.get("/bn/cookie-policy")).headers()["x-nextjs-cache"] ?? "none";
  // Again when another test's visit rendered the page in between.
  await expect(async () => {
    await expect.poll(copy).toBe("HIT");
    const body = JSON.stringify({ tags: ["cms:pages"] });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const mac = createHmac("sha256", secret!).update(`${timestamp}.${body}`).digest("hex");
    const res = await request.post("/api/revalidate", {
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": `sha256=${mac}`,
      },
      data: body,
    });
    expect(res.status()).toBe(200);
    expect(await copy()).not.toBe("HIT");
  }).toPass();
});
