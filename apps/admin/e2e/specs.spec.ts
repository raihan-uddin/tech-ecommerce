import { expect, test, type Page } from "@playwright/test";

// Issue 2316: the product's specifications and its model, warranty and key specs, on the fake
// API (e2e/fake-medusa.mjs, block "Specifications").
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const attributes = `/admin/products/${id}/attributes`;
const details = `/admin/products/${id}/details`;
const owner = {
  role: "owner",
  permissions: ["catalogue.view", "catalogue.edit", "builder.edit"],
  hidden_menu: [],
};
const editor = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit"],
  hidden_menu: [],
};
const writer = {
  role: "writer",
  permissions: ["catalogue.view", "catalogue.edit_content"],
  hidden_menu: [],
};
const viewer = { role: "support", permissions: ["catalogue.view"], hidden_menu: [] };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown = {}, headers: Record<string, string> = {}) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body), headers });
}

async function posted(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, as: Record<string, unknown> = editor) {
  await fakePost("/fake/me", as);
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
  await page.goto(`/catalogue/products/${id}`);
}

const specs = (page: Page) => page.getByRole("region", { name: "Specifications", exact: true });
const facts = (page: Page) => page.getByRole("region", { name: "Model, warranty and key specs" });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("each attribute shows its type and value; empty ones are marked", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const card = specs(page);
  await expect(card.getByRole("combobox", { name: "Resolution" })).toHaveValue("4MP");
  await expect(card.getByText("One from a list")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "IR range" })).toHaveValue("30");
  await expect(card.getByText("Number, in m")).toBeVisible();
  await expect(card.getByRole("combobox", { name: "Audio" })).toHaveValue("false");
  await expect(card.getByText("Yes or no")).toBeVisible();
  const smart = card.getByRole("group", { name: "Smart features" });
  await expect(smart.getByRole("checkbox", { name: "Human detection" })).toBeChecked();
  await expect(smart.getByRole("checkbox", { name: "Line crossing" })).not.toBeChecked();
  await expect(card.getByText("Several from a list")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "Housing" })).toHaveValue("");
  await expect(card.getByText("2 of 6 empty.")).toBeVisible();
  await expect(card.getByText("Empty", { exact: true })).toHaveCount(2);
  await expect(page.locator("section#specs")).toBeVisible();
  await shot(page, "specs-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "specs-1280");
  await page.setViewportSize({ width: 768, height: 1024 });
  await shot(page, "specs-tablet");
});

test("saving sends every value typed and keeps the empty ones out", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await card.getByRole("textbox", { name: "IR range" }).fill("40");
  await card.getByRole("textbox", { name: "Housing" }).fill("Metal");
  await card.getByRole("combobox", { name: "Audio" }).selectOption("true");
  await card.getByRole("checkbox", { name: "Line crossing" }).check();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(attributes)).toEqual({
    // The version read, so values changed meanwhile are not written over (issue 2355).
    expected_version: expect.any(String),
    values: [
      { attribute_id: "attr_res", value: "4MP" },
      { attribute_id: "attr_ir", value: 40 },
      { attribute_id: "attr_audio", value: true },
      { attribute_id: "attr_feat", value: ["Human detection", "Line crossing"] },
      { attribute_id: "attr_housing", value: "Metal" },
    ],
  });
  await expect(card.getByText("1 of 6 empty.")).toBeVisible();
});

test("a value the server would refuse is shown at the field and not sent", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await card.getByRole("textbox", { name: "Uplink ports" }).fill("9");
  await card.getByRole("textbox", { name: "IR range" }).fill("30 m");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Enter a number, such as 4 or 2.5.")).toBeVisible();
  await expect(card.getByText("Must be a whole number from 0 to 8.")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "IR range" })).toBeFocused();
  await expect(card.getByText("Fix the fields marked in red, then save.")).toBeVisible();
  expect(await writes()).toEqual([]);
  await shot(page, "specs-errors");
});

