import { expect, test } from "@playwright/test";

// Price history chart (issue 905, Figma 198:3641). Mock product i = 27 (৳24,450 today) has four
// recorded prices: +900 (200 days ago), +550 (120), -450 (40, the lowest) and today's (10).
// i = 14 has one recorded price and i = 1 none: neither shows a chart.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const WITH = "/hikvision-ipc2127-2mp";
const ONE_POINT = "/imou-ipc2114-4mp";
const NONE = "/uniview-ipc2101-3mp";

test("the chart shows the recorded changes of the chosen period", async ({ page }) => {
  await page.goto(WITH);
  const card = page.getByTestId("price-history");
  await expect(card.getByRole("heading", { name: "Price History" })).toBeVisible();
  const pills = card.getByRole("group", { name: "Period" }).getByRole("button");
  await expect(pills).toHaveText(["30 days", "90 days", "180 days"]);
  await expect(card.getByRole("button", { name: "90 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card.getByTestId("price-chart")).toBeVisible();
  await expect(card.getByTestId("price-lowest")).toBeVisible();
  // 90 days: opens at ৳25,000, drops to ৳24,000, back to ৳24,450.
  await expect(card).toContainText("Lowest in this period: ৳24,000");
  await expect(card).toContainText("Today: ৳24,450.");
  await expect(card.getByRole("row")).toHaveCount(3); // header + two changes

  await card.getByRole("button", { name: "30 days" }).click();
  await expect(card.getByRole("button", { name: "30 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card.getByRole("row")).toHaveCount(2);
  await expect(card).toContainText("Lowest in this period: ৳24,000");

  await card.getByRole("button", { name: "180 days" }).click();
  await expect(card.getByRole("row")).toHaveCount(4);

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("/bn: Bangla labels, Latin digits", async ({ page }) => {
  await page.goto(`/bn${WITH}`);
  const card = page.getByTestId("price-history");
  await expect(card.getByRole("heading", { name: "দামের ইতিহাস" })).toBeVisible();
  await expect(card.getByRole("button", { name: "90 দিন" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card).toContainText("আজ: ৳24,450");
});

test("no chart without at least two recorded prices", async ({ page }) => {
  for (const path of [ONE_POINT, NONE]) {
    await page.goto(path);
    await expect(page.getByRole("tab", { name: "Specification" })).toBeVisible();
    await expect(page.getByTestId("price-history")).toHaveCount(0);
  }
});
