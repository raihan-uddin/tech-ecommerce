import { expect, test, type Page } from "@playwright/test";

// Issue 2370: what the product still needs, in the meta line, each a link to the card that fixes it.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "media.view", "prices.view", "stock.view"],
  hidden_menu: [],
};
const everything = {
  no_price: true,
  needs_photo: true,
  missing_content: true,
  needs_check: true,
  possible_duplicates: true,
  noindex: true,
  content_status: "distributor_copy",
  stock_not_counted: true,
};
const check = { product_id: id, reasons: ["other"], status: "open", note: null, flagged_at: null };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown = {}) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function open(page: Page, as: Record<string, unknown> = manager) {
  await fakePost("/fake/me", as);
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(`/catalogue/products/${id}`);
}

const list = (page: Page) => page.getByRole("list", { name: "Needs work" });
const meta = (page: Page) => page.locator("main header h1 + p");

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function removeCategory(page: Page) {
  const categories = page.getByRole("region", { name: "Categories" });
  await categories.getByRole("button", { name: /^Remove / }).click();
  await page.keyboard.press("Escape");
  await categories.getByRole("button", { name: "Save" }).click();
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("every item is named as the list's chip and leads to its card, clear of the header", async ({
  page,
}) => {
  await fakePost("/fake/check", { check, twins: [] });
  await fakePost("/fake/gaps", everything);
  for (const [width, height] of [
    [1440, 900],
    [768, 1000],
    [390, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await open(page);
    await expect(list(page).getByRole("listitem")).toHaveText([
      "No price",
      "Needs photo",
      "Missing content",
      "Needs check",
      "Possible duplicates",
      "Hidden from Google",
      "Distributor text (opens in the old admin, in a new tab)",
      "Stock not counted",
    ]);
    await shot(page, `needs-work-${width}`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    for (const [name, target] of [
      ["No price", "prices"],
      ["Needs photo", "photos"],
      ["Missing content", "basics"],
      ["Needs check", "checks"],
      ["Possible duplicates", "checks"],
      ["Hidden from Google", "seo-advanced"],
      ["Stock not counted", "stock"],
    ] as const) {
      const link = list(page).getByRole("link", { name });
      await link.focus();
      await page.keyboard.press("Enter");
      const card = page.locator(`#${target}`);
      await expect(card).toBeInViewport();
      // Its top is not under the bars that stay in view.
      await expect
        .poll(async () =>
          card.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 2);
            return !!hit && (el.contains(hit) || hit.contains(el));
          }),
        )
        .toBe(true);
    }
  }
  const old = list(page).getByRole("link", { name: /^Distributor text/ });
  await expect(old).toHaveAttribute("href", new RegExp(`/app/products/${id}$`));
  await expect(old).toHaveAttribute("target", "_blank");
});

test("an item comes and goes with the save that causes or fixes it", async ({ page }) => {
  await fakePost("/fake/check", { check, twins: [] });
  await open(page);
  await expect(list(page).getByRole("listitem")).toHaveText(["Needs check"]);
  // The product itself does not change here: the list is read again all the same.
  await page.getByRole("button", { name: "Mark as checked" }).click();
  await expect(meta(page)).toContainText("Nothing to fix");
  await removeCategory(page);
  await expect(list(page).getByRole("listitem")).toHaveText(["No category"]);
});

test("when it cannot be read it says so, and Retry reads it again", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/products-overview",
    status: 500,
    body: {},
  });
  await open(page);
  await expect(meta(page)).toContainText("Could not check what needs work.");
  await meta(page).getByRole("button", { name: "Retry" }).click();
  await expect(meta(page)).toContainText("Nothing to fix");

  await fakePost("/fake/gaps", { no_row: true });
  await page.reload();
  await expect(meta(page)).toContainText("Could not check what needs work.");
});

test("an item whose card the role does not see is named without a link", async ({ page }) => {
  await fakePost("/fake/gaps", { no_price: true, stock_not_counted: true });
  await open(page, { role: "writer", permissions: ["catalogue.view"], hidden_menu: [] });
  await expect(list(page).getByRole("listitem")).toHaveText(["No price", "Stock not counted"]);
  await expect(list(page).getByRole("link")).toHaveCount(0);
});
