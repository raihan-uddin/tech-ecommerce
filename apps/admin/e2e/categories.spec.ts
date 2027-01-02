import { expect, test, type Page } from "@playwright/test";

// Catalogue → Categories & filters on the fake API (e2e/fake-categories.mjs). Made-up data only.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;
const CAT = (n: number) => `pcat_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const EDITOR = ["catalogue.view", "catalogue.edit"];

function token(): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { iat: Math.floor(Date.now() / 1000), actor_id: "user_1" };
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}
const post = (path: string, body: object = {}) =>
  fetch(`${fake}${path}`, { method: "POST", body: JSON.stringify(body) });
const colleague = (body: object = {}) => post("/fake/categories", body);
const state = async () => (await fetch(`${fake}/fake/categories`)).json();
const sent = async (path: string) =>
  (await fetch(`${fake}/fake/body?path=${encodeURIComponent(path)}`)).json();

async function open(page: Page, permissions = EDITOR, query = "") {
  await post("/fake/me", { role: "manager", permissions, hidden_menu: [] });
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token(),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(`/catalogue/categories${query}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Categories & filters");
}
const card = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const tree = (page: Page) => card(page, "Category tree");
const row = (page: Page, handle: string) => page.getByTestId(`category-${handle}`);
const order = (page: Page, handles: string[]) =>
  expect(tree(page).getByTestId(/^category-/)).toHaveText(handles.map((h) => new RegExp(`^${h}`)));
const SUBS = ["IP Camera", "HD Camera", "WiFi Camera"];
const REST = ["NVR / DVR", "Networking", "Router", "Access Control"];

test.beforeEach(async ({ page }) => {
  await post("/log/reset");
  await colleague();
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("the tree with counts, and the open category beside it", async ({ page }) => {
  await open(page);
  await order(page, ["CCTV Camera", ...SUBS, ...REST]);
  // Its own 11 products and those of its three sub-categories.
  await expect(row(page, "cctv-camera")).toContainText("110 products");
  await expect(row(page, "access-control")).toContainText("Hidden");
  await expect(page.getByRole("heading", { level: 2, name: "CCTV Camera" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open in the shop/ })).toHaveAttribute(
    "href",
    /^https:\/\/[a-z0-9.-]+\/cctv-camera$/,
  );
  const pages = card(page, "Filter pages that Google may index");
  await expect(pages.getByRole("row").nth(1)).toContainText("/cctv-camera/acme");
  await expect(pages.getByRole("row").nth(1)).toContainText("Open to Google");
  await expect(pages.getByRole("row").nth(3)).toContainText("Not in the shop");

  await tree(page).getByRole("button", { name: "Sub-categories of CCTV Camera" }).click();
  await order(page, ["CCTV Camera", ...REST]);
  await tree(page).getByRole("button", { name: "Sub-categories of CCTV Camera" }).click();
  if (shots) {
    for (const [name, width] of [
      ["1440", 1440],
      ["1280", 1280],
      ["tablet", 820],
      ["phone", 390],
    ] as const) {
      // prettier-ignore
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `${shots}/categories-${name}.png`, fullPage: true });
    }
  }
  for (const width of [1440, 1280, 1024, 820, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wide, `no sideways scroll at ${width}`).toBeLessThanOrEqual(0);
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await row(page, "router")
    .getByRole("button", { name: /^Router/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`category=${CAT(7)}$`));
  await expect(page.getByRole("heading", { level: 2, name: "Router" })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Router" })).toBeVisible();
});

test("reorder by keyboard: each step is saved, said, and keeps its place", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Reorder" }).click();
  const up = page.getByRole("button", { name: "Move WiFi Camera up" });
  await up.focus();
  await page.keyboard.press("Enter");
  await expect(tree(page).getByRole("status")).toHaveText("WiFi Camera is now number 2 of 3.");
  await expect(up).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tree(page).getByRole("status")).toHaveText("WiFi Camera is now number 1 of 3.");
  await order(page, ["CCTV Camera", "WiFi Camera", "IP Camera", "HD Camera", ...REST]);
  // At the top: still there for the keyboard, and does nothing.
  await expect(up).toBeFocused();
  await expect(up).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  expect(await sent(`/admin/categories/${CAT(4)}/move`)).toMatchObject({ position: 0 });
  if (shots) {
    await page.screenshot({ path: `${shots}/categories-reorder.png` });
    await page.setViewportSize({ width: 820, height: 1100 });
    await page.screenshot({ path: `${shots}/categories-reorder-tablet.png` });
  }
});

