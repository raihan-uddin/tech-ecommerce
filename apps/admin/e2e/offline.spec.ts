import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

// Issue 2446: with the connection down every save fails at once and says so, what was typed stays,
// and nothing is sent by itself once the connection is back (components/providers.tsx). The price,
// quantity price, sale, stock and Prices screen saves have theirs in their own specs.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const product = `/catalogue/products/${id}`;
const owner = {
  role: "owner",
  permissions: [
    "catalogue.view",
    "catalogue.edit",
    "catalogue.edit_content",
    "media.view",
    "media.edit",
    "prices.view",
    "prices.edit",
    "cost.view",
    "promotions.manage",
  ],
  hidden_menu: [],
};

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown = {}) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function open(page: Page, path: string) {
  await fakePost("/fake/me", owner);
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
  await page.goto(path);
}

/** Saves while the connection is down: `said` shows, and nothing is sent then or afterwards. */
async function failsOffline(page: Page, save: () => Promise<void>, said: Locator) {
  const writes = async () =>
    ((await (await fetch(`${fake}/log`)).json()) as string[]).filter((l) =>
      // The campaign's live preview is a POST that only reads.
      /^(POST|DELETE) \/admin\/(?!price-campaigns\/preview)/.test(l),
    ).length;
  const before = await writes();
  await page.context().setOffline(true);
  await save();
  await expect(said).toBeVisible();
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect(await writes()).toBe(before);
}

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** The sentence a card shows after a save the server never got. */
const down = (within: Locator) => within.getByText("The shop's server does not answer");
const saveIn = (c: Locator) => () => c.getByRole("button", { name: "Save", exact: true }).click();
const saved = (c: Locator) => c.getByRole("status").filter({ hasText: "Saved" });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("name, Bangla and search texts", async ({ page }) => {
  await open(page, product);
  for (const [card, field, typed] of [
    ["Basics", "Name", "Dome Camera 4MP Pro"],
    ["বাংলা version", "Name in Bangla", "নাম"],
    ["Search appearance (SEO)", "Search title (English)", "Acme dome"],
    ["Model, warranty and key specs", "Model number", "DC-9"],
  ] as const) {
    const c = page.getByRole("region", { name: card });
    const box = c.getByLabel(field, { exact: true });
    await box.fill(typed);
    await failsOffline(page, saveIn(c), down(c));
    await expect(box).toHaveValue(typed);
    await saveIn(c)();
    await expect(saved(c)).toBeVisible();
  }
});

test("specifications and advanced SEO", async ({ page }) => {
  await open(page, product);
  const specs = region(page, "Specifications");
  await specs.getByRole("textbox", { name: "Housing" }).fill("Metal");
  await failsOffline(page, saveIn(specs), down(specs));
  await expect(specs.getByRole("textbox", { name: "Housing" })).toHaveValue("Metal");

  const seo = region(page, "Advanced SEO");
  const feed = seo.getByRole("switch", { name: "List in Google Merchant Center and Meta" });
  await feed.click();
  await failsOffline(page, saveIn(seo), down(seo));
  await expect(feed).not.toBeChecked();
});

test("brand, categories and status", async ({ page }) => {
  await open(page, product);
  const brand = region(page, "Brand");
  await brand.getByRole("combobox").fill("bolt");
  await page.getByRole("option", { name: "Bolt Networks" }).click();
  await failsOffline(page, saveIn(brand), down(brand));
  await expect(brand.getByRole("combobox")).toHaveValue("Bolt Networks");

  const categories = region(page, "Categories");
  await categories.getByRole("combobox").fill("netw");
  await page.getByRole("option", { name: "Networking" }).first().click();
  await categories.getByRole("combobox").press("Escape");
  await failsOffline(page, saveIn(categories), down(categories));
  await expect(categories.getByRole("button", { name: "Remove Networking" })).toBeVisible();

  const status = region(page, "Status");
  await status.getByRole("radio", { name: "Published" }).check();
  await failsOffline(page, saveIn(status), down(status));
  await expect(status.getByRole("radio", { name: "Published" })).toBeChecked();
});

