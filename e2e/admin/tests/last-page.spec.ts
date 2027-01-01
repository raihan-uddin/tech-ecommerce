import { expect, test } from "@playwright/test";
import { openScreen, staffState } from "../staff.ts";

// Issue 2066: the only row of the last page is finished while staff look at the list. The screen
// goes back to the last page that has rows. Issue 2085: the other paged lists do the same
// (Redirects here; Brands, Media, SEO, Reviews, Questions and Deletion requests use the same
// hook). The server's answers are played in the browser: page 2 is asked for when 51 rows
// match, and answered when 50 are left.

test.use({ storageState: staffState("owner") });

const order = {
  id: "order_e2e_last_page",
  display_id: 90210,
  created_at: "2026-12-20T06:00:00.000Z",
  customer: null,
  phone: null,
  district: null,
  items: [],
  total: 1000,
  payment: "cod",
  paid: false,
  cod_call: null,
  delivery: "inside_dhaka",
  courier: null,
  tracking_number: null,
  status: "new",
  to_pack: [],
};
const parcel = {
  id: "ful_e2e_last_page",
  order_id: order.id,
  display_id: order.display_id,
  parcel: { n: 1, count: 1 },
  packed_at: order.created_at,
  updated_at: order.created_at,
  customer: null,
  area: null,
  courier: null,
  tracking_number: null,
  tracking_url: null,
  group: "waiting",
  status: null,
  raw_status: null,
  by_hand: false,
  own_delivery: false,
  carried_by: null,
  sandbox: false,
  booking_unclear: false,
  bookable: false,
  cod_amount: 0,
};

const redirect = {
  id: "redir_e2e_last_page",
  from_path: "/e2e-last-page",
  to_path: "/",
  type: "301",
};

for (const { screen, list, row, text, empty } of [
  {
    screen: "/order-queue",
    list: "orders",
    row: order,
    text: "#90210",
    empty: "No orders match these filters.",
  },
  {
    screen: "/shipments",
    list: "shipments",
    row: parcel,
    text: "#90210",
    empty: "No parcels match these filters.",
  },
  {
    screen: "/redirects",
    list: "redirects",
    row: redirect,
    text: "/e2e-last-page",
    empty: "No redirects yet.",
  },
]) {
  test(`${screen}: an empty last page goes back to the page before`, async ({ page }) => {
    let finished = false;
    await page.route(`**/admin${screen}?**`, async (route) => {
      const res = await route.fetch();
      const second = new URL(route.request().url()).searchParams.get("offset") === "50";
      if (second) finished = true;
      await route.fulfill({
        response: res,
        json: { ...(await res.json()), [list]: second ? [] : [row], count: finished ? 50 : 51 },
      });
    });
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, screen);
    const main = page.locator("main");
    await expect(main.getByText(text)).toBeVisible();

    // The list's own pager is the first on the screen.
    await main.getByRole("button", { name: "Next" }).first().click();
    await expect.poll(() => finished).toBe(true);
    await expect(main.getByText(text)).toBeVisible();
    await expect(main.getByText(empty)).toHaveCount(0);
  });
}
