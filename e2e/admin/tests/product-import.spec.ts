import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openScreen, staffState } from "../staff.ts";

// The dialog with the reasons why a product CSV file was refused (issue 1964). The server's
// answers are played in the browser, so nothing is imported; what the server finds is tested in
// apps/backend/integration-tests/http/product-import-check.spec.ts.
test.use({ storageState: staffState("owner") });

const UPLOAD = "**/admin/products/imports";
const FILE = { name: "p.csv", mimeType: "text/csv", buffer: Buffer.from("Product Handle\ndome") };
const refused = {
  type: "invalid_data",
  code: "product_import_refused",
  message: "Nothing was imported. The file has 2 problems. The first one: …",
  problems: [
    { kind: "example", row: 2 },
    { kind: "used", column: "Variant Sku", value: "CAM-2", product: "HDMI / VGA <b>cable</b>" },
  ],
  more: 0,
};

// Medusa's product list draws the drawer twice, one over the other, and each hides the other from
// the roles: found by its text, the last one is on top.
const drawer = (page: Page) =>
  page.locator('[role="dialog"]').filter({ hasText: "Import Product List" }).last();

/** Medusa's import drawer, with an upload the server is never asked for. */
async function openImport(page: Page) {
  await page.route("**/admin/uploads/presigned-urls", (r) =>
    r.fulfill({ json: { url: `${new URL(page.url()).origin}/e2e-upload`, filename: "p.csv" } }),
  );
  await page.route("**/e2e-upload", (r) => r.fulfill({ status: 200, body: "" }));
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/products");
  await page.locator('a[href="/app/products/import"]').click();
  await expect(drawer(page)).toBeVisible();
}
/** The staff member's language is বাংলা. */
const inBangla = (page: Page) =>
  page.route("**/admin/users/me*", async (route) => {
    const res = await route.fetch();
    const { user } = (await res.json()) as { user: { id: string } };
    await page.evaluate((id) => localStorage.setItem(`technova.admin.lang.${id}`, "bn"), user.id);
    await route.fulfill({ response: res });
  });
const choose = (page: Page) => drawer(page).locator('input[type="file"]').setInputFiles(FILE);

test("lists every problem until it is closed, and the drawer is still there", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(UPLOAD, (r) => r.fulfill({ status: 400, json: refused }));
  await openImport(page);
  await choose(page);

  const dialog = page.getByRole("dialog", { name: "Nothing was imported" });
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog).toContainText("Row 2 is still the example row of the template.");
  // Names are plain text, also with a slash or HTML in them.
  await expect(dialog).toContainText('another product in the shop: "HDMI / VGA <b>cable</b>".');
  // The pop-up is short while the dialog shows.
  await expect(page.getByText("Nothing was imported.", { exact: true })).toBeVisible();
  await expect(page.getByText("The first one:")).toHaveCount(0);

  // The list can be reached, and so scrolled, with the keyboard.
  await dialog.getByRole("button", { name: "Copy list" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("group")).toBeFocused();

  await dialog.getByRole("button", { name: "Copy list" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Nothing was imported\nNothing in the shop was changed\./);
  expect(copied).toContain("CAM-2");

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(drawer(page)).toBeVisible();
});

test("on a phone in বাংলা, with the keyboard, also when another import is running", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await inBangla(page);
  await page.route(UPLOAD, (r) =>
    r.fulfill({
      status: 202,
      json: { transaction_id: "tx", summary: { toCreate: 1, toUpdate: 0 } },
    }),
  );
  await page.route("**/admin/products/imports/tx/confirm", (r) =>
    r.fulfill({ status: 409, json: { code: "product_import_running", message: "…" } }),
  );
  await openImport(page);
  await choose(page);
  await drawer(page).locator("button").getByText("Import", { exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "কিছুই ইমপোর্ট করা হয়নি" });
  await expect(dialog).toContainText("আরেকটি ইমপোর্ট এখনো চলছে");
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The file is still there, so staff can try again.
  await expect(drawer(page).getByText("p.csv", { exact: true })).toBeVisible();
});

test("a role that cannot see cost prices is told so once, in বাংলা (issue 2439)", async ({
  page,
}) => {
  await inBangla(page);
  await page.route(UPLOAD, (r) =>
    r.fulfill({
      status: 202,
      json: { transaction_id: "tx", summary: { toCreate: 0, toUpdate: 1 } },
    }),
  );
  const message =
    "Not saved. Your role cannot see cost prices, so it cannot set a new or lower price for a product that has one. Ask the Owner or a manager.";
  await page.route("**/admin/products/imports/tx/confirm", (r) =>
    r.fulfill({ status: 409, json: { type: "not_allowed", code: "needs_cost_view", message } }),
  );
  await openImport(page);
  await choose(page);
  await drawer(page).locator("button").getByText("Import", { exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "কিছুই ইমপোর্ট করা হয়নি" });
  await expect(dialog).toContainText("আপনার রোলে কেনা দাম দেখা যায় না");
  // Medusa's pop-up is short, and our longer notice does not come too.
  await expect(page.getByText("কিছুই ইমপোর্ট করা হয়নি।", { exact: true })).toBeVisible();
  await expect(page.getByText("আপনার রোলে কেনা দাম দেখা যায় না")).toHaveCount(1);
  await expect(page.getByText("Your role cannot see cost prices")).toHaveCount(0);
});

test("the template for new products is saved as a file that Excel reads as UTF-8", async ({
  page,
}) => {
  await page.goto("/app/products", { waitUntil: "domcontentloaded" });
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download our template" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("new-products.csv");
  const bytes = await readFile(await file.path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.toString("utf8")).toContain("উদাহরণ: পণ্যের বর্ণনা এখানে লিখুন।");

  // The import page sends staff to this file, not to Medusa's own one.
  await openImport(page);
  await expect(drawer(page)).toContainText('press "Download our template" below the product list');
  await expect(drawer(page)).toContainText("The import starts as soon as you press Import.");
});
