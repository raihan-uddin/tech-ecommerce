import { expect, test, type Page } from "@playwright/test";

// Issues 437, 440: Returns & warranty (A14 145:2215), first slice, on the fake API
// (e2e/fake-medusa.mjs, "Returns board").
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;
const client = process.env.CLIENT ?? "client";

// Return #412 on order 1095: the customer asked. #411 (1094): accepted. #409 (1086): received.
// #408 (1085): finished. #407 (1077): an exchange's old product. #406 (1076): a staff draft.
const ASKED = "return_01JG3Z8Q4W5E6R7T8Y9W0VR012";
const ACCEPTED = "return_01JG3Z8Q4W5E6R7T8Y9W0VR011";
const RECEIVED = "return_01JG3Z8Q4W5E6R7T8Y9W0VR009";
const EXCHANGE = "return_01JG3Z8Q4W5E6R7T8Y9W0VR007";
// The order lines of orders 1094 and 1077 (index 6 and 23), as the fake gives them.
const LINE_1094 = "ordli_01JG3Z8Q4W5E6R7T8Y9W0V0600";
const LINE_1077 = "ordli_01JG3Z8Q4W5E6R7T8Y9W0V2300";
const ORDER_1095 = "order_01JG3Z8Q4W5E6R7T8Y9W0V1005";
const ORDER_1094 = "order_01JG3Z8Q4W5E6R7T8Y9W0V1006";

const MANAGER = ["orders.view", "orders.edit", "refunds.create", "customers.view", "audit.view"];
// Warehouse / Stock: sees orders, refunds nothing.
const WAREHOUSE = ["orders.view", "orders.fulfil"];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role: "test", permissions, hidden_menu: [] }),
  });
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
}

const apiLog = async (): Promise<string[]> =>
  (await (await fetch(`${fake}/log`)).json()) as string[];
const sentBody = async (path: string) =>
  (await fetch(`${fake}/fake/body?path=${encodeURIComponent(path)}`)).json();
const listReads = async () => (await apiLog()).filter((l) => l === "GET /admin/returns").length;
const writes = async () =>
  (await apiLog()).filter((l) => /^(POST|DELETE) \/admin\/returns/.test(l));

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${client}-${name}.png`, fullPage: true });
}

/** "#412" (built, so the lint does not read it as a colour). */
const no = (n: number) => `${"#"}${n}`;
const column = (page: Page, name: RegExp) => page.getByRole("region", { name });
const drawer = (page: Page) => page.getByRole("dialog");

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("1440: the open returns by stage, with their product, customer and kind", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto("/orders");
  await page.getByRole("link", { name: "Returns & warranty" }).click();
  await expect(page).toHaveURL(/\/orders\/returns$/);
  await expect(page.getByRole("heading", { level: 1, name: "Returns & warranty" })).toBeVisible();
  await expect(page.getByText("4 open · newest first")).toBeVisible();

  const requested = column(page, /^Requested \(1\)$/);
  await expect(requested.getByRole("link")).toHaveCount(1);
  await expect(requested.getByRole("link", { name: `Open return ${no(412)}` })).toContainText(
    "8-Port PoE Switch · return",
  );
  await expect(requested.getByRole("link", { name: `Open return ${no(412)}` })).toContainText(
    "Sadia Islam · 2h",
  );
  const onWay = column(page, /^On its way back \(2\)$/);
  await expect(onWay.getByRole("link", { name: `Open return ${no(411)}` })).toContainText(
    "Accepted",
  );
  await expect(onWay.getByRole("link", { name: `Open return ${no(407)}` })).toContainText(
    "Coaxial Cable 90 m · exchange",
  );
  await expect(column(page, /^Received \(1\)$/).getByRole("link")).toHaveText(
    new RegExp(`Return ${no(409)}`),
  );
  await expect(column(page, /^Finished \(1\)$/).getByRole("link")).toHaveText(
    new RegExp(`Return ${no(408)}`),
  );
  // The return staff are still putting together is not on the board.
  await expect(page.getByRole("link", { name: `Open return ${no(406)}` })).toHaveCount(0);
  await shot(page, "returns-board-1440");

  // The claim detail: order, customer, products with the reason and note, status.
  await requested.getByRole("link", { name: `Open return ${no(412)}` }).click();
  await expect(page).toHaveURL(new RegExp(`\\?return=${ASKED}$`));
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: `Return ${no(412)}` })).toBeVisible();
  await expect(d.getByText("Waiting for a decision")).toBeVisible();
  await expect(d.getByText("Sadia Islam")).toBeVisible();
  await expect(d.getByText("1 × 8-Port PoE Switch")).toBeVisible();
  await expect(d.getByText("Reason: Faulty on arrival")).toBeVisible();
  await expect(d.getByText("Customer's note: It does not power on.")).toBeVisible();
  await expect(d.getByRole("heading", { name: "Decline the request" })).toBeVisible();
  await shot(page, "returns-drawer-1440");

  // The order link opens the order's own drawer.
  await d.getByRole("link", { name: `Open order ${no(1095)}` }).click();
  await expect(page).toHaveURL(new RegExp(`/orders\\?order=${ORDER_1095}$`));
  await expect(drawer(page).getByRole("heading", { name: /1095/ })).toBeVisible();
});

test("declining a request sends Medusa's step, then the message, and the card leaves", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${ASKED}`);
  const d = drawer(page);
  await d
    .getByRole("textbox", { name: "Message to the customer (optional)" })
    .fill("  The seal was broken.  ");
  await d.getByRole("button", { name: "Decline request" }).click();
  await expect(
    page.getByText("Declined. The customer can read it on the order page."),
  ).toBeVisible();
  await expect(d).toHaveCount(0);
  await expect(page).toHaveURL(/\/orders\/returns$/);
  await expect(column(page, /^Requested \(0\)$/).getByText("Nothing here.")).toBeVisible();
  expect(await writes()).toEqual([
    `DELETE /admin/returns/${ASKED}/request`,
    `POST /admin/returns/${ASKED}/notice`,
  ]);
  expect(await sentBody(`/admin/returns/${ASKED}/notice`)).toEqual({
    message: "The seal was broken.",
  });
});

