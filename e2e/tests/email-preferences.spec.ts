import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import en from "../../apps/storefront/messages/en.json" with { type: "json" };
import bn from "../../apps/storefront/messages/bn.json" with { type: "json" };
import { axeViolations } from "./helpers.ts";

// The "stop these emails" page (issues 1738, 1718) on the mock Store API (e2e/mock/email-opt-out.ts).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PATH = "/email-preferences";
let seq = 0;
/** `o`: from a review request; `s`: from a stock alert. The name decides the mock's answer. */
const newToken = (kind: "o" | "s", name = "ok") =>
  `${kind}.${name}${Date.now()}${++seq}.${"Ab3_-".repeat(9).slice(0, 43)}`;
const askedFor = async (request: APIRequestContext, token: string) =>
  (await (await request.get(`${MOCK}/__mock/email-opt-out?token=${token}`)).json()) as {
    action: string | null;
    times: number;
  };
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

for (const locale of ["en", "bn"] as const) {
  const s = (locale === "bn" ? bn : en).emailStop;
  const at = (path: string) => `${locale === "bn" ? "/bn" : ""}${path}`;

  test(`${locale}: opening changes nothing; the button stops, and undo takes it back`, async ({
    page,
    request,
  }) => {
    const token = newToken("s");
    const seen: { url: string; referer: string; body: string }[] = [];
    page.on("request", (r) =>
      seen.push({
        url: r.url(),
        referer: r.headers().referer ?? "",
        body: r.postData() ?? "",
      }),
    );
    await page.goto(at(`${PATH}#token=${token}`));
    await expect(page).toHaveURL((u) => u.pathname === at(PATH) && !u.hash);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(s.title);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    const main = page.locator("main");
    await expect(main).toContainText(s.orders);
    const stop = page.getByRole("button", { name: s.stopButton });
    await expect(stop).toBeEnabled();
    expect((await askedFor(request, token)).times).toBe(0);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    await stop.focus();
    await page.keyboard.press("Enter");
    const answer = main.getByRole("status");
    await expect(answer).toContainText(s.stopped.alerts);
    expect(await answer.evaluate((el) => el.parentElement === document.activeElement)).toBe(true);
    expect(await askedFor(request, token)).toEqual({ action: "stop", times: 1 });
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    await expect(main).toContainText(s.undoNote);
    await page.getByRole("button", { name: s.undoButton }).click();
    await expect(answer).toContainText(s.undone.alerts);
    expect(await answer.evaluate((el) => el.parentElement === document.activeElement)).toBe(true);
    expect(await askedFor(request, token)).toEqual({ action: "undo", times: 2 });
    // The link cannot be used to start anything: no button is left.
    await expect(main.locator("form")).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    // The token was in the buttons' own request bodies only.
    expect(seen.filter((r) => r.url.includes(token) || r.referer.includes(token))).toEqual([]);
    expect(seen.filter((r) => r.body.includes(token))).toHaveLength(2);
  });

  test(`${locale}: a review request's link; a dead link names the other ways; a cut-off link`, async ({
    page,
  }) => {
    await page.goto(at(`${PATH}#token=${newToken("o")}`));
    await page.getByRole("button", { name: s.stopButton }).click();
    await expect(page.locator("main").getByRole("status")).toContainText(s.stopped.reviews);

    // Another link pasted into the same tab starts again.
    await page.goto(at(`${PATH}#token=${newToken("s", "dead")}`));
    await page.getByRole("button", { name: s.stopButton }).click();
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toContainText(s.dead);
    await expect(page.getByRole("link", { name: s.toAccount })).toHaveAttribute(
      "href",
      at("/account/profile"),
    );
    await expect(
      page.locator("main").getByRole("link", { name: s.toContact, exact: true }),
    ).toHaveAttribute("href", at("/contact"));
    await expect(page.getByRole("button", { name: s.stopButton })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await noOverflow(page);

    for (const hash of ["", "#token=s.cut"]) {
      await page.goto("about:blank");
      await page.goto(at(`${PATH}${hash}`));
      await expect(alert).toContainText(s.incomplete);
    }
  });

  test(`${locale}: undo after the 15 minutes points to the account`, async ({ page }) => {
    await page.goto(at(`${PATH}#token=${newToken("s", "late")}`));
    await page.getByRole("button", { name: s.stopButton }).click();
    await page.getByRole("button", { name: s.undoButton }).click();
    await expect(page.locator("main").getByRole("status")).toContainText(s.late);
    await expect(page.getByRole("link", { name: s.toAccount })).toBeVisible();
  });

  test(`${locale}: a limit and a failure keep the button`, async ({ page }) => {
    const alert = page.locator("main").getByRole("alert");
    const said = page.locator("main").locator('[role="alert"], [role="status"]');
    await page.goto(at(`${PATH}#token=${newToken("s", "rate")}`));
    const stop = page.getByRole("button", { name: s.stopButton });
    await stop.click();
    await expect(said).toContainText(s.rate.replace("{minutes}", "2"));
    await page.goto(at(`${PATH}#token=${newToken("s", "fail")}`));
    await stop.click();
    await expect(alert).toContainText(s.error);
    await expect(stop).toBeEnabled();
  });
}

test("a mail app's one-click unsubscribe: no cookie, no Origin, no redirect; a GET opens the page", async ({
  page,
  request,
}) => {
  const token = newToken("s");
  const url = `/api/email-opt-out?token=${token}`;
  const opened = await request.get(url, { maxRedirects: 0 });
  expect(opened.status()).toBe(303);
  expect(opened.headers()).toMatchObject({
    location: `/email-preferences#token=${token}`,
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  });
  await page.goto(url);
  await expect(page).toHaveURL((u) => u.pathname === PATH && !u.hash && !u.search);
  await expect(page.getByRole("button", { name: en.emailStop.stopButton })).toBeEnabled();
  expect((await askedFor(request, token)).times).toBe(0);
  const res = await request.post(url, {
    form: { "List-Unsubscribe": "One-Click" },
    maxRedirects: 0,
  });
  expect([res.status(), await res.text()]).toEqual([200, ""]);
  expect(await askedFor(request, token)).toEqual({ action: "stop", times: 1 });
});
