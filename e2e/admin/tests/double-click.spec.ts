import { expect, test, type Page } from "@playwright/test";
import { doubleClick, doubleClickAt, openScreen, staffState } from "../staff.ts";

// Issue 2499: a one-click action takes its row out of the list, and the next row moves under the
// pointer. The second click of a double-click must not act on it. The server's answers are played
// in the browser; the returns card has its case in changes/order-returns.spec.ts.

test.use({ storageState: staffState("owner") });

const at = "2026-12-20T06:00:00.000Z";

/** A list; a write for one takes it out of the list. Returns the writes. */
async function play(
  page: Page,
  o: { list: RegExp; key: string; rows: { id: string }[]; write: RegExp; more?: object },
) {
  const sent: string[] = [];
  let rows = o.rows;
  await page.route(o.write, async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fallback();
    const body = (req.postDataJSON() ?? {}) as { path?: string; from_path?: string };
    const id = body.path ?? body.from_path ?? new URL(req.url()).pathname.split("/").pop()!;
    sent.push(`${req.method()} ${id}`);
    rows = rows.filter((r) => r.id !== id);
    await route.fulfill({ json: {} });
  });
  await page.route(o.list, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { [o.key]: rows, count: rows.length, ...o.more } })
      : route.fallback(),
  );
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  return sent;
}

test("reviews: one is approved, and the next one by a new click", async ({ page }) => {
  const sent = await play(page, {
    list: /\/admin\/reviews\?/,
    key: "reviews",
    write: /\/admin\/reviews\/e2e_/,
    rows: [1, 2, 3].map((n) => ({
      id: `e2e_${n}`,
      product_id: "prod_e2e",
      product_title: "Made-up camera",
      author_name: "A customer",
      rating: 5,
      title: null,
      text: `Good ${n}`,
      status: "pending",
      reply: null,
      created_at: at,
      updated_at: at,
    })),
  });
  await openScreen(page, "/reviews");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toHaveCount(3);
  // The buttons wait half a second after the rows changed (issue 427).
  await expect(approve.first()).toBeEnabled();
  await doubleClick(page, approve.first(), () => expect(approve).toHaveCount(2));
  await expect(approve).toHaveCount(2);
  expect(sent).toEqual(["POST e2e_1"]);
  await page.waitForTimeout(600); // a click of its own, not the third of a triple
  await approve.first().press("Enter");
  await expect(approve).toHaveCount(1);
  await page.getByRole("button", { name: "Reject", exact: true }).first().click();
  await expect(approve).toHaveCount(0);
  expect(sent).toEqual(["POST e2e_1", "POST e2e_2", "POST e2e_3"]);
});

test("redirects: one missing page is hidden, one is marked as gone", async ({ page }) => {
  const sent = await play(page, {
    list: /\/admin\/redirects\/not-found\?/,
    key: "entries",
    more: { days: 90 },
    write: /\/admin\/redirects(\/not-found)?$/,
    // A long list: the page does not scroll up when a row goes.
    rows: Array.from({ length: 20 }, (_, i) => i + 1).map((n) => ({
      id: `/old-${n}`,
      path: `/old-${n}`,
      hits: 30 - n,
      last_seen: at,
      referrer: null,
      suggestion: null,
    })),
  });
  await openScreen(page, "/redirects");
  const hide = page.getByRole("button", { name: "Hide", exact: true });
  await expect(hide).toHaveCount(20);
  await doubleClick(page, hide.first(), () => expect(hide).toHaveCount(19));
  await expect(hide).toHaveCount(19);
  expect(sent).toEqual(["POST /old-1"]);
  await page.waitForTimeout(600);
  const gone = page.getByRole("button", { name: "Gone (410)" });
  await doubleClick(page, gone.first(), () => expect(gone).toHaveCount(18));
  await expect(hide).toHaveCount(18);
  expect(sent).toEqual(["POST /old-1", "POST /old-2"]);
});

test("notify me: one alert is re-armed", async ({ page }) => {
  const sent = await play(page, {
    list: /\/admin\/demand\/alerts\?/,
    key: "alerts",
    write: /\/admin\/demand\/alerts\/e2e_/,
    rows: [1, 2, 3].map((n) => ({
      id: `e2e_${n}`,
      product_id: "prod_e2e",
      product_title: `Made-up camera ${n}`,
      variant_title: null,
      phone: null,
      email: "someone@example.com",
      status: "failed",
      notified_at: null,
      created_at: at,
    })),
  });
  await openScreen(page, "/demand");
  await page.getByRole("tab", { name: "Notify me" }).click();
  const rearm = page.getByRole("button", { name: "Re-arm" });
  await expect(rearm).toHaveCount(3);
  await doubleClick(page, rearm.first(), () => expect(rearm).toHaveCount(2));
  await expect(rearm).toHaveCount(2);
  expect(sent).toEqual(["POST e2e_1"]);
});