test("cancelling an accepted return sends nothing else when there is no message", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${ACCEPTED}`);
  const d = drawer(page);
  await d.getByRole("button", { name: "Cancel return" }).click();
  await expect(
    page.getByText("Cancelled. The customer can read it on the order page."),
  ).toBeVisible();
  expect(await writes()).toEqual([`POST /admin/returns/${ACCEPTED}/cancel`]);
  expect(await sentBody(`/admin/returns/${ACCEPTED}/cancel`)).toEqual({});
  await expect(page.getByRole("link", { name: `Open return ${no(411)}` })).toHaveCount(0);
  // The order drawer's returns are read again too.
  expect(await apiLog()).toContain(`GET /admin/orders/${ORDER_1094}/return-notices`);
});

test("a received return is marked finished and moves; Reopen takes it back", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${RECEIVED}`);
  const d = drawer(page);
  await d.getByRole("button", { name: "Mark as finished" }).click();
  await expect(page.getByText("Marked as finished.")).toBeVisible();
  await expect(
    column(page, /^Finished \(2\)$/).getByRole("link", { name: `Open return ${no(409)}` }),
  ).toBeVisible();
  expect(await sentBody(`/admin/returns/${RECEIVED}/notice`)).toEqual({ finished: true });
  await d.getByRole("button", { name: "Reopen" }).click();
  await expect(
    column(page, /^Received \(1\)$/).getByRole("link", { name: `Open return ${no(409)}` }),
  ).toBeVisible();
  expect(await sentBody(`/admin/returns/${RECEIVED}/notice`)).toEqual({ finished: false });
});

test("a refused write says so and keeps the message", async ({ page }) => {
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "DELETE",
      path: `/admin/returns/${ASKED}/request`,
      status: 403,
      body: { message: "Not allowed" },
    }),
  });
  await page.goto(`/orders/returns?return=${ASKED}`);
  const d = drawer(page);
  const message = d.getByRole("textbox", { name: "Message to the customer (optional)" });
  await message.fill("Used item.");
  await d.getByRole("button", { name: "Decline request" }).click();
  await expect(d.getByRole("alert")).toHaveText("Your role does not allow this.");
  await expect(message).toHaveValue("Used item.");
  // The message is not sent for a step that did not happen.
  expect(await writes()).toEqual([`DELETE /admin/returns/${ASKED}/request`]);
});

test("a role without refunds.create sees the board and the return, and no action", async ({
  page,
}) => {
  await as(page, WAREHOUSE);
  await page.goto(`/orders/returns?return=${ASKED}`);
  const d = drawer(page);
  await expect(d.getByText("Reason: Faulty on arrival")).toBeVisible();
  // The drawer's own Close is the only button.
  await expect(d.getByRole("button")).toHaveCount(1);
  await expect(d.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(d.getByRole("link", { name: /old admin/ })).toHaveCount(0);
  expect(await writes()).toEqual([]);
});

test("a role without orders.view is told so, and nothing is read", async ({ page }) => {
  await as(page, ["catalogue.view"]);
  await page.goto("/orders/returns");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  expect((await apiLog()).filter((l) => / \/admin\/returns/.test(l))).toEqual([]);
});

test("an order that does not answer: its return is left out, and the board says so", async ({
  page,
}) => {
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "GET",
      path: `/admin/orders/${ORDER_1095}/return-notices`,
      status: 500,
      body: { message: "boom" },
    }),
  });
  await page.goto("/orders/returns");
  await expect(
    page.getByText("Some orders did not answer, so their returns are not shown."),
  ).toBeVisible();
  await expect(column(page, /^On its way back \(2\)$/)).toBeVisible();
  await expect(page.getByRole("link", { name: `Open return ${no(412)}` })).toHaveCount(0);
});

