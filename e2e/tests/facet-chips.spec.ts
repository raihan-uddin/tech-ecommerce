import { expect, type Locator, type Page, test } from "@playwright/test";

// Lens pills (issue 969) on the mock index: the facet definition says display chip.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.E2E_MEILI,
  "needs E2E_BASE_URL, E2E_MOCK=1 and E2E_MEILI=1",
);

const IP = "/cctv-camera/ip-camera";
const LENS_MODELS = ["IPC2101", "IPC2107", "IPC2113", "IPC2119", "IPC2125"];

async function paint(pill: Locator) {
  return pill.evaluate((el) => {
    const cs = getComputedStyle(el);
    const probe = document.createElement("div");
    // Tailwind inlines theme colours as --tn-* (the --color-* names are not on the element).
    probe.style.backgroundColor = "var(--tn-brand-primary-soft)";
    probe.style.border = "1px solid var(--tn-brand-primary)";
    (el.parentElement ?? document.body).append(probe);
    const p = getComputedStyle(probe);
    const out = {
      background: cs.backgroundColor,
      border: cs.borderTopColor,
      soft: p.backgroundColor,
      primary: p.borderTopColor,
    };
    probe.remove();
    return out;
  });
}

async function expectPill(pill: Locator, visual: number) {
  await pill.scrollIntoViewIfNeeded();
  const box = (await pill.boundingBox())!;
  expect(Math.round(box.height)).toBe(visual);
  expect(box.width).toBeGreaterThanOrEqual(44);
  const metrics = await pill.evaluate((el) => {
    const after = getComputedStyle(el, "::after");
    const top = Number.parseFloat(after.top);
    const bottom = Number.parseFloat(after.bottom);
    return {
      hit: el.getBoundingClientRect().height - top - bottom,
      radius: Number.parseFloat(getComputedStyle(el).borderRadius),
    };
  });
  expect(metrics.hit).toBeGreaterThanOrEqual(44);
  expect(metrics.radius).toBeGreaterThanOrEqual(18);
}

async function expectLensResults(page: Page) {
  await expect(page).toHaveURL(/attr_lens=2\.8(?:\+|%20)mm/);
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles).toHaveLength(5);
  for (const model of LENS_MODELS) expect(titles.some((t) => t.includes(model))).toBe(true);
  expect(titles.some((t) => t.includes("IPC2104"))).toBe(false);
}

test("desktop: lens values are pills, a choice filters, and the applied chip shows", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(IP);
  const filters = page.getByRole("form", { name: "Filters" });
  const resolution = filters.getByRole("group", { name: "Resolution" });
  await expect(resolution.getByRole("checkbox").first()).toBeVisible();
  const lens = filters.getByRole("group", { name: "Lens" });
  const selected = lens.locator("label", { hasText: "2.8 mm" });
  const other = lens.locator("label", { hasText: "3.6 mm" });
  await expectPill(selected, 36);
  await expectPill(other, 36);
  expect((await paint(other)).background).not.toBe((await paint(other)).soft);

  await selected.click();
  await expectLensResults(page);
  const applied = page.getByRole("navigation", { name: "Active filters" });
  await expect(applied.getByRole("link", { name: "Remove filter: 2.8 mm" })).toBeVisible();
  const box = page.getByRole("checkbox", { name: /^2\.8 mm \(\d+\)$/ });
  await expect(box).toBeChecked();
  const on = await paint(
    page.getByRole("form", { name: "Filters" }).locator("label", { hasText: "2.8 mm" }),
  );
  expect(on.background).toBe(on.soft);
  expect(on.border).toBe(on.primary);
  const off = await paint(
    page.getByRole("form", { name: "Filters" }).locator("label", { hasText: "3.6 mm" }),
  );
  expect(off.background).not.toBe(off.soft);
});

test("desktop /bn: lens pills filter and the applied chip uses the Bangla name", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(`/bn${IP}`);
  const filters = page.getByRole("form", { name: "ফিল্টার" });
  const selected = filters
    .getByRole("group", { name: "লেন্স" })
    .locator("label", { hasText: "2.8 mm" });
  await expectPill(selected, 36);
  await selected.click();
  await expectLensResults(page);
  await expect(
    page
      .getByRole("navigation", { name: "যেসব ফিল্টার দেওয়া আছে" })
      .getByRole("link", { name: "ফিল্টার মুছুন: 2.8 mm" }),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^2\.8 mm \(\d+\)$/ })).toBeChecked();
});

test("mobile sheet: lens pills filter when Show results is pressed", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto(IP);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  const lens = sheet.getByRole("group", { name: "Lens" });
  const selected = lens.locator("label", { hasText: "2.8 mm" });
  await expectPill(selected, 30);
  await selected.click();
  await expect(sheet.getByRole("checkbox", { name: /^2\.8 mm \(\d+\)$/ })).toBeChecked();
  const on = await paint(selected);
  expect(on.background).toBe(on.soft);
  expect(on.border).toBe(on.primary);
  await sheet.getByRole("button", { name: "Show results", exact: true }).click();
  await expectLensResults(page);
  await expect(
    page.getByRole("navigation", { name: "Active filters" }).getByRole("link", {
      name: "Remove filter: 2.8 mm",
    }),
  ).toBeVisible();
});

test("mobile /bn: the sheet's lens pill filters and shows the applied chip", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto(`/bn${IP}`);
  await page.getByRole("button", { name: "ফিল্টার", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "ফিল্টার" });
  const selected = sheet
    .getByRole("group", { name: "লেন্স" })
    .locator("label", { hasText: "2.8 mm" });
  await expectPill(selected, 30);
  await selected.click();
  await expect(sheet.getByRole("checkbox", { name: /^2\.8 mm \(\d+\)$/ })).toBeChecked();
  await sheet.getByRole("button", { name: "ফলাফল দেখুন", exact: true }).click();
  await expectLensResults(page);
  await expect(
    page
      .getByRole("navigation", { name: "যেসব ফিল্টার দেওয়া আছে" })
      .getByRole("link", { name: "ফিল্টার মুছুন: 2.8 mm" }),
  ).toBeVisible();
});