test("reorder by dragging", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Reorder" }).click();
  await row(page, "networking").dragTo(row(page, "cctv-camera"));
  await order(page, [
    "Networking",
    "Router",
    "CCTV Camera",
    ...SUBS,
    "NVR / DVR",
    "Access Control",
  ]);
  // Onto another parent's category: nothing is moved without the question.
  await row(page, "router").dragTo(row(page, "ip-camera"));
  await order(page, [
    "Networking",
    "Router",
    "CCTV Camera",
    ...SUBS,
    "NVR / DVR",
    "Access Control",
  ]);
});

test("a colleague's order is not undone", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Reorder" }).click();
  await colleague({ swap: { [CAT(2)]: 2, [CAT(4)]: 0 } });
  await page.getByRole("button", { name: "Move HD Camera up" }).click();
  await expect(page.getByText(/The tree changed meanwhile/)).toBeVisible();
  await order(page, ["CCTV Camera", "WiFi Camera", "HD Camera", "IP Camera", ...REST]);
});

test("another main category: the new address is shown first", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Reorder" }).click();
  // The main one with sub-categories has nowhere else to go.
  await expect(row(page, "cctv-camera").getByRole("button", { name: /another place/ })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Move Router to another place in the tree" }).click();
  const ask = page.getByRole("dialog", { name: "Move Router" });
  await expect(ask.getByRole("button", { name: "Move category" })).toBeDisabled();
  await ask.getByLabel("Put it under").selectOption({ label: "CCTV Camera" });
  await expect(ask).toContainText("/networking/router");
  await expect(ask).toContainText("/cctv-camera/router");
  await expect(ask).toContainText("Within a minute the old address sends visitors and Google on");
  if (shots) await page.screenshot({ path: `${shots}/categories-move.png` });
  await ask.getByRole("button", { name: "Move category" }).click();
  await order(page, [
    "CCTV Camera",
    ...SUBS,
    "Router",
    "NVR / DVR",
    "Networking",
    "Access Control",
  ]);
  await expect(tree(page).getByRole("status")).toHaveText("Router is now under CCTV Camera.");
  await expect(
    page.getByRole("button", { name: "Move Router to another place in the tree" }),
  ).toBeFocused();
});

// The move, the new tree and the closing window reach the page in no fixed order.
for (const [when, slow] of [
  ["the window closes before the new tree is drawn", "news"],
  ["the new tree is answered late", "answer"],
] as const) {
  test(`after a move the keyboard is back at the row when ${when}`, async ({ page }) => {
    if (slow === "news") {
      // What was read and saved is told to the page by a timer: a busy computer runs it late.
      await page.addInitScript(() => {
        const real = window.setTimeout;
        window.setTimeout = ((run: TimerHandler, ms = 0, ...more: unknown[]) =>
          real(run, ms || 60, ...more)) as typeof window.setTimeout;
      });
    }
    await open(page);
    await page.getByRole("button", { name: "Reorder" }).click();
    const away = page.getByRole("button", { name: "Move Router to another place in the tree" });
    await away.click();
    const ask = page.getByRole("dialog", { name: "Move Router" });
    await ask.getByLabel("Put it under").selectOption({ label: "CCTV Camera" });
    // Late: the answer to the move (so that "saving" is drawn first), or the new tree.
    await page.route(slow === "news" ? /\/move$/ : /\/product-categories\?/, async (route) => {
      await new Promise((done) => setTimeout(done, 300));
      await route.continue();
    });
    await ask.getByRole("button", { name: "Move category" }).click();
    await expect(ask).toHaveCount(0);
    await expect(tree(page).getByRole("status")).toHaveText("Router is now under CCTV Camera.");
    await expect(away).toBeFocused();

    // The arrows too.
    const up = page.getByRole("button", { name: "Move Router up" });
    await up.click();
    await expect(tree(page).getByRole("status")).toHaveText("Router is now number 3 of 4.");
    await expect(up).toBeFocused();
  });
}