// --- The rest of the flow (issue 437) ---

test("accepting a request sends Medusa's confirm with nothing in it, and the card moves", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${ASKED}`);
  await drawer(page).getByRole("button", { name: "Accept return" }).click();
  await expect(page.getByText("Accepted. It is now on its way back.")).toBeVisible();
  await expect(
    column(page, /^On its way back \(3\)$/).getByRole("link", { name: `Open return ${no(412)}` }),
  ).toBeVisible();
  expect(await writes()).toEqual([`POST /admin/returns/${ASKED}/request`]);
  expect(await sentBody(`/admin/returns/${ASKED}/request`)).toEqual({});
});

test("receiving: good pieces and damaged ones in their own calls, then confirmed", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${ACCEPTED}`);
  const d = drawer(page);
  const receive = d.getByRole("button", { name: "Receive", exact: true });
  // Nothing counted: nothing can be sent, and nothing goes back to stock by itself.
  await expect(receive).toBeDisabled();
  const good = d.getByRole("textbox", { name: /good pieces$/ });
  const damaged = d.getByRole("textbox", { name: /damaged pieces$/ });
  await good.fill("3");
  await expect(d.getByText("More than is still to come, or not a whole number.")).toBeVisible();
  await expect(receive).toBeDisabled();
  await good.fill("1");
  await damaged.fill("1");
  await receive.click();
  await expect(page.getByText("Received.")).toBeVisible();
  expect(await writes()).toEqual([
    `POST /admin/returns/${ACCEPTED}/receive`,
    `POST /admin/returns/${ACCEPTED}/receive-items`,
    `POST /admin/returns/${ACCEPTED}/dismiss-items`,
    `POST /admin/returns/${ACCEPTED}/receive/confirm`,
  ]);
  expect(await sentBody(`/admin/returns/${ACCEPTED}/receive`)).toEqual({});
  expect(await sentBody(`/admin/returns/${ACCEPTED}/receive-items`)).toEqual({
    items: [{ id: LINE_1094, quantity: 1 }],
  });
  expect(await sentBody(`/admin/returns/${ACCEPTED}/dismiss-items`)).toEqual({
    items: [{ id: LINE_1094, quantity: 1 }],
  });
  expect(await sentBody(`/admin/returns/${ACCEPTED}/receive/confirm`)).toEqual({});
  await expect(
    column(page, /^Received \(2\)$/).getByRole("link", { name: `Open return ${no(411)}` }),
  ).toBeVisible();
  // Everything has come back: no more receiving, only "finished".
  await expect(d.getByRole("button", { name: "Receive", exact: true })).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Mark as finished" })).toBeVisible();
});

test("a receive refused at a later step is dropped, and the role's limit is said", async ({
  page,
}) => {
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/returns/${ACCEPTED}/receive-items`,
      status: 403,
      body: { message: "Not allowed" },
    }),
  });
  await page.goto(`/orders/returns?return=${ACCEPTED}`);
  const d = drawer(page);
  await d.getByRole("textbox", { name: /good pieces$/ }).fill("2");
  await d.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "Not received: you can receive only at your own stock locations, and this return's location is not one of them.",
  );
  expect(await writes()).toEqual([
    `POST /admin/returns/${ACCEPTED}/receive`,
    `POST /admin/returns/${ACCEPTED}/receive-items`,
    `DELETE /admin/returns/${ACCEPTED}/receive`,
  ]);
  await expect(column(page, /^On its way back \(2\)$/)).toBeVisible();
});

test("a replacement's old product will not come back: asked first, the server's figure sent", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${EXCHANGE}`);
  const d = drawer(page);
  await d
    .getByRole("combobox", { name: "Why does it not come back?" })
    .selectOption("customer_keeps");
  await d.getByRole("button", { name: "Close the return" }).click();
  // Nothing is sent before the question is answered.
  expect(await writes()).toEqual([]);
  const ask = d.getByRole("group", { name: "Close the return" });
  await expect(ask).toContainText("the customer still has to pay ৳1,200");
  await ask.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("The return is closed.")).toBeVisible();
  expect(await sentBody(`/admin/returns/${EXCHANGE}/not-coming`)).toEqual({
    reason: "customer_keeps",
    owed: 1200,
  });

  // It now waits in Finished with what the customer may be let off, the server's figure again.
  await expect(
    column(page, /^Finished \(2\)$/).getByRole("link", { name: `Open return ${no(407)}` }),
  ).toBeVisible();
  await d.getByRole("combobox", { name: "Why does the customer not pay?" }).selectOption("faulty");
  await d.getByRole("button", { name: /^Take off/ }).click();
  await d.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText(/was taken off\.$/)).toBeVisible();
  expect(await sentBody(`/admin/returns/${EXCHANGE}/not-charged`)).toEqual({
    reason: "faulty",
    amount: 1200,
  });
  await expect(page.getByRole("link", { name: `Open return ${no(407)}` })).toHaveCount(0);
});

