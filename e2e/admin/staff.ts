import { expect, type Locator, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Shared by the setup and the specs: who the seed (seed-staff.cts) created, and where. */
const here = path.dirname(fileURLToPath(import.meta.url));
const matrix = JSON.parse(
  readFileSync(path.join(here, "../../packages/permissions/default-matrix.json"), "utf8"),
) as { roles: Record<string, unknown> };

/** Every default role; the seed gives each one a user. */
export const ROLES = Object.keys(matrix.roles);
export const staffEmail = (role: string) => `${role}@staff.e2e.invalid`;
export const staffState = (role: string) => path.join(here, ".auth", `${role}.json`);

export function staffPassword(): string {
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!password) throw new Error("E2E_ADMIN_PASSWORD is not set (the one given to the seed)");
  return password;
}

/** Our admin extension screens: every routes/<path>/page.tsx is /app/<path>. */
export function extensionScreens(): string[] {
  const routes = path.join(here, "../../apps/backend/src/admin/routes");
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name === "page.tsx") found.push("/" + path.relative(routes, dir));
    }
  };
  walk(routes);
  return found.sort();
}

/** The notice a screen shows to a role that cannot open it (components/notices.tsx NoAccess). */
export const NO_ACCESS = "Your role cannot open this page. Ask the Owner if you need it.";

/** Admin API requests in flight, per page (the screens load their data after they draw). */
const inFlight = new WeakMap<Page, Set<object>>();
function track(page: Page): Set<object> {
  let open = inFlight.get(page);
  if (open) return open;
  const requests = new Set<object>();
  open = requests;
  inFlight.set(page, requests);
  const isApi = (url: string) => new URL(url).pathname.startsWith("/admin/");
  page.on("request", (r) => void (isApi(r.url()) && requests.add(r)));
  const done = (r: object) => void requests.delete(r);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return open;
}

/**
 * Waits until what is on the screen has loaded, for example after a click on a tab: no skeleton is
 * left and no /admin/ request is open, also not after the last answer has been drawn. Call `openScreen` first: it starts to follow the requests.
 */
export async function loaded(page: Page, where: string) {
  const open = track(page);
  for (let check = 0; check < 2; check++) {
    // Two frames: what the click, or the last answer, has drawn has asked for its data by then.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await expect(page.locator("main [aria-busy=true], main .animate-pulse"), where).toHaveCount(0);
    await expect.poll(() => open.size, { message: `${where}: requests still open` }).toBe(0);
  }
}

/**
 * Opens an extension screen inside the app, as a menu click does (one page load per run), and
 * waits until it has replaced the previous screen and finished loading: the old heading is gone,
 * the new heading or the no-access notice shows, and it is `loaded`.
 */
export async function openScreen(page: Page, screen: string) {
  track(page);
  await page.evaluate(() => {
    for (const h of document.querySelectorAll("main h1")) h.setAttribute("data-left", "");
  });
  await page.evaluate((path) => {
    history.pushState({}, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `/app${screen}`);
  await expect(page.locator("main h1[data-left]"), screen).toHaveCount(0);
  await expect(page.locator("main h1").or(page.getByText(NO_ACCESS)).first(), screen).toBeVisible();
  await loaded(page, screen);
}

/**
 * Presses "Create Fulfillment" in Medusa's packing form once both its fields show the name of what
 * is chosen. The button is enabled as soon as the form has the delivery method's id, but until the
 * list of methods has come as well, pressing it only says "Shipping option is required".
 */
export async function createFulfillment(page: Page) {
  const form = page.getByRole("dialog");
  for (const field of ["Location", "Shipping method"]) {
    // The name is drawn over the input, in the same box; there is none until its list has come.
    const box = form.getByRole("combobox", { name: field, exact: true }).locator("..");
    await expect(box.locator("p"), `${field} in the packing form`).toHaveText(/\S/);
  }
  await form.getByRole("button", { name: "Create Fulfillment", exact: true }).click();
}

/**
 * A mouse double-click at one spot, 120 ms apart, as a browser reports it: the second click says
 * that it is the second, whatever is under the pointer by then (issue 2499). `moved` waits until
 * the first one has had its effect, so that a slow answer does not hide a missing guard: the
 * button is disabled until then.
 */
export async function doubleClick(page: Page, button: Locator, moved?: () => Promise<unknown>) {
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  await doubleClickAt(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, moved);
}

/** The same at a place. `counted: false`: both clicks say they are the first, as some browsers do for a finger. */
export async function doubleClickAt(
  page: Page,
  at: { x: number; y: number },
  moved?: () => Promise<unknown>,
  counted = true,
) {
  await page.mouse.move(at.x, at.y);
  for (const clickCount of [1, 2]) {
    const options = { clickCount: counted ? clickCount : 1 };
    await page.mouse.down(options);
    await page.mouse.up(options);
    if (clickCount === 1) {
      await page.waitForTimeout(120);
      await moved?.();
    }
  }
  // Time for a second request, had there been one.
  await page.waitForTimeout(400);
}