test("a place where the address belongs to the shop itself is refused, with the reason", async ({
  page,
}) => {
  await colleague({ touch: { id: CAT(7), handle: "search" } });
  await open(page);
  await page.getByRole("button", { name: "Reorder" }).click();
  await page.getByRole("button", { name: "Move Router to another place in the tree" }).click();
  const ask = page.getByRole("dialog", { name: "Move Router" });
  await ask.getByLabel("Put it under").selectOption("top");
  await ask.getByRole("button", { name: "Move category" }).click();
  await expect(tree(page).getByText(/Not moved\. At that place its address/)).toBeVisible();
  await order(page, ["CCTV Camera", ...SUBS, ...REST]);
});

test("a new page address asks first; a name alone does not", async ({ page }) => {
  await open(page);
  const details = card(page, "Name and address");
  await details.getByLabel("Name", { exact: true }).fill("CCTV Cameras");
  await details.getByRole("button", { name: "Save" }).click();
  await expect(row(page, "cctv-camera")).toContainText("CCTV Cameras");
  expect(await sent(`/admin/product-categories/${CAT(1)}`)).toEqual({
    name: "CCTV Cameras",
    expected_version: expect.stringMatching(/^[0-9a-f]{32}$/),
  });

  await details.getByLabel("Page address").fill("cameras");
  await expect(details).toContainText("The page moves to /cameras. Saving asks first.");
  await details.getByRole("button", { name: "Save" }).click();
  const ask = page.getByRole("dialog", { name: "Change the address of CCTV Cameras?" });
  await expect(ask).toContainText("The addresses of its 3 sub-categories change with it");
  if (shots) await page.screenshot({ path: `${shots}/categories-address.png` });
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect((await state()).tree[0].handle).toBe("cctv-camera");
  await details.getByRole("button", { name: "Save" }).click();
  await ask.getByRole("button", { name: "Change address" }).click();
  await expect(details).toContainText("The page is at /cameras");
  expect((await state()).tree[0].handle).toBe("cameras");

  // One that another category has is said at the field.
  await details.getByLabel("Page address").fill("networking");
  await details.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(details.getByRole("alert")).toContainText("This address was not accepted");
  await details.getByLabel("Page address").fill("networks");
  await expect(details.getByRole("alert")).toHaveCount(0);
});

test("hiding a category asks first", async ({ page }) => {
  await open(page);
  const details = card(page, "Name and address");
  await details.getByRole("switch", { name: "Shown in the shop" }).click();
  await details.getByRole("button", { name: "Save" }).click();
  await page
    .getByRole("dialog", { name: "Hide CCTV Camera from the shop?" })
    .getByRole("button", { name: "Hide category" })
    .click();
  await expect(row(page, "ip-camera")).toContainText("Hidden");
  await expect(page.getByText("Hidden: the shop does not show this page.")).toBeVisible();
});

test("page content: English and Bangla, one card saves only its own changes", async ({ page }) => {
  await open(page);
  const text = card(page, "Page content");
  const bn = text.getByLabel("Intro (বাংলা)");
  await expect(bn).toHaveAttribute("lang", "bn");
  await bn.fill("বাসা ও দোকানের ক্যামেরা");
  await text.getByRole("button", { name: "Add a question" }).click();
  await expect(text.getByLabel("Question 2 (English)")).toBeFocused();
  await text.getByLabel("Question 2 (English)").fill("How many cameras?");
  await text.getByRole("button", { name: "Save" }).click();
  // A question without its answer: said at the answer, which gets the focus.
  await expect(text.getByLabel("Answer 2 (English)")).toBeFocused();
  await expect(text).toContainText("Write both, or leave both empty.");
  await text.getByLabel("Answer 2 (English)").fill("One per entrance.");
  await text.getByRole("button", { name: "Save" }).click();
  await expect(text.getByRole("status")).toHaveText("Saved");
  const body = await sent(`/admin/categories/${CAT(1)}/content`);
  expect(Object.keys(body).sort()).toEqual(["description_bn", "expected_version", "faqs"]);
  expect(body.faqs).toHaveLength(2);

  // The next card is saved with the version the first one gave.
  const seo = card(page, "Search appearance (SEO)");
  await seo.getByLabel("Title tag (English)").fill("CCTV Camera Price");
  await expect(seo).toContainText("17 / 60");
  await seo.getByRole("button", { name: "Save" }).click();
  await expect(seo.getByRole("status")).toHaveText("Saved");
  expect((await state()).tree[0].metadata.seo_title).toBe("CCTV Camera Price");
});

