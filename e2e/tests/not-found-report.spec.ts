import { expect, test } from "@playwright/test";

// The 404 page tells the shop which address was missing (issue 517): path and referrer origin
// only, once per page view, through the storefront to the backend's 404 log. The mock Store API
// (E2E_MOCK=1) keeps what it receives.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const mockOrigin = () => new URL(process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100").origin;

type Report = { path: string; referrer?: string };

test("a missing page reports its path, with no query string, once", async ({
  page,
  request,
}, testInfo) => {
  // One path per project, so the desktop and phone runs do not count each other's reports.
  const path = `/no-such-page-for-the-log-${testInfo.project.name}`;
  const res = await page.goto(`${path}?utm_source=mail&email=a@b.test`);
  expect(res?.status()).toBe(404);

  const reports = async () =>
    (
      (await (await request.get(`${mockOrigin()}/__mock/not-found-reports`)).json()) as {
        reports: Report[];
      }
    ).reports.filter((r) => r.path === path);
  await expect.poll(async () => (await reports()).length).toBe(1);
  // Path only: the query string never leaves the page, and no referrer on a direct visit.
  expect(await reports()).toEqual([{ path }]);
});

test("a page that exists reports nothing, and the route never errors", async ({
  page,
  request,
}) => {
  let posted = false;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/not-found")) posted = true;
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(posted).toBe(false);
  for (const data of [{}, { path: 5 }, { path: "/x" }, "junk"]) {
    const res = await request.post("/api/not-found", { data });
    expect(res.status()).toBe(204);
  }
});
