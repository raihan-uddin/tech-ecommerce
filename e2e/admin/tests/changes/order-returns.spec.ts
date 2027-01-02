import { expect, test, type Page } from "@playwright/test";
import { createProduct, placeOrder, staffApi, storeApi } from "../../api.ts";
import { doubleClick, staffState } from "../../staff.ts";

// The card "Returns: what the customer reads" (issue 1835), as the Owner on a phone. The order is
// real; its returns are answered here, because a customer's own request needs a signed-in shopper
// and a delivery. The rules on the server: order-return-request.spec.ts of the backend.

test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

type Return = {
  id: string;
  state: string;
  begun_at: string;
  message: string | null;
  by_customer: boolean;
  partly_received: boolean;
  shown: boolean;
};

type Replacement = {
  id: string;
  kind: string;
  state: string;
  owed: number;
  sent_back: boolean;
  reason: string | null;
  not_charged: number;
};

const row = (over: Partial<Return>): Return => ({
  id: "return_e2e",
  state: "asked",
  begun_at: "2026-12-13T06:00:00.000Z",
  message: null,
  by_customer: true,
  partly_received: false,
  shown: true,
  ...over,
});

let orderId = "";
test.beforeAll(async () => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-RET-${Date.now()}`,
    manageInventory: false,
  });
  orderId = (await placeOrder(owner, await storeApi(owner), product.variants[0]!.id)).id;
});

/** Opens the order with these returns; the writes change them, and are listed. */
async function open(
  page: Page,
  returns: Return[],
  failNotice = 0,
  replacements: Replacement[] = [],
) {
  const sent: string[] = [];
  await page.route(`**/admin/orders/${orderId}/return-notices`, (route) =>
    route.fulfill({ json: { returns, replacements } }),
  );
  await page.route(/\/admin\/returns\/replacement\/not-/, (route) => {
    const req = route.request();
    sent.push(`${req.url().split("/").pop()} ${req.postData()}`);
    const [r] = replacements;
    if (req.url().endsWith("not-coming")) Object.assign(r!, { state: "closed", not_charged: 5000 });
    else replacements.length = 0;
    return route.fulfill({ json: {} });
  });
  await page.route("**/admin/returns/**", async (route) => {
    const req = route.request();
    const [, id, step] = /\/admin\/returns\/([^/?]+)\/([^/?]+)/.exec(req.url()) ?? [];
    const r = returns.find((x) => x.id === id);
    if (!r || req.method() === "GET") return route.fallback();
    const body = (req.postDataJSON() ?? {}) as { message?: string | null; finished?: boolean };
    sent.push(`${req.method()} ${step} ${JSON.stringify(body)}`);
    if (step === "request") r.state = "declined";
    else if (step === "cancel") r.state = "closed";
    else if (failNotice-- > 0) {
      return route.fulfill({ status: 500, json: { type: "unknown", message: "Down" } });
    } else {
      if (body.message !== undefined) r.message = body.message;
      if (body.finished !== undefined) r.state = body.finished ? "finished" : "received";
    }
    return route.fulfill({ json: {} });
  });
  await page.goto(`/app/orders/${orderId}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Invoice" })).toBeVisible();
  return sent;
}

const title = (page: Page) =>
  page.getByRole("heading", { name: "Returns: what the customer reads" });
const field = (page: Page) => page.getByLabel(/Why\? A message the customer will read/);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("declines a request with a message; a message that was not saved can be saved again", async ({
  page,
}) => {
  const sent = await open(page, [row({})], 1);
  await expect(title(page)).toBeVisible();
  const preview = page.getByText("The customer will read exactly this").locator("..");
  await expect(preview).toContainText("We could not accept this return request.");
  await expect(preview).not.toContainText("Message from the shop");
  await field(page).fill("  The lens is scratched.  ");
  await expect(preview).toContainText("Message from the shop");
  await expect(preview).toContainText("The lens is scratched.");
  const box = (await button(page, "Decline this request").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  // Asked first; "Keep it" sends nothing.
  await button(page, "Decline this request").click();
  await expect(page.getByText(/Declining cannot be undone/)).toBeVisible();
  await button(page, "Keep it").click();
  expect(sent).toEqual([]);

  await button(page, "Decline this request").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Decline this request" }).click();
  await expect(page.getByText(/declined, but the message was not saved/).first()).toBeVisible();
  const message = '{"message":"The lens is scratched."}';
  await expect.poll(() => sent).toEqual(["DELETE request {}", `POST notice ${message}`]);

  // The text is still there, and only the message is sent again.
  await expect(field(page)).toHaveValue("  The lens is scratched.  ");
  await button(page, "Save message").click();
  await expect(page.getByText("Saved. The customer can read it on the order page.")).toBeVisible();
  expect(sent.slice(2)).toEqual([`POST notice ${message}`]);
  await expect(page.getByText("A new message replaces the old one.")).toBeVisible();

  await field(page).fill("");
  await button(page, "Remove message").click();
  await expect(page.getByText("Message removed. The customer no longer sees it.")).toBeVisible();
  expect(sent.slice(3)).toEqual(['POST notice {"message":null}']);
});

test("an older refusal: no preview, and nothing says that the customer can read it", async ({
  page,
}) => {
  await open(page, [
    row({ id: "return_new", state: "accepted", by_customer: false }),
    row({ state: "declined", message: "Old", shown: false }),
  ]);
  await expect(
    page.getByText("The customer does not see this return any more, because there is a newer one."),
  ).toBeVisible();
  await expect(page.getByText("The customer will read exactly this")).toHaveCount(0);
  await field(page).fill("Corrected");
  await button(page, "Save message").click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/The customer can read it/)).toHaveCount(0);
});