test("a colleague's text is not overwritten; Load again shows it", async ({ page }) => {
  await open(page);
  const text = card(page, "Page content");
  const intro = text.getByLabel("Intro (English)");
  await intro.fill("My text");
  await colleague({ touch: { id: CAT(1), description: "A colleague's text" } });
  await text.getByRole("button", { name: "Save" }).click();
  await expect(text.getByText("Someone else changed this category meanwhile")).toBeVisible();
  await expect(intro).toHaveValue("My text");
  expect((await state()).tree[0].description).toBe("A colleague's text");
  await text.getByRole("button", { name: "Load again" }).click();
  await expect(intro).toHaveValue("A colleague's text");
});

test("another save still running: try again, the text stays, no Load again", async ({ page }) => {
  await open(page);
  const text = card(page, "Page content");
  const intro = text.getByLabel("Intro (English)");
  await intro.fill("My text");
  // As the API answers when the lock is not free in time: a 409 without a code.
  const save = /\/admin\/(product-)?categories\/pcat_/;
  await page.route(save, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { message: "busy" } })
      : route.fallback(),
  );
  await text.getByRole("button", { name: "Save" }).click();
  await expect(text.getByText(/is still running\. Nothing was saved/)).toBeVisible();
  await expect(text.getByRole("button", { name: "Load again" })).toHaveCount(0);
  await expect(intro).toHaveValue("My text");
  await page.unroute(save);
  await text.getByRole("button", { name: "Save" }).click();
  await expect(text.getByText(/is still running/)).toHaveCount(0);
  await expect.poll(async () => (await state()).tree[0].description).toBe("My text");
});

test("unsaved text: another category asks first, a move keeps it", async ({ page }) => {
  await open(page);
  const intro = card(page, "Page content").getByLabel("Intro (English)");
  await intro.fill("Half a text");
  await page.getByRole("button", { name: "Reorder" }).click();
  await page.getByRole("button", { name: "Move HD Camera up" }).click();
  await expect(tree(page).getByRole("status")).toHaveText("HD Camera is now number 1 of 3.");
  await expect(intro).toHaveValue("Half a text");

  page.once("dialog", (d) => void d.dismiss());
  await row(page, "networking")
    .getByRole("button", { name: /^Networking/ })
    .click();
  await expect(intro).toHaveValue("Half a text");
  page.once("dialog", (d) => void d.accept());
  await row(page, "networking")
    .getByRole("button", { name: /^Networking/ })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Networking" })).toBeFocused();
});

test("a new category starts hidden and opens", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add category" }).click();
  const add = page.getByRole("dialog", { name: "Add category" });
  await add.getByRole("button", { name: "Add category" }).click();
  await expect(add.getByRole("alert")).toHaveText("Write a name.");
  await add.getByLabel("Name", { exact: true }).fill("Solar Camera");
  await add.getByLabel("Under").selectOption({ label: "CCTV Camera" });
  await add.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Solar Camera" })).toBeVisible();
  await expect(row(page, "solar-camera")).toContainText("Hidden");
  expect(await sent("/admin/product-categories")).toEqual({
    name: "Solar Camera",
    parent_category_id: CAT(1),
    is_active: false,
  });
});

