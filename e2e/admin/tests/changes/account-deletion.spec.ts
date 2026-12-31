import { expect, test, type APIRequestContext } from "@playwright/test";
import { ok, staffApi, storeApi, throwawaySecret } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Requests to delete an account (issue 223): the list on the Demand page, the card on the
// customer's page, closing a request, and an erase that says before and after that no email goes
// to an address that was never confirmed.

test.use({ storageState: staffState("owner") });

/** A customer with a password who has asked for the deletion; `ask` sends another request. */
async function customerWhoAsked(store: APIRequestContext, name: string) {
  const password = throwawaySecret();
  const phone = `017${String(Date.now()).slice(-8)}`;
  const { token } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass/register", { data: { phone, password } }),
  );
  const { customer } = await ok<{ customer: { id: string } }>(
    await store.post("/store/customers", {
      data: { email: `${name.toLowerCase()}-${phone}@e2e.invalid`, first_name: name },
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  const login = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass", { data: { identifier: phone, password } }),
  );
  const ask = async () =>
    ok(
      await store.post("/store/customers/me/deletion-request", {
        data: { current_password: password },
        headers: { authorization: `Bearer ${login.token}` },
      }),
    );
  await ask();
  return { id: customer.id, phone, ask };
}

test("a deletion request: listed, closed without deleting, asked again and erased", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const name = `Del${Date.now()}`;
  const store = await storeApi(owner);
  const { id, phone, ask } = await customerWhoAsked(store, name);
  // Somebody else with the same mobile: a message sent with only that mobile stays after the erase.
  await ok(
    await owner.post("/admin/customers", { data: { email: `other-${phone}@e2e.invalid`, phone } }),
  );
  await ok(
    await store.post("/store/contact", {
      data: { name: "Guest", phone, message: "Please call me" },
    }),
  );

  await page.goto("/app/demand", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Account deletion" }).click();
  await page.getByTestId("deletion-request-row").getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`/app/customers/${id}$`));
  await expect(page.getByTestId("customer-summary")).toContainText("asked to delete their account");

  const card = page.getByTestId("personal-data");
  await expect(card).toContainText("The customer asked to delete the account on");
  await expect(card).toContainText("No open orders, returns, warranties or amounts.");
  await card.getByRole("button", { name: "Close without deleting" }).click();
  await page.getByRole("button", { name: "Close request" }).click();
  await expect(card.getByText("The customer asked to delete the account on")).toHaveCount(0);

  await ask();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(card).toContainText("The customer asked to delete the account on");
  // The address of this account was never confirmed, so nothing is sent to it.
  await expect(card).toContainText("Note the customer's mobile number first");
  await expect(card).toContainText("These stay after the erase: contact messages (1).");
  const eraseButton = card.getByRole("button", { name: "Erase customer" });
  await expect(eraseButton).toBeDisabled();
  await card.getByLabel("I have told support about the entries that stay").click();
  await eraseButton.click();
  await expect(page.getByRole("alertdialog")).toContainText("Tell them before you erase");
  await expect(page.getByRole("alertdialog")).toContainText("contact messages (1)");
  await page.getByRole("alertdialog").getByRole("textbox").fill("ERASE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Erase", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("was not confirmed, so no email was sent", {
    timeout: 20_000,
  });
  const { customer } = await ok<{ customer: { email: string | null } }>(
    await owner.get(`/admin/customers/${id}?fields=email`),
  );
  expect(customer.email).toBeNull();

  // Without a name to search for, the Activity log leads back to the page (issue 2010).
  await page.goto("/app/settings/activity-log", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("row", { name: /customer\.erase/ })
    .first()
    .getByRole("button")
    .click();
  await page.getByRole("link", { name: "Open customer" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/customers/${id}$`));
  await expect(card.getByRole("button", { name: "Erase remaining data" })).toBeVisible();
});

test("a customer deleted from the list: the Owner has the card on the page of the order", async ({
  page,
  browser,
}) => {
  const owner = await staffApi("owner");
  const { orders } = await ok<{ orders: { id: string }[] }>(
    await owner.get("/admin/orders?q=deleted-customer@e2e.invalid&fields=id"),
  );
  expect(orders).toHaveLength(1); // made by seed-staff.cjs
  const path = `/app/orders/${orders[0]!.id}`;

  await page.goto(path, { waitUntil: "domcontentloaded" });
  const card = page.getByTestId("personal-data");
  await expect(card).toContainText("This customer was deleted from the customer list");
  await expect(card).toContainText("No open orders, returns, warranties or amounts.");
  await expect(card.getByRole("button", { name: "Erase customer" })).toBeEnabled();

  const manager = await browser.newPage({
    storageState: staffState("manager"),
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  });
  await manager.goto(path, { waitUntil: "domcontentloaded" });
  await expect(manager.getByRole("heading", { name: "Invoice" })).toBeVisible();
  await expect(manager.getByTestId("personal-data")).toHaveCount(0);
  await manager.close();
});

test("an order without a customer record: the Owner erases it on its page", async ({
  page,
  browser,
}) => {
  const owner = await staffApi("owner");
  const newest = async (name: string) =>
    (
      await ok<{ orders: { id: string; display_id: number }[] }>(
        await owner.get(`/admin/orders?q=${name}&fields=id,display_id&order=-created_at`),
      )
    ).orders[0]!;
  const order = await newest("NoRecordOne"); // both made by seed-staff.cjs
  const other = await newest("NoRecordTwo");
  const path = `/app/orders/${order.id}`;

  const manager = await browser.newPage({
    storageState: staffState("manager"),
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  });
  await manager.goto(path, { waitUntil: "domcontentloaded" });
  await expect(manager.getByRole("heading", { name: "Invoice" })).toBeVisible();
  await expect(manager.getByTestId("personal-data")).toHaveCount(0);
  await manager.close();

  await page.goto(path, { waitUntil: "domcontentloaded" });
  const card = page.getByTestId("personal-data");
  await expect(card).toContainText("without an account and without an email");
  await expect(card.getByTestId("other-orders")).toHaveText(
    `#${other.display_id} NoRecordTwo, Sylhet`,
  );
  await expect(card.getByRole("button", { name: "Export customer data" })).toHaveCount(0);
  await card.getByRole("button", { name: "Erase this order's personal data" }).click();
  await page.getByRole("alertdialog").getByRole("textbox").fill("ERASE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Erase", exact: true }).click();
  await expect(page.getByText("NoRecordOne")).toHaveCount(0, { timeout: 20_000 });
  await expect(card).toHaveCount(0);
  const { order: kept } = await ok<{ order: { shipping_address: { first_name: string } } }>(
    await owner.get(`/admin/orders/${other.id}?fields=*shipping_address`),
  );
  expect(kept.shipping_address.first_name).toBe("NoRecordTwo");
});
