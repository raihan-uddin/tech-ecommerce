import { expect, test, type Page } from "@playwright/test";

// Product page delivery card (issue 906, T-03 198:3769, M06 30:14923). Fees come from the mock
// `GET /store/settings/storefront` (inside ৳60, outside ৳120, pickup 0, free over ৳5,000); the
// free_over null case is in free-delivery-off.spec.ts. The zone is kept in localStorage.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const card = (page: Page) => page.getByTestId("delivery-card").filter({ visible: true });

for (const c of [
  {
    prefix: "",
    inside: "Inside Dhaka",
    outside: "Outside Dhaka",
    change: "Change",
    free: "Free home delivery on orders over ৳5,000",
    pickupFree: "Free",
  },
  {
    prefix: "/bn",
    inside: "ঢাকার ভেতরে",
    outside: "ঢাকার বাইরে",
    change: "পরিবর্তন",
    free: "৳5,000-এর বেশি অর্ডারে ফ্রি হোম ডেলিভারি",
    pickupFree: "ফ্রি",
  },
]) {
  const lang = c.prefix || "en";

  test(`fees from settings; the zone switch changes the fee and survives a reload (${lang})`, async ({
    page,
  }) => {
    await page.goto(`${c.prefix}/uniview-ipc2101-3mp`);
    const box = card(page);
    await expect(box).toHaveCount(1);
    // Default zone: inside Dhaka, its fee from settings.
    await expect(box.getByTestId("zone-fee")).toHaveText(`${c.inside} · ৳60`);
    await expect(box.getByTestId("free-over")).toHaveText(c.free);
    await expect(box.getByTestId("pickup-text")).toHaveText(new RegExp(`^${c.pickupFree}`));

    const toggle = box.getByRole("button", { name: new RegExp(c.change) });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const outside = box.getByRole("radio", { name: new RegExp(c.outside) });
    await expect(box.getByRole("radio", { name: new RegExp(c.inside) })).toBeChecked();
    // Centred first: on phones the sticky buy bar covers the bottom of the screen.
    await outside.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await outside.check();
    await expect(box.getByTestId("zone-fee")).toHaveText(`${c.outside} · ৳120`);
    await expect(box).toHaveAttribute("data-zone", "outside");

    // 44 px targets (the radio rows and the toggle).
    for (const el of [toggle, outside]) {
      const hit = await el.evaluate((n) => {
        const target = n.closest("label") ?? n;
        const after = getComputedStyle(target, "::after");
        const r = target.getBoundingClientRect();
        return Math.max(r.height, parseFloat(after.height) || 0);
      });
      expect(hit).toBeGreaterThanOrEqual(44);
    }

    await page.reload();
    await expect(card(page).getByTestId("zone-fee")).toHaveText(`${c.outside} · ৳120`);
    expect(await page.evaluate(() => localStorage.getItem("tn_delivery_zone"))).toBe("outside");
  });

  test(`no express delivery, dates or outlet counts (${lang})`, async ({ page }) => {
    await page.goto(`${c.prefix}/uniview-ipc2101-3mp`);
    await expect(card(page)).toHaveCount(1);
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/express|today by|tomorrow|get it by|stock at our outlets/i);
    expect(text).not.toMatch(/এক্সপ্রেস|আগামীকাল/);
  });
}

for (const path of ["/uniview-cat6", "/hikvision-ipc2107-3mp"]) {
  test(`per-metre and call-for-price products show the same fees (${path})`, async ({ page }) => {
    await page.goto(path);
    await expect(card(page).getByTestId("zone-fee")).toHaveText("Inside Dhaka · ৳60");
    await expect(card(page).getByTestId("free-over")).toBeVisible();
  });
}