test("a refusal from the server is placed next to its field; the input stays", async ({ page }) => {
  await open(page);
  const card = specs(page);
  const ir = card.getByRole("textbox", { name: "IR range" });
  await ir.fill("900");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("The shop refused this value.", { exact: false })).toBeVisible();
  await expect(ir).toHaveAttribute("aria-invalid", "true");
  await expect(ir).toHaveValue("900");
  // Placed at the field: no second, general message.
  await expect(card.getByText("Something went wrong")).toHaveCount(0);
  await ir.fill("60");
  await expect(card.getByText("The shop refused this value.", { exact: false })).toHaveCount(0);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("changed meanwhile: 409 keeps the input and Load again reads the product", async ({
  page,
}) => {
  await open(page);
  const card = specs(page);
  await expect(card.getByRole("textbox", { name: "Housing" })).toBeVisible();
  await fakePost("/fake/product/touch");
  await card.getByRole("textbox", { name: "Housing" }).fill("Plastic");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Someone else changed this meanwhile")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "Housing" })).toHaveValue("Plastic");
  expect(await writes()).toEqual([]);
  await shot(page, "specs-409");
  await card.getByRole("button", { name: "Load again" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Dome Camera 4MP (changed)" }),
  ).toBeVisible();
});

test("loading and a server that does not answer, with Retry", async ({ page }) => {
  await fakePost("/fake/answer", { method: "GET", path: attributes, status: 503, body: {} });
  await open(page);
  const card = specs(page);
  await expect(card.getByText("The shop's server does not answer")).toBeVisible();
  await fakePost("/fake/answer", {
    method: "GET",
    path: attributes,
    status: 200,
    delayMs: 1500,
    body: { attributes: [], door_attributes: [], read_only: [], values: [] },
  });
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Loading…" })).toBeAttached();
  await expect(
    card.getByText("No specifications are set up for this product's category yet."),
  ).toBeVisible();
});

test("no category: choose one first", async ({ page }) => {
  await fakePost(`/admin/products/${id}`, { categories: [] }, { authorization: "Bearer x" });
  await open(page);
  await expect(
    specs(page).getByText("Choose a category first to see its specifications."),
  ).toBeVisible();
  await expect(specs(page).getByRole("button", { name: "Save" })).toHaveCount(0);
});

test("door fields: no link on a product that is not a door product (issue 2400)", async ({
  page,
}) => {
  await open(page, owner);
  await expect(specs(page).getByRole("textbox", { name: "Housing" })).toBeVisible();
  await expect(specs(page).getByRole("link", { name: /^Door fields/ })).toHaveCount(0);
});

test("door fields: a link to the old admin for a role that may edit them", async ({ page }) => {
  await fakePost("/fake/door-category");
  await open(page, owner);
  const link = specs(page).getByRole("link", { name: /^Door fields: open in the old admin/ });
  await expect(link).toHaveAttribute(
    "href",
    new RegExp(`^https://admin\\.[a-z0-9.-]+/app/products/${id}$`),
  );
  await expect(link).toHaveAttribute("target", "_blank");
  await open(page, editor);
  await expect(specs(page).getByRole("link", { name: /^Door fields/ })).toHaveCount(0);
});

test("a door product's door value is not drawn and goes back unchanged", async ({ page }) => {
  await fakePost("/fake/door-product");
  await open(page, owner);
  const card = specs(page);
  await expect(card.getByRole("combobox", { name: "Door part" })).toHaveCount(0);
  await expect(card.getByRole("link", { name: /^Door fields/ })).toBeVisible();
  await card.getByRole("textbox", { name: "Housing" }).fill("Metal");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(attributes)).toMatchObject({
    values: expect.arrayContaining([{ attribute_id: "attr_door", value: "lock" }]),
  });
  // A role that may not edit door fields gets no link.
  await open(page, writer);
  await expect(specs(page).getByRole("link", { name: /^Door fields/ })).toHaveCount(0);
});

test("model, warranty and key specs: the Medusa card's fields and limits", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const card = facts(page);
  await expect(card.getByRole("textbox", { name: "Model number" })).toHaveValue("DC-4MP");
  await expect(card.getByRole("textbox", { name: "Warranty (months)" })).toHaveValue("12");
  const feature = (n: number) => card.getByRole("textbox", { name: `Key features: Row ${n}` });
  await expect(feature(1)).toHaveValue("Night vision");
  // Nothing changed yet: no Save.
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);

  await card.getByRole("textbox", { name: "Warranty (months)" }).fill("1.5");
  // One feature per row, at most ten: Enter adds the next row.
  await feature(1).press("End");
  for (let n = 2; n <= 10; n++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`Feature ${n}`);
  }
  await expect(card.getByRole("button", { name: "Add a row" })).toHaveCount(0);
  await card.getByRole("button", { name: "Add row" }).click();
  await expect(card.getByRole("textbox", { name: "Spec row 1 name" })).toBeFocused();
  await card.getByRole("textbox", { name: "Spec row 1 name" }).fill("Resolution");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(
    card.getByText("Write whole months from 1 to 120, or leave it empty."),
  ).toBeVisible();
  await expect(card.getByText("“Resolution”: write its value.")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "Warranty (months)" })).toBeFocused();
  expect(await writes()).toEqual([]);
  await shot(page, "details-errors");

  await card.getByRole("textbox", { name: "Warranty (months)" }).fill("24");
  for (let n = 10; n >= 3; n--) {
    await card.getByRole("button", { name: `Remove row ${n}`, exact: true }).click();
  }
  await feature(2).fill("IP67");
  await card.getByRole("textbox", { name: "Spec row 1 value" }).fill("4MP");
  await card.getByRole("switch", { name: "Show first in Featured on the home page" }).check();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(details)).toEqual({
    warranty: 24,
    features: ["Night vision", "IP67"],
    key_specs: { Resolution: "4MP" },
    featured: true,
  });
  // Nothing changed since: the Save is gone.
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);
});