test("part of a replacement came back: the rest is given up with a reason, and reopened", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${EXCHANGE}`);
  const d = drawer(page);
  await d.getByRole("textbox", { name: /good pieces$/ }).fill("1");
  await d.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(page.getByText("Received.")).toBeVisible();
  expect(await sentBody(`/admin/returns/${EXCHANGE}/receive-items`)).toEqual({
    items: [{ id: LINE_1077, quantity: 1 }],
  });
  await expect(d.getByRole("heading", { name: "The rest will not come back" })).toBeVisible();
  await d.getByRole("combobox", { name: "Why does it not come back?" }).selectOption("lost");
  await d.getByRole("button", { name: "Mark as finished" }).click();
  await expect(page.getByText("Marked as finished.")).toBeVisible();
  expect(await sentBody(`/admin/returns/${EXCHANGE}/notice`)).toEqual({
    finished: true,
    reason: "lost",
  });
  await d.getByRole("button", { name: "Reopen" }).click();
  await expect(d.getByRole("heading", { name: "The rest will not come back" })).toBeVisible();
  expect(await sentBody(`/admin/returns/${EXCHANGE}/notice`)).toEqual({ finished: false });
});

test("a figure the server no longer has is refused, and the board reads it again", async ({
  page,
}) => {
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/returns/${EXCHANGE}/not-coming`,
      status: 409,
      body: { type: "not_allowed", code: "changed", message: "Changed" },
    }),
  });
  await page.goto(`/orders/returns?return=${EXCHANGE}`);
  const d = drawer(page);
  await d.getByRole("combobox", { name: "Why does it not come back?" }).selectOption("other");
  await d.getByRole("button", { name: "Close the return" }).click();
  const before = await listReads();
  await d.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "This return changed meanwhile. It has been read again; check it and try again.",
  );
  await expect.poll(listReads).toBeGreaterThan(before);
});

test("a confirm that fails drops nothing: the return is read again for staff to check", async ({
  page,
}) => {
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/returns/${ACCEPTED}/receive/confirm`,
      status: 500,
      body: { message: "Timed out" },
    }),
  });
  await page.goto(`/orders/returns?return=${ACCEPTED}`);
  const d = drawer(page);
  await d.getByRole("textbox", { name: /good pieces$/ }).fill("1");
  const before = await listReads();
  await d.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "The last step did not answer, so this receive may or may not be saved. The return has been read again: check the counts above before you try again.",
  );
  // The confirm may have gone through upstream: no DELETE of the receive.
  expect(await writes()).toEqual([
    `POST /admin/returns/${ACCEPTED}/receive`,
    `POST /admin/returns/${ACCEPTED}/receive-items`,
    `POST /admin/returns/${ACCEPTED}/receive/confirm`,
  ]);
  await expect.poll(listReads).toBeGreaterThan(before);
});

test("cancelled returns are read apart: only a replacement's is kept", async ({ page }) => {
  await as(page, MANAGER);
  const statuses: string[][] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith("/admin/returns")) statuses.push(u.searchParams.getAll("status"));
  });
  await page.goto("/orders/returns");
  await expect(column(page, /^Requested/)).toBeVisible();
  // The open returns have their own page; cancelled ones never take an open one's place.
  expect(statuses).toEqual(
    expect.arrayContaining([["open", "requested", "partially_received", "received"], ["canceled"]]),
  );
});

test("no refund is made here: the old admin does it", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/orders/returns?return=${RECEIVED}`);
  const d = drawer(page);
  await expect(
    d.getByText(
      "Refunds are made on the order in the old admin for now, where the amount is checked against each payment.",
    ),
  ).toBeVisible();
  await expect(d.getByRole("button", { name: /refund/i })).toHaveCount(0);
});

test("phone: one column under another, and the drawer fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, MANAGER);
  await page.goto("/orders/returns");
  await expect(column(page, /^Requested \(1\)$/)).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await page.getByRole("link", { name: `Open return ${no(412)}` }).click();
  await expect(drawer(page).getByRole("heading", { name: "Decline the request" })).toBeVisible();
  await shot(page, "returns-phone");
});