test("marks a partly received return as finished and takes it back, in Bangla too", async ({
  page,
}) => {
  const sent = await open(page, [row({ state: "received", partly_received: true })]);
  await expect(page.getByText("Not all products of this return have arrived yet.")).toBeVisible();
  await expect(page.getByText(/It refunds nothing/)).toBeVisible();
  await button(page, "Mark our work as finished").click();
  await expect(button(page, "Mark as not finished yet")).toBeVisible();
  await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "রিটার্ন: গ্রাহক যা পড়বেন" })).toBeVisible();
  await page.waitForTimeout(500); // sooner, at the same spot, it is a double-click (issue 2499)
  await button(page, "কাজ শেষ হয়নি বলে মার্ক করুন").click();
  await expect(button(page, "কাজ শেষ বলে মার্ক করুন")).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).first().click();
  expect(sent).toEqual(['POST notice {"finished":true}', 'POST notice {"finished":false}']);
});

test("a double-click on finish does not take it back at once (issue 2499)", async ({ page }) => {
  const sent = await open(page, [row({ state: "received" })]);
  const undo = button(page, "Mark as not finished yet");
  await doubleClick(page, button(page, "Mark our work as finished"), () =>
    expect(undo).toBeEnabled(),
  );
  await expect(undo).toBeVisible();
  expect(sent).toEqual(['POST notice {"finished":true}']);
});

test("an order without returns, or with only a return staff began, shows no card", async ({
  page,
}) => {
  await open(page, [row({ state: "accepted", by_customer: false })]);
  await expect(title(page)).toHaveCount(0);
});

test("the old product of an exchange was lost: closed with a note, then not charged", async ({
  page,
}) => {
  const sent = await open(page, [], 0, [
    {
      id: "replacement",
      kind: "exchange",
      state: "waiting",
      owed: 5000,
      sent_back: true,
      reason: "lost",
      not_charged: 0,
    },
  ]);
  await expect(
    page.getByRole("heading", { name: "Exchange: old product not here yet" }),
  ).toBeVisible();
  const close = button(page, "The old product will not come back");
  await expect(close).toBeDisabled();
  await page.getByLabel("Why does it not come back?").click();
  // With the keyboard: content that loads late can move the open list out of the window.
  await page.getByRole("option", { name: "It was lost on the way" }).press("Enter");
  await expect(close).toBeDisabled();
  await page.getByLabel(/What did the courier say/).fill("Not found");
  await close.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("First ask the courier where it is.");
  await expect(dialog).toContainText("the customer still has to pay ৳5,000");
  await dialog.getByRole("button", { name: "Go back" }).click();
  expect(sent).toEqual([]);
  await close.click();
  await dialog.getByRole("button", { name: "Close the return" }).click();

  await expect(
    page.getByRole("heading", { name: "Closed: the old product did not come back" }),
  ).toBeVisible();
  const free = button(page, "The customer does not pay for it");
  const box = (await free.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(free).toBeDisabled();
  await page.getByLabel("Why does the customer not pay?").click();
  await page.getByRole("option", { name: "It was lost on the way" }).press("Enter");
  await free.click();
  await dialog.getByRole("button", { name: "Take off ৳5,000" }).click();
  await expect(page.getByText("৳5,000 was taken off.")).toBeVisible();
  await expect(free).toHaveCount(0);
  expect(sent).toEqual([
    'not-coming {"reason":"lost","owed":5000,"note":"Not found"}',
    'not-charged {"reason":"lost","amount":5000}',
  ]);
});