test("staff: Cancel invite asks first, in Bangla too, and cancels only that one", async ({
  page,
}) => {
  const sent = await play(page, {
    list: /\/admin\/invites\?/,
    key: "invites",
    write: /\/admin\/invites\/e2e_/,
    rows: [1, 2, 3].map((n) => ({
      id: `e2e_${n}`,
      email: `new${n}@example.com`,
      accepted: false,
      expires_at: "2099-01-01T00:00:00.000Z",
      created_at: at,
    })),
  });
  await openScreen(page, "/settings/staff-roles");
  const cancel = page.getByRole("button", { name: "Cancel invite", exact: true });
  await expect(cancel).toHaveCount(3);
  await doubleClick(page, cancel.first());
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("new1@example.com");
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(ask).toHaveCount(0);
  expect(sent).toEqual([]);

  await cancel.first().click();
  await doubleClick(page, ask.getByRole("button", { name: "Cancel invite" }));
  await expect(cancel).toHaveCount(2);
  expect(sent).toEqual(["DELETE e2e_1"]);

  await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
  await page.getByRole("button", { name: "আমন্ত্রণ বাতিল করুন" }).first().click();
  await expect(ask).toContainText("এই আমন্ত্রণ বাতিল করবেন?");
  await ask.getByRole("button", { name: "রেখে দিন" }).click();
  await page.getByRole("button", { name: "EN", exact: true }).first().click();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a double tap on a row does not answer the question that opens under it", async ({
    page,
  }) => {
    const sent = await play(page, {
      list: /\/admin\/invites\?/,
      key: "invites",
      write: /\/admin\/invites\/e2e_/,
      rows: Array.from({ length: 20 }, (_, i) => i + 1).map((n) => ({
        id: `e2e_${n}`,
        email: `new${n}@example.com`,
        accepted: false,
        expires_at: "2099-01-01T00:00:00.000Z",
        created_at: at,
      })),
    });
    await openScreen(page, "/settings/staff-roles");
    const cancel = page.getByRole("button", { name: "Cancel invite", exact: true });
    await expect(cancel).toHaveCount(20);
    const ask = page.getByRole("alertdialog");
    const answer = ask.getByRole("button", { name: "Cancel invite" });
    const keep = ask.getByRole("button", { name: "Keep it" });
    await cancel.first().click();
    await expect(answer).toBeVisible();
    await page.waitForTimeout(400); // the box has stopped moving
    const over = (await answer.boundingBox())!;
    await keep.click();
    await expect(ask).toHaveCount(0);

    // A row's button is brought to where the answer comes.
    const row = cancel.nth(8);
    await row.evaluate(
      (el, y) => {
        el.scrollIntoView({ block: "center", inline: "end" });
        let box = el.parentElement!;
        while (
          !/auto|scroll/.test(getComputedStyle(box).overflowY) ||
          box.scrollHeight <= box.clientHeight
        )
          box = box.parentElement!;
        const at = el.getBoundingClientRect();
        box.scrollTop += at.y + at.height / 2 - y;
      },
      over.y + over.height / 2,
    );
    const under = (await row.boundingBox())!;
    const left = Math.max(over.x, under.x);
    const right = Math.min(over.x + over.width, under.x + under.width);
    expect(right - left).toBeGreaterThan(10);
    const spot = { x: (left + right) / 2, y: over.y + over.height / 2 };

    for (const counted of [true, false]) {
      await page.waitForTimeout(600);
      await doubleClickAt(page, spot, () => expect(answer).toBeVisible(), counted);
      await expect(ask).toContainText("new9@example.com");
      expect(sent).toEqual([]);
      if (counted) await keep.click();
      await expect(ask).toHaveCount(counted ? 0 : 1);
    }
    // One tap at the same spot answers.
    await page.mouse.click(spot.x, spot.y);
    await expect(cancel).toHaveCount(19);
    expect(sent).toEqual(["DELETE e2e_9"]);
  });
});
