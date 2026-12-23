import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffPassword, staffState } from "../../staff.ts";

// Reviews & questions, as the Sales / Showroom role. Issue 326: ten reviews ticked and approved
// in one go (the ten reviews come from the seed, seed-staff.cjs). Issue 327: a customer's question
// is answered, the unanswered count drops, and "Show in product FAQ" puts it in the store's FAQ.

test.use({ storageState: staffState("sales_showroom") });

type Review = { id: string; text: string; status: string };

const seeded = async (api: Awaited<ReturnType<typeof staffApi>>) => {
  const { reviews } = await ok<{ reviews: Review[] }>(
    await api.get("/admin/reviews?q=E2E%20review&limit=100"),
  );
  return reviews.filter((r) => r.text.startsWith("E2E review "));
};

test("ticks ten reviews and approves them together", async ({ page }) => {
  const owner = await staffApi("owner");
  // The same start on a first run and on a retry: all ten rejected, none approved.
  const before = await seeded(owner);
  expect(before).toHaveLength(10);
  for (const r of before) {
    await ok(await owner.post(`/admin/reviews/${r.id}`, { data: { status: "rejected" } }));
  }

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Rejected" }).click();
  await page.getByPlaceholder("Search text or product").fill("E2E review");
  await expect(page.getByTestId("moderation-row")).toHaveCount(10);

  const approve = page.getByRole("button", { name: /^Approve selected/ });
  await expect(approve).toBeDisabled();
  await page.getByLabel("Select the reviews on this page (up to 10)").click();
  await expect(approve).toHaveText("Approve selected (10)");
  await approve.click();

  await expect(page.getByText("10 approved").first()).toBeVisible();
  await expect(page.getByTestId("moderation-row")).toHaveCount(0);
  await expect
    .poll(async () => (await seeded(owner)).filter((r) => r.status === "approved").length)
    .toBe(10);
});

test("answers a question, the unanswered count drops, and the FAQ switch puts it in the store's FAQ", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const stamp = Date.now();
  const product = await createProduct(owner, { sku: `E2E-FAQ-${stamp}`, manageInventory: false });
  // A customer signs up and asks (questions need an account).
  const phone = `017${String(stamp).slice(-8)}`;
  // The run's own secret (never one written in a test file).
  const password = staffPassword();
  const { token } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass/register", { data: { phone, password } }),
  );
  const customer = { authorization: `Bearer ${token}` };
  await ok(
    await store.post("/store/customers", {
      headers: customer,
      data: { email: `${phone}@e2e.invalid`, first_name: "Salma", last_name: "Khatun" },
    }),
  );
  const { token: session } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass", { data: { identifier: phone, password } }),
  );
  const question = `E2E question ${stamp}: does it work with an NVR?`;
  await ok(
    await store.post(`/store/products/${product.id}/questions`, {
      headers: { authorization: `Bearer ${session}` },
      data: { question },
    }),
  );
  const faq = async () =>
    ok<{ questions: { question: string; answer: string; answered_by: string | null }[] }>(
      await store.get(`/store/products/${product.id}/questions?faq=1`),
    );
  const waiting = async () =>
    (await ok<{ count: number }>(await owner.get("/admin/questions?status=pending&limit=1"))).count;
  const before = await waiting();
  expect(before).toBeGreaterThan(0);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/reviews");
  // The same number on the menu link and on the tab.
  const menuBadge = () =>
    page
      .locator('a[href="/app/reviews"]')
      .first()
      .evaluate((a) => getComputedStyle(a, "::after").content);
  await expect.poll(menuBadge).toBe(`"${before}"`);
  await expect(page.getByTestId("unanswered-count")).toHaveText(String(before));

  await page.getByRole("tab", { name: /^Questions/ }).click();
  await page.getByPlaceholder("Search text or product").fill(`E2E question ${stamp}`);
  const row = page.getByTestId("moderation-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(question);
  // Not answered yet: it cannot be in the FAQ.
  const faqSwitch = row.getByLabel("Show in product FAQ");
  await expect(faqSwitch).toBeDisabled();
  await row.getByLabel("Answer shown on the product page").fill("Yes, over ONVIF.");
  await row.getByRole("button", { name: "Answer and publish" }).click();
  await expect(page.getByText("Saved").first()).toBeVisible();

  // One fewer waiting, on the tab and on the menu link.
  await expect.poll(waiting).toBe(before - 1);
  if (before > 1) {
    await expect(page.getByTestId("unanswered-count")).toHaveText(String(before - 1));
    await expect.poll(menuBadge).toBe(`"${before - 1}"`);
  } else {
    await expect(page.getByTestId("unanswered-count")).toHaveCount(0);
    await expect.poll(menuBadge).toBe("none");
  }

  // Answered: on the product page, not in its FAQ until the switch is on.
  expect((await faq()).questions).toEqual([]);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Answered" }).click();
  await expect(row).toHaveCount(1);
  await expect(faqSwitch).toBeEnabled();
  await expect(faqSwitch).toHaveAttribute("aria-checked", "false");
  await faqSwitch.click();
  await expect(faqSwitch).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(async () => (await faq()).questions)
    .toEqual([
      expect.objectContaining({ question, answer: "Yes, over ONVIF.", answered_by: null }),
    ]);
});
