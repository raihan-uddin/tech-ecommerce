import { expect, test, type Page } from "@playwright/test";

// /recently-viewed (issue 1070): "Continue where you left off" as its own page, on the mock Store
// API (E2E_MOCK=1). Products: Hikvision IPC2102-4MP at ৳3,200, Uniview IPC2101-3MP at ৳2,350.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
/** The visitor's cookie choice (the suite's default is "denied"), set before the first page loads. */
const consent = (page: Page, choice: "granted" | "denied") =>
  page.addInitScript((c) => window.localStorage.setItem("tn_consent", c), choice);
const recentCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "tn_recent");

for (const c of [
  {
    prefix: "",
    title: "Continue where you left off",
    clear: "Clear history",
    empty: "No recently viewed products",
  },
  {
    prefix: "/bn",
    title: "যেখানে থেমেছিলেন, সেখান থেকে শুরু করুন",
    clear: "দেখা পণ্যের তালিকা মুছুন",
    empty: "সম্প্রতি দেখা কোনো পণ্য নেই",
  },
]) {
  test(`${c.prefix}/recently-viewed lists viewed products newest first; Clear history empties it`, async ({
    page,
  }) => {
    await consent(page, "granted");
    await page.goto(`${c.prefix}/hikvision-ipc2102-4mp`);
    await expect.poll(async () => (await recentCookie(page))?.value).toBeTruthy();
    await page.goto(`${c.prefix}/uniview-ipc2101-3mp`);
    await expect.poll(async () => (await recentCookie(page))?.value).toContain("%2C");

    const response = await page.goto(`${c.prefix}/recently-viewed`);
    expect(response?.headers()["cache-control"] ?? "").not.toMatch(/public/);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("heading", { name: c.title, level: 1 })).toBeVisible();
    const items = page.getByTestId("recent-list").locator("> li");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText("Uniview IPC2101-3MP");
    await expect(items.nth(0)).toContainText("৳2,350");
    await expect(items.nth(1)).toContainText("Hikvision IPC2102-4MP");
    await expect(items.nth(0).getByRole("link")).toHaveAttribute(
      "href",
      `${c.prefix}/uniview-ipc2101-3mp`,
    );

    await page.getByRole("button", { name: c.clear }).click();
    await expect(page.getByRole("heading", { name: c.empty, level: 1 })).toBeVisible();
    await expect(page.getByTestId("recent-list")).toHaveCount(0);
    expect(await recentCookie(page)).toBeUndefined();
  });
}

test("/recently-viewed without history shows the empty state, also for an unknown id", async ({
  page,
}) => {
  const first = await page.goto("/recently-viewed");
  expect(first?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "No recently viewed products", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Start Shopping" })).toHaveAttribute("href", "/");

  await page.context().addCookies([{ name: "tn_recent", value: "prod_does_not_exist", url: BASE }]);
  const second = await page.goto("/recently-viewed");
  expect(second?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "No recently viewed products", level: 1 }),
  ).toBeVisible();
});