test("safety words: the orange note, and the save still goes", async ({ page }) => {
  await open(page);
  const card = facts(page);
  await card
    .getByRole("textbox", { name: "Key features: Row 1" })
    .fill("Fail-safe lock for fire doors");
  await expect(card.getByText("This text says:", { exact: false })).toBeVisible();
  await shot(page, "details-safety");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(details)).toEqual({ features: ["Fail-safe lock for fire doors"] });
});

test("a writer changes texts and values, not the warranty or Featured", async ({ page }) => {
  await open(page, writer);
  const card = facts(page);
  await expect(card.getByRole("textbox", { name: "Warranty (months)" })).toBeDisabled();
  await expect(
    card.getByRole("switch", { name: "Show first in Featured on the home page" }),
  ).toBeDisabled();
  await expect(card.getByRole("switch", { name: "No real photo yet" })).toBeEnabled();
  await card.getByRole("textbox", { name: "Model number" }).fill("DC-4MP-B");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  // No warranty in the body: the route asks only catalogue.edit_content.
  expect(await posted(details)).toEqual({ model_number: "DC-4MP-B" });
  await expect(specs(page).getByRole("textbox", { name: "Housing" })).toBeEnabled();
});

test("a role that may only look sees the values without Save", async ({ page }) => {
  await open(page, viewer);
  await expect(specs(page).getByRole("textbox", { name: "IR range" })).toBeDisabled();
  await expect(specs(page).getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(facts(page).getByRole("button", { name: "Save" })).toHaveCount(0);
});

test("keyboard: Tab reaches the fields in order and Enter saves", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await card.getByRole("combobox", { name: "Resolution" }).focus();
  await page.keyboard.press("Tab");
  await expect(card.getByRole("textbox", { name: "IR range" })).toBeFocused();
  await page.keyboard.type("35");
  await page.keyboard.press("Enter");
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(attributes)).toMatchObject({
    values: expect.arrayContaining([{ attribute_id: "attr_ir", value: 35 }]),
  });
});

test("after a 409, Load again shows the values someone else saved meanwhile", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await expect(card.getByRole("textbox", { name: "Housing" })).toBeVisible();
  await fakePost("/fake/product/touch");
  await fakePost("/fake/attribute", { id: "attr_housing", value: { value_text: "Steel" } });
  await card.getByRole("textbox", { name: "IR range" }).fill("50");
  await card.getByRole("button", { name: "Save" }).click();
  await card.getByRole("button", { name: "Load again" }).click();
  // Read from the API anew, not the copy from before: the next save keeps "Steel".
  await expect(card.getByRole("textbox", { name: "Housing" })).toHaveValue("Steel");
  await expect(card.getByRole("textbox", { name: "IR range" })).toHaveValue("30");
  // Nothing typed since: no Save until something changes.
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);
  await card.getByRole("textbox", { name: "IR range" }).fill("35");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(attributes)).toMatchObject({
    values: expect.arrayContaining([{ attribute_id: "attr_housing", value: "Steel" }]),
  });
});

