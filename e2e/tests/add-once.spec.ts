import { expect, test, type Page } from "@playwright/test";
import { holdScripts, sendAddsTwice } from "./helpers.ts";

// Two quick taps on Add to Cart before the page is ready send the form twice (issue 1832): it adds
// once. Scripts are held back, so the browser sends the form itself, and the test sends that same
// form to the server twice.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PLACES = [
  ["listing card", "/cctv-camera/ip-camera", /^Add to Cart: /],
  ["product page", "/hikvision-ipc2102-4mp", "Add to Cart"],
] as const;

/** Taps Add to Cart on a page whose scripts are held back; `twice`: the server gets it two times. */
async function earlyAdd(page: Page, path: string, name: string | RegExp, twice: boolean) {
  const release = await holdScripts(page);
  const carts: (string | undefined)[] = [];
  await page.route(`**${path}`, async (route) => {
    // Not the action that the product page sends by itself when it starts.
    const own = Boolean(route.request().headers()["next-action"]);
    if (route.request().method() !== "POST" || own) return route.fallback();
    const answers = await Promise.all((twice ? [1, 2] : [1]).map(() => route.fetch()));
    for (const a of answers) {
      carts.push(/tn_cart=([^;]+)/.exec(a.headers()["set-cookie"] ?? "")?.[1]);
    }
    await route.fulfill({ response: answers[0]! });
  });
  await page.goto(path, { waitUntil: "commit" });
  await page
    .getByRole("button", { name, exact: typeof name === "string" })
    .filter({ visible: true })
    .first()
    .click();
  await expect.poll(() => carts.length).toBe(twice ? 2 : 1);
  release();
  await expect(page.getByTestId("cart-count").first()).toBeAttached();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  return carts;
}
const count = (page: Page) => page.getByTestId("cart-count").first();

for (const [place, path, name] of PLACES) {
  test(`${place}: the same form sent twice adds once, without and with a cart`, async ({
    page,
  }) => {
    const [first, second] = await earlyAdd(page, path, name, true);
    // No cart yet: both answers bring the same new one.
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    await expect(count(page)).toHaveAttribute("data-count", "1");
    // A tap on a page opened again is a wanted second one, which is also sent twice here.
    await earlyAdd(page, path, name, true);
    await expect(count(page)).toHaveAttribute("data-count", "2");
  });
}

// The browser still waits for the first answer when the page becomes ready, so React takes the
// second tap. The first answer is held back until the second tap has been answered by the server.
// Playwright does not click while a page load is pending, so the page taps itself.
for (const [place, path, name] of PLACES) {
  test(`${place}: a second tap when the page has just become ready adds once`, async ({ page }) => {
    const release = await holdScripts(page);
    const sends: string[] = [];
    let second!: () => void;
    const answered = new Promise<void>((resolve) => (second = resolve));
    await page.route(`**${path}`, async (route) => {
      const headers = route.request().headers();
      // Forms only: the product page also sends an action of its own when it starts.
      if (!headers["content-type"]?.startsWith("multipart/form-data")) return route.fallback();
      const by = headers["next-action"] ? "React" : "browser";
      const response = await route.fetch();
      sends.push(by);
      if (by === "browser") await answered;
      else second();
      // The page may be gone by now.
      await route.fulfill({ response }).catch(() => {});
    });
    await page.goto(path, { waitUntil: "commit" });
    const button = page
      .getByRole("button", { name, exact: typeof name === "string" })
      .filter({ visible: true })
      .first();
    await button.evaluate((el: HTMLButtonElement) => {
      const timer = setInterval(() => {
        if (!Object.keys(el).some((key) => key.startsWith("__reactProps"))) return;
        clearInterval(timer);
        el.click();
      }, 20);
    });
    await button.click({ noWaitAfter: true });
    await expect.poll(() => sends).toEqual(["browser"]);
    release();
    await expect.poll(() => sends).toEqual(["browser", "React"]);
    // In another tab: this one is loading the first answer.
    const cart = await page.context().newPage();
    await cart.goto("/cart");
    await expect(cart.getByText(/^Subtotal \(/).first()).toHaveText("Subtotal (1 item)");
  });
}

test("two presses on purpose after a stopped loading add two", async ({ page }) => {
  const [, path, name] = PLACES[1];
  const release = await holdScripts(page);
  let sent = 0;
  await page.route(`**${path}`, async (route) => {
    const headers = route.request().headers();
    const form = headers["content-type"]?.startsWith("multipart/form-data");
    if (!form || headers["next-action"]) return route.fallback();
    await route.fetch(); // The shop adds; the page never gets this answer.
    sent++;
  });
  await page.goto(path, { waitUntil: "commit" });
  const button = page
    .getByRole("button", { name: name as string, exact: true })
    .filter({ visible: true })
    .first();
  // The customer stops the loading as soon as the page reacts.
  await button.evaluate((el) => {
    const timer = setInterval(() => {
      if (!Object.keys(el).some((key) => key.startsWith("__reactProps"))) return;
      clearInterval(timer);
      window.stop();
    }, 20);
  });
  await button.click({ noWaitAfter: true });
  await expect.poll(() => sent).toBe(1);
  release();
  // The first press is the tap again: the item is in, and now the page says so.
  await button.click();
  await expect(count(page)).toHaveAttribute("data-count", "1");
  await page
    .getByRole("dialog", { name: /^Your cart/ })
    .getByRole("button", { name: "Close" })
    .click();
  await button.click();
  await expect(count(page)).toHaveAttribute("data-count", "2");
});

// Issue 2083: the page is ready, and the network sends one press twice.
for (const [place, path, name] of PLACES) {
  test(`${place}: a press that the network repeats adds once, the next press adds again`, async ({
    page,
  }) => {
    const presses = await sendAddsTwice(page);
    await page.goto(path, { waitUntil: "networkidle" });
    const button = page
      .getByRole("button", { name, exact: typeof name === "string" })
      .filter({ visible: true })
      .first();
    const drawer = page.getByRole("dialog", { name: /^Your cart/ });
    for (const units of [1, 2]) {
      await button.click();
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "Close" }).click();
      await expect(count(page)).toHaveAttribute("data-count", String(units));
    }
    expect(presses()).toBe(2);
  });
}

