import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Reviews & questions (issue 326): ten reviews ticked and approved in one go, as the Sales /
// Showroom role. The ten reviews come from the seed (seed-staff.cjs).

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