test("photos: the order, the library and an upload", async ({ page }) => {
  await open(page, product);
  const photos = region(page, "Photos");
  const pick = photos.getByRole("button", { name: "Pick from library" });
  await pick.click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  const add = () => dialog.getByRole("button", { name: "Add to this product" }).click();
  await failsOffline(page, add, down(dialog));
  await expect(dialog.getByRole("checkbox", { name: "dome-box.png" })).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).last().click();

  const chooser = page.waitForEvent("filechooser");
  await photos.getByRole("button", { name: "+ Drop or choose photos" }).click();
  const files = await chooser;
  const file = { name: "a.png", mimeType: "image/png", buffer: Buffer.from("89504e47", "hex") };
  const retry = photos.getByRole("button", { name: /Retry/ });
  await failsOffline(page, () => files.setFiles([file]), retry);
  await photos.getByRole("button", { name: /Remove a\.png|Dismiss/ }).click();

  await photos.getByRole("button", { name: "Move photo 2 left" }).click();
  const order = () => photos.getByRole("button", { name: "Save photos" }).click();
  await failsOffline(page, order, down(photos));
  await expect(photos.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("data checks: flag and mark as checked", async ({ page }) => {
  await open(page, product);
  await page.getByRole("button", { name: "Flag for check" }).click();
  const form = region(page, "Flag for check");
  await form.getByRole("button", { name: "Other" }).click();
  await form.getByLabel("Note").fill("please look");
  const flag = () => form.getByRole("button", { name: "Flag for check" }).click();
  await failsOffline(page, flag, down(form));
  await expect(form.getByLabel("Note")).toHaveValue("please look");

  const open_check = { product_id: id, reasons: ["other"], status: "open", note: null };
  await fakePost("/fake/check", { check: open_check, twins: [] });
  await page.reload();
  const banner = page.getByRole("region", { name: "Needs a check" });
  await expect(banner).toBeVisible();
  await failsOffline(
    page,
    () => banner.getByRole("button", { name: "Mark as checked" }).click(),
    down(banner),
  );
});

test("new product: create, and a brand added from its picker", async ({ page }) => {
  await open(page, "/catalogue/products/new");
  await page.getByLabel("Name").fill("Nova Thermal 2MP");
  await page.getByLabel("SKU").fill("NV-T2");
  await page.getByLabel("Cash price (Tk)").fill("9000");
  await page.getByRole("combobox", { name: "Category" }).fill("Dome");
  await page.getByRole("option", { name: /^Security › Cameras › Dome/ }).click();
  await page.getByRole("combobox", { name: "Brand" }).fill("Nova Optics");
  await page.getByRole("option", { name: "Create “Nova Optics”" }).click();
  await failsOffline(
    page,
    () => page.getByRole("dialog").getByRole("button", { name: "Add brand" }).click(),
    page.getByText("It could not be added. Try again, or choose one from the list."),
  );
  await page.getByRole("combobox", { name: "Brand" }).fill("Acme");
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await failsOffline(
    page,
    () => page.getByRole("button", { name: "Create as draft" }).click(),
    page.getByRole("alert").filter({ hasText: "The shop's server does not answer" }),
  );
  await expect(page.getByLabel("Name")).toHaveValue("Nova Thermal 2MP");
  await expect(page.getByLabel("Cash price (Tk)")).toHaveValue("9000");
});

test("promotions: a campaign and a coupon", async ({ page }) => {
  await open(page, "/promotions/campaigns/new");
  await page.getByRole("textbox", { name: "Name" }).fill("Acme week");
  await page.getByRole("combobox", { name: "Brands" }).click();
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await expect(page.getByText("1 product on sale")).toBeVisible();
  await page.getByRole("button", { name: "Save campaign" }).click();
  await failsOffline(
    page,
    () => page.getByRole("dialog").getByRole("button", { name: "Save" }).click(),
    page.getByRole("alert").filter({ hasText: /could not be saved|not saved/i }),
  );
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Acme week");

  await open(page, "/promotions/coupons/new");
  await page.getByRole("textbox", { name: "Code" }).fill("EID10");
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await failsOffline(
    page,
    () => page.getByRole("button", { name: "Save coupon" }).click(),
    page.getByRole("alert").filter({ hasText: /could not be saved|not saved/i }),
  );
  await expect(page.getByRole("textbox", { name: "Code" })).toHaveValue("EID10");
});

test("a saved campaign and a saved coupon keep what was typed after the connection is back", async ({
  page,
}) => {
  for (const [path, api, field, typed, button] of [
    ["campaigns", "price-lists", "Name", "Typed name", "Save campaign"],
    ["coupons", "promotions", "Code", "TYPED20", "Save coupon"],
  ] as const) {
    const saved =
      path === "campaigns"
        ? "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001"
        : "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
    await open(page, `/promotions/${path}/${saved}`);
    const box = page.getByRole("textbox", { name: field, exact: true });
    await box.fill(typed);
    // The connection is back, but the shop's server is still slow to answer.
    const answer = { method: "GET", path: `/admin/${api}/${saved}`, status: 503, body: {} };
    await page.context().setOffline(true);
    await fakePost("/fake/answer", answer);
    await page.context().setOffline(false);
    await page.waitForTimeout(500);
    await expect(box).toHaveValue(typed);
    await expect(page.getByRole("button", { name: button })).toBeVisible();
  }
});

test("the products list: bulk publish and draft", async ({ page }) => {
  await open(page, "/catalogue?q=acme");
  const box = page.getByRole("checkbox", { name: "Select Acme Dome 4MP" });
  await box.check();
  await failsOffline(
    page,
    () => page.getByRole("button", { name: "Make draft" }).click(),
    page.getByText("No answer. Check the list, then try again."),
  );
  await expect(box).toBeChecked();
});

// The list, the editor, the browser's Back, and the editor again: it must not show the copy it
// remembers and then put the second read (or its failure) in the place of what was typed.
for (const [kind, saved, api, field, newer] of [
  ["campaigns", "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001", "price-lists", "Name", { title: "NEWER" }],
  ["coupons", "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001", "promotions", "Code", { code: "NEWER" }],
] as const) {
  const again = async (page: Page, answer: (r: Route) => Promise<void>) => {
    const row = page.locator(`a[href="/promotions/${kind}/${saved}"]`).first();
    await open(page, `/promotions?tab=${kind}`);
    await row.click();
    await expect(page.getByRole("textbox", { name: field, exact: true })).toBeVisible();
    await page.goBack();
    await expect(row).toBeVisible();
    await page.route(
      (u) => u.pathname.includes(saved) && !u.pathname.startsWith("/promotions"),
      async (r) => {
        await new Promise((done) => setTimeout(done, 700));
        await answer(r);
      },
    );
    await row.click();
  };

  test(`${kind} opened again after Back: the form waits for what the shop has now`, async ({
    page,
  }) => {
    let changed = false;
    await again(page, async (r) => {
      if (!changed) {
        changed = true;
        await fetch(`${fake}/admin/${api}/${saved}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token({ actor_id: "user_1" })}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(newer),
        });
      }
      await r.continue();
    });
    const box = page.getByRole("textbox", { name: field, exact: true });
    await expect(box).toBeVisible();
    expect(await box.inputValue()).toBe("NEWER");
    await box.fill("TYPED");
    await page.waitForTimeout(1500);
    await expect(box).toHaveValue("TYPED");
  });

  test(`${kind} opened again after Back: a failed read shows no form to type in`, async ({
    page,
  }) => {
    await again(page, (r) => r.fulfill({ status: 503, json: {} }));
    // Never a form first: what would be typed in it would be lost.
    const seen = page.getByRole("textbox", { name: field, exact: true });
    const failed = page.getByText("The shop's server does not answer");
    await expect(seen.or(failed).first()).toBeVisible();
    expect(await failed.isVisible()).toBe(true);
  });
}

test("new product: lists that fail when read again leave the form as it is", async ({ page }) => {
  await open(page, "/catalogue/products/new");
  const name = page.getByLabel("Name");
  await name.fill("Nova Thermal 2MP");
  for (const list of ["brands", "product-categories"]) {
    await page.context().setOffline(true);
    await fakePost("/fake/answer", {
      method: "GET",
      path: `/admin/${list}`,
      status: 503,
      body: {},
    });
    await page.context().setOffline(false);
    await page.waitForTimeout(500);
    await expect(name).toHaveValue("Nova Thermal 2MP");
  }
});

test("new product opened again: a list read anew and failing later leaves the form", async ({
  page,
}) => {
  await open(page, "/catalogue");
  // By the palette: the page is not loaded anew, so the lists are still known the second time.
  const listRead = async () => {
    await expect(page.getByRole("link", { name: "Acme Dome 4MP" }).first()).toBeVisible();
    await page.waitForTimeout(500);
  };
  const jump = async () => {
    await page.keyboard.press("Control+k");
    await page
      .getByRole("dialog")
      .getByRole("option", { name: /Add product/ })
      .click();
  };
  await listRead();
  await jump();
  const name = page.getByLabel("Name");
  await expect(name).toBeVisible();
  await page.goBack();
  // The list reads brands too: the scripted answer below is for the form's own read.
  await listRead();
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/brands",
    status: 503,
    body: {},
    delayMs: 700,
  });
  await jump();
  await name.fill("Nova Thermal 2MP");
  await page.waitForTimeout(1200);
  await expect(name).toHaveValue("Nova Thermal 2MP");
});

test("new product: a brand or category that could not be added stays in its box", async ({
  page,
}) => {
  await open(page, "/catalogue/products/new");
  const failed = "It could not be added. Try again, or choose one from the list.";
  for (const [label, typed] of [
    ["Brand", "Nova Optics"],
    ["Category", "Thermal things"],
  ] as const) {
    const box = page.getByRole("combobox", { name: label });
    const add = async () => {
      await page.getByRole("option", { name: `Create “${typed}”` }).click();
      if (label === "Brand") {
        await page.getByRole("dialog").getByRole("button", { name: "Add brand" }).click();
      }
    };
    await box.fill(typed);
    await failsOffline(page, add, page.getByText(failed));
    await expect(box).toHaveValue(typed);
    // Leaving the box keeps it; going back in offers to add it again.
    await page.getByLabel("SKU").click();
    await expect(box).toHaveValue(typed);
    await box.click();
    await add();
    await expect(page.getByText(new RegExp(`${typed}” added`))).toBeVisible();
    await expect(box).toHaveValue(typed);
    await expect(page.getByText(failed)).toHaveCount(0);
  }

  // Typing something else, or choosing one from the list, ends the failure.
  const brand = page.getByRole("combobox", { name: "Brand" });
  await brand.fill("Other Optics");
  await page.getByRole("option", { name: "Create “Other Optics”" }).click();
  await failsOffline(
    page,
    () => page.getByRole("dialog").getByRole("button", { name: "Add brand" }).click(),
    page.getByText(failed),
  );
  await brand.fill("Acme");
  await expect(page.getByText(failed)).toHaveCount(0);
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await expect(brand).toHaveValue("Acme Vision");
});

test("new product: a brand or category that could not be added is never replaced by the one before", async ({
  page,
}) => {
  const failed = page.getByText("It could not be added. Try again, or choose one from the list.");
  const created = async () =>
    ((await (await fetch(`${fake}/log`)).json()) as string[]).filter(
      (l) => l === "POST /admin/products",
    ).length;
  for (const [label, chosen, typed] of [
    ["Brand", "Acme Vision", "Nova Optics"],
    ["Category", "Networking", "Thermal things"],
  ] as const) {
    await open(page, "/catalogue/products/new");
    const box = page.getByRole("combobox", { name: label });
    const sku = page.getByLabel("SKU");
    await page.getByLabel("Name").fill("Dome camera 4 MP");
    await sku.fill(`DOME-${label}`);
    await page.getByRole("radio", { name: "Call for price" }).check();
    for (const [name, pick] of [
      ["Brand", "Acme Vision"],
      ["Category", "Networking"],
    ] as const) {
      await page.getByRole("combobox", { name }).fill(pick);
      await page.getByRole("option", { name: pick }).click();
    }
    await box.fill(typed);
    await failsOffline(
      page,
      async () => {
        await page.getByRole("option", { name: `Create “${typed}”` }).click();
        if (label === "Brand") {
          await page.getByRole("dialog").getByRole("button", { name: "Add brand" }).click();
        }
      },
      failed,
    );

    // By the button and by Enter in another field: the box gets the focus, nothing is created.
    const before = await created();
    for (const send of [
      () => page.getByRole("button", { name: "Create as draft" }).click(),
      () => sku.press("Enter"),
      () => box.press("Enter"),
    ]) {
      await send();
      await expect(box).toBeFocused();
      await expect(failed).toBeVisible();
      await expect(box).toHaveValue(typed);
    }
    await page.waitForTimeout(300);
    expect(await created()).toBe(before);

    // Chosen from the list again: it creates.
    await box.fill(chosen);
    await page.getByRole("option", { name: chosen }).click();
    await expect(box).toHaveValue(chosen);
    await page.getByRole("button", { name: "Create as draft" }).click();
    await expect.poll(created).toBe(before + 1);
  }
});