test("filters: order by keyboard, shown, how they look, add and remove", async ({ page }) => {
  await open(page);
  const filters = card(page, "Filter attributes");
  const names = (list: string[]) =>
    expect(filters.getByRole("listitem")).toHaveText(list.map((n) => new RegExp(`^${n}`)));
  const down = filters.getByRole("button", { name: "Move the filter Megapixels down" });
  await down.focus();
  await page.keyboard.press("Enter");
  await expect(filters.getByRole("status").last()).toHaveText("Megapixels is now number 2 of 3.");
  await names(["Night colour", "Megapixels", "Audio"]);
  await expect(down).toBeFocused();

  await colleague({ swapFilters: true });
  await down.click();
  await expect(filters.getByText(/The filters changed meanwhile/)).toBeVisible();
  await names(["Audio", "Megapixels", "Night colour"]);

  await filters.getByRole("switch", { name: "Show the filter Audio" }).click();
  await expect(filters.getByRole("switch", { name: "Show the filter Audio" })).toBeChecked();
  await expect(filters.getByRole("switch", { name: "Show the filter Audio" })).toBeFocused();
  await filters.getByLabel("How the filter Audio looks").selectOption("chip");
  await filters.getByLabel("Add a filter").selectOption({ label: "IR range" });
  await names(["Audio", "Megapixels", "Night colour", "IR range"]);
  // Nothing is left to add: the keyboard goes on at the new filter.
  await expect(filters.getByRole("button", { name: "Remove the filter IR range" })).toBeFocused();
  await filters.getByRole("button", { name: "Remove the filter Megapixels" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove filter" }).click();
  await names(["Audio", "Night colour", "IR range"]);
  // Its row is gone: the keyboard goes on at the next one.
  await expect(
    filters.getByRole("button", { name: "Remove the filter Night colour" }),
  ).toBeFocused();
  expect((await state()).filters[0].category).toMatchObject({ is_facet: true, display: "chip" });
});

test("a filter page can be hidden from Google", async ({ page }) => {
  await open(page);
  const pages = card(page, "Filter pages that Google may index");
  await pages.getByRole("button", { name: "Hide from Google: Acme CCTV Camera" }).click();
  await expect(pages.getByRole("row").nth(1)).toContainText("Hidden from Google");
  expect((await state()).pages[0].published).toBe(false);
});

test("pressed twice, a filter page and a filter are switched once", async ({ page }) => {
  await open(page);
  const pages = card(page, "Filter pages that Google may index");
  const filters = card(page, "Filter attributes");
  const places = [
    {
      control: pages.getByRole("button", { name: /(Hide from|Let) Google.*: Acme CCTV Camera/ }),
      write: /\/api\/admin\/filter-pages\/\w+$/,
      read: /\/api\/admin\/filter-pages\?/,
      key: "Enter",
      now: async () => (await state()).pages[0].published,
    },
    {
      control: filters.getByRole("switch").first(),
      write: /\/api\/admin\/categories\/\w+\/attributes$/,
      read: /\/api\/admin\/attributes\?/,
      key: "Space",
      now: async () => (await state()).filters[0].category.is_facet,
    },
  ];
  for (const { control, write, read, key, now } of places) {
    let writes = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && write.test(r.url())) writes += 1;
    });
    // Each second press comes after the first is saved and the new list is read and drawn.
    const settled = () => page.waitForResponse((r) => read.test(r.url()));
    const idle = () => expect(control).not.toHaveAttribute("aria-disabled", "true");
    const start = await now();
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    let list = settled();
    await page.mouse.move(x, y);
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await list;
    await idle();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.waitForTimeout(500);
    expect(await now()).toBe(!start);
    expect(writes).toBe(1);

    await control.focus();
    list = settled();
    await page.keyboard.press(key);
    await list;
    await idle();
    await page.keyboard.press(key);
    await page.waitForTimeout(500);
    expect(await now()).toBe(start);
    expect(writes).toBe(2);

    // A press of its own works again.
    await page.keyboard.press(key);
    await expect.poll(now).toBe(!start);
    await idle();
  }
});

test("roles: the writer has the texts, a viewer only looks, and others are told", async ({
  page,
}) => {
  await open(page, ["catalogue.view", "catalogue.edit_content", "content.publish"]);
  await expect(page.getByRole("button", { name: "Reorder" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(0);
  await expect(card(page, "Name and address").getByLabel("Page address")).toBeDisabled();
  await expect(card(page, "Page content").getByLabel("Intro (English)")).toBeEnabled();
  await expect(card(page, "Filter attributes").getByRole("switch")).toHaveCount(0);

  await open(page, ["catalogue.view"]);
  await expect(page.getByText("Your role cannot change them.")).toBeVisible();
  await expect(card(page, "Page content").getByLabel("Intro (English)")).toBeDisabled();
  await expect(page.getByRole("button", { name: /Hide from Google/ })).toHaveCount(0);

  await post("/fake/me", { role: "support", permissions: ["orders.view"], hidden_menu: [] });
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Category tree" })).toHaveCount(0);
});