test("values changed meanwhile (the product itself not): 409, nothing written over", async ({
  page,
}) => {
  await open(page);
  const card = specs(page);
  await expect(card.getByRole("textbox", { name: "Housing" })).toBeVisible();
  // Issue 2355: the save sends back the version it read; only the values moved on.
  await fakePost("/fake/attribute", { id: "attr_housing", value: { value_text: "Steel" } });
  await card.getByRole("textbox", { name: "IR range" }).fill("50");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(
    card.getByRole("status").filter({ hasText: "changed this meanwhile" }),
  ).toBeVisible();
  expect(await posted(attributes)).toMatchObject({ expected_version: expect.any(String) });
  const stored = (await (
    await fetch(`${fake}${attributes}`, { headers: { authorization: "Bearer x" } })
  ).json()) as {
    values: { attribute_id: string; value_text: string | null; value_number: number | null }[];
  };
  expect(stored.values.find((v) => v.attribute_id === "attr_housing")?.value_text).toBe("Steel");
  expect(stored.values.find((v) => v.attribute_id === "attr_ir")?.value_number).toBe(30);
  await card.getByRole("button", { name: "Load again" }).click();
  await expect(card.getByRole("textbox", { name: "Housing" })).toHaveValue("Steel");
  await card.getByRole("textbox", { name: "IR range" }).fill("50");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("a refused value of a field the card does not draw is named under the card", async ({
  page,
}) => {
  await fakePost("/fake/door-product");
  await open(page, owner);
  const card = specs(page);
  await expect(card.getByRole("textbox", { name: "Housing" })).toBeVisible();
  await fakePost("/fake/answer", {
    method: "POST",
    path: attributes,
    status: 400,
    body: { message: 'Attribute "door_part" (enum): "lock" is not one of bracket' },
  });
  await card.getByRole("textbox", { name: "Housing" }).fill("Metal");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Nothing was saved")).toBeVisible();
  await expect(card.getByText("stored for “Door part”", { exact: false })).toBeVisible();
  await expect(card.getByText("The shop refused this value.", { exact: false })).toHaveCount(0);
});

test("what is typed while a save runs is kept", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await fakePost("/fake/slow", { ms: 1500 });
  await card.getByRole("textbox", { name: "Housing" }).fill("Metal");
  await card.getByRole("button", { name: "Save" }).click();
  await card.getByRole("textbox", { name: "IR range" }).fill("45");
  await expect.poll(async () => JSON.stringify(await posted(attributes))).toContain("Metal");
  // The typing after Save is kept, and still to be saved: Save stays.
  await expect(card.getByRole("button", { name: "Save" })).toBeEnabled();
  await expect(card.getByRole("textbox", { name: "IR range" })).toHaveValue("45");
  await expect(card.getByRole("textbox", { name: "Housing" })).toHaveValue("Metal");
});

test("a spec row name with a colon is refused as typed, not split", async ({ page }) => {
  // Review of PR 2409: "Ratio 16:9" = "Yes" was stored as "Ratio 16" = "9: Yes". The shop's
  // schema allows no colon in a name, so it is named next to the rows and nothing is written.
  await open(page);
  const card = facts(page);
  await card.getByRole("button", { name: "Add row" }).click();
  await card.getByRole("textbox", { name: "Spec row 1 name" }).fill("Ratio 16:9");
  await card.getByRole("textbox", { name: "Spec row 1 value" }).fill("Yes");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(
    card.getByText(/^“Ratio 16:9”: write a name of up to 60 characters, without a colon/),
  ).toBeVisible();
  expect(await writes()).toEqual([]);
  await card.getByRole("textbox", { name: "Spec row 1 name" }).fill("Ratio 16-9");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(details)).toMatchObject({ key_specs: { "Ratio 16-9": "Yes" } });
});

test("saving the categories keeps what was typed in the specifications", async ({ page }) => {
  await open(page);
  const card = specs(page);
  await card.getByRole("textbox", { name: "IR range" }).fill("45");
  const cats = page.getByRole("region", { name: "Categories" });
  await cats.getByRole("combobox").fill("Networking");
  await page
    .getByRole("listbox", { name: "Search categories" })
    .getByRole("option", { name: "Networking" })
    .click();
  await cats.getByRole("combobox").press("Escape");
  await cats.getByRole("button", { name: "Save" }).click();
  await expect(cats.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(card.getByRole("textbox", { name: "IR range" })).toHaveValue("45");
  await expect(card.getByRole("button", { name: "Save" })).toBeVisible();
});