test("Frequently Bought Together: a press that the network repeats adds each product once", async ({
  page,
}) => {
  const presses = await sendAddsTwice(page);
  await page.goto("/imou-ipc2114-4mp", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Add All 3 to Cart" }).click();
  await expect(page.getByRole("dialog", { name: /^Your cart/ })).toBeVisible();
  expect(presses()).toBe(1);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(3);
  await expect(page.getByText("Subtotal (3 items)").first()).toBeVisible();
});

test("the same product added in two tabs at the same moment counts twice", async ({ page }) => {
  const [, path, name] = PLACES[1];
  await earlyAdd(page, path, name, false);
  const other = await page.context().newPage();
  const tabs = [page, other];
  const button = (tab: Page) =>
    tab
      .getByRole("button", { name: name as string, exact: true })
      .filter({ visible: true })
      .first();
  // Both presses are on their way before the server gets either.
  let waiting = 0;
  let go!: () => void;
  const both = new Promise<void>((resolve) => (go = resolve));
  for (const tab of tabs) {
    await tab.goto(path);
    // React answers the press. Not "networkidle": the second tab's prefetch of a link that the
    // first one has fetched too can stay pending.
    await expect
      .poll(() =>
        button(tab).evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps"))),
      )
      .toBe(true);
    await tab.route(`**${path}`, async (route) => {
      // Presses only: the product page also sends an action of its own when it starts.
      const press = route.request().headers()["content-type"]?.startsWith("multipart/form-data");
      if (!press) return route.fallback();
      if (++waiting === 2) go();
      await both;
      await route.fallback();
    });
  }
  await Promise.all(tabs.map((tab) => button(tab).click()));
  for (const tab of tabs) {
    await expect(tab.getByRole("dialog", { name: /^Your cart/ })).toBeVisible();
  }
  expect(waiting).toBe(2);
  await page.goto("/cart");
  await expect(page.getByText("Subtotal (3 items)").first()).toBeVisible();
});

test("two visitors of the same cached page get a cart each, with one item", async ({
  page,
  browser,
}) => {
  const [, path, name] = PLACES[1];
  const other = await (await browser.newContext()).newPage();
  const [mine] = await earlyAdd(page, path, name, false);
  const [theirs] = await earlyAdd(other, path, name, false);
  expect(theirs).not.toBe(mine);
  for (const p of [page, other]) await expect(count(p)).toHaveAttribute("data-count", "1");
  await other.context().close();
});

test("a tap, back, and a tap again adds two", async ({ page }) => {
  const [, path, name] = PLACES[1];
  await earlyAdd(page, path, name, false);
  await page.goto("/cart");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await earlyAdd(page, path, name, false);
  await expect(count(page)).toHaveAttribute("data-count", "2");
});

test("the id is not in the HTML that every visitor shares", async ({ request }) => {
  for (const [, path] of PLACES) {
    expect(await (await request.get(path)).text()).not.toMatch(/name="once"/);
  }
});

test.describe("JavaScript off", () => {
  test.use({ javaScriptEnabled: false });
  for (const [place, path, name] of PLACES) {
    test(`${place}: every tap that was answered counts`, async ({ page }) => {
      for (const units of [1, 2]) {
        await page.goto(path);
        const answered = page.waitForResponse((r) => r.request().method() === "POST");
        await page
          .getByRole("button", { name, exact: typeof name === "string" })
          .filter({ visible: true })
          .first()
          .click();
        await (await answered).finished();
        await page.goto("/cart");
        await expect(
          page.getByText(units === 1 ? "Subtotal (1 item)" : "Subtotal (2 items)"),
        ).toBeVisible();
      }
    });
  }
});
