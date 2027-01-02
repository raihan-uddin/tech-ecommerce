import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Our changes to Medusa's dashboard (`patches/@medusajs__dashboard@*.patch`) are still in the
 * installed copy. A Medusa upgrade needs a new patch file: a part left out of it fails here.
 */
const dist = dirname(require.resolve("@medusajs/dashboard"));
const files = readdirSync(dist).filter((f) => /\.m?js$/.test(f));
const read = (file: string) => readFileSync(join(dist, file), "utf8");
const app = read("app.js"); // everything in one file, for `require`

/** Each page that begins a change of an order, and how its form confirms it. */
const PAGES = {
  "order-create-return": "confirmReturnRequest",
  "order-receive-return": "confirmReturnReceive",
  "order-create-exchange": "confirmExchangeRequest",
  "order-create-claim": "confirmClaimRequest",
  "order-create-edit": "requestOrderEdit",
};

/** The forms that cancel their change while the page is still open. The others do it later. */
const CANCELS = {
  "order-create-return": "cancelReturnRequest",
  "order-receive-return": "cancelReceiveReturn",
  "order-create-edit": "cancelOrderEditRequest",
};

describe("after a confirmed or cancelled change the page may not begin another one (issue 1941)", () => {
  const confirmed = (confirm: string) =>
    new RegExp(
      `await ${confirm}\\([\\s\\S]{0,300}?// technova patch \\(issue 1941\\)[^\\n]*\\n\\s*CHANGE_ENDED\\d? = true;\\n`,
    );
  const refuses = /if \(CHANGE_ENDED\d? \|\| IS_REQUEST_RUNNING\d? \|\| !preview/g;
  const reset = /useEffect\d*\)?\(\(\) => \{\s*CHANGE_ENDED\d? = false;\s*\}, \[\]\);/g;

  it.each(Object.entries(PAGES))("%s", (page, confirm) => {
    const [file, ...more] = files.filter((f) => f.startsWith(`${page}-`) && f.endsWith(".mjs"));
    expect(more).toEqual([]);
    const code = read(file!);
    expect(code).toMatch(confirmed(confirm));
    expect(code.match(refuses)).toHaveLength(1);
    expect(code.match(reset)).toHaveLength(1);
    expect(app).toMatch(confirmed(confirm));
  });

  it.each(Object.entries(CANCELS))("%s, closed without confirming", (page, cancel) => {
    const closed = new RegExp(`CHANGE_ENDED\\d? = true;\\n\\s*(?:await )?${cancel}\\(`);
    expect(read(files.find((f) => f.startsWith(`${page}-`) && f.endsWith(".mjs"))!)).toMatch(
      closed,
    );
    expect(app).toMatch(closed);
  });

  it.each(Object.entries(CANCELS))("%s asks before it cancels", (page, cancel) => {
    // Since Medusa 2.25 the return form cancels only when its page is gone, so it asks first itself.
    const asks =
      page === "order-create-return"
        ? /shouldCancelOnUnmount\.current = !isSubmitSuccessful;/
        : new RegExp(
            `if \\(isSubmitSuccessful === undefined && form\\.formState\\.isDirty\\) return;\\n[\\s\\S]{0,300}?${cancel}\\(`,
          );
    expect(read(files.find((f) => f.startsWith(`${page}-`) && f.endsWith(".mjs"))!)).toMatch(asks);
    expect(app).toMatch(asks);
  });

  it("no other page begins a change this way", () => {
    const begins = files.filter(
      (f) => f.endsWith(".mjs") && read(f).includes("IS_REQUEST_RUNNING"),
    );
    expect(begins).toHaveLength(Object.keys(PAGES).length);
    expect(app.match(refuses)).toHaveLength(Object.keys(PAGES).length);
    expect(app.match(reset)).toHaveLength(Object.keys(PAGES).length);
  });
});

/** Only in the files the admin is built from: app.js is not used for these pages. */
describe("the invite and reset pages show the shop, not Medusa (issue 2137)", () => {
  const page = (name: string) =>
    read(files.find((f) => f.startsWith(`${name}-`) && f.endsWith(".mjs"))!);

  it("the invite page draws the sign-in widget, sends its token and says the server's reason", () => {
    const code = page("invite");
    expect(code.match(/getWidgets\("login\.before"\)/g)).toHaveLength(1);
    expect(code).not.toContain('t("invite.title")');
    expect(code).toContain("{ invite_token: token }");
    expect(code).toMatch(
      /error\.status === 400 \|\| error\.status === 429\)\) \{[\s\S]{0,90}message: error\.message/,
    );
    expect(code).toContain("readOnly: !isFirstRun && !!invite.email");
  });

  it("the reset page draws it in all its three views", () => {
    expect(page("reset-password").match(/getWidgets\("login\.before"\)/g)).toHaveLength(3);
  });

  it("Medusa's own copy of the invite link is gone: the one on Roles & staff is logged", () => {
    expect(page("user-invite")).toMatch(
      /if \(false\) \{\s*groups\.push\(\{\s*actions: \[[\s\S]{0,120}users\.copyInviteLink/,
    );
  });

  it("the English texts do not name Medusa and have the Bangla next to them", () => {
    const texts = files.filter((f) => f.endsWith(".mjs")).map(read);
    const all = (text: string) => texts.reduce((n, code) => n + code.split(text).length - 1, 0);
    expect(all("Get started with Medusa Admin right away.")).toBe(0);
    expect(all('successAction: "Sign in · লগইন"')).toBe(2); // en and en-GB
    expect(all('successfulReset: "Sign in now. / ')).toBe(2);
  });
});

it("logging out goes to the sign-in page (medusajs/medusa#17285)", () => {
  const patched =
    /await (?:logoutMutation|mutateAsync)\(void 0\); \/\* patched: medusajs\/medusa#17285/g;
  expect(app.match(patched)).toHaveLength(3); // the shortcut and both menus
});

it('the order page has no "Copy payment link" (issue 2097)', () => {
  // Medusa copies `/payment-collection/…` without the shop's address, and the shop has no such page.
  const drawn = /(\w+) && \/\* @__PURE__ \*\/ [^\n]*\(\n\s*CopyPaymentLink,/g;
  const page = files.filter((f) => f.endsWith(".mjs") && read(f).includes("CopyPaymentLink,"));
  expect(page).toHaveLength(1);
  for (const code of [app, read(page[0]!)]) {
    expect([...code.matchAll(drawn)].map((m) => m[1])).toEqual(["false"]);
  }
});

describe('"Send notification" shows only where an email goes out (issue 2089)', () => {
  // Each switch of the installed copy, and whether our patch hides it.
  const drawn =
    /\n([^\n]*)"div", \{ className: "[^"\n]*", children: [^\n]*\(\n\s*Form\.Field,\n\s*\{\n\s*control: form\.control,\n\s*name: "send_notification",/g;
  const hidden = (code: string) =>
    [...code.matchAll(drawn)].map(
      (m) => m[1]!.includes("(issue 2089)") && m[1]!.includes("false && "),
    );

  it.each([
    ["order-create-return", true],
    ["order-receive-return", true],
    ["order-create-claim", true],
    ["order-create-exchange", true],
    ["order-create-fulfillment", true],
    ["order-create-shipment", false],
    ["order-create-edit", false],
  ])("%s: hidden %s", (page, hide) => {
    const [file, ...more] = files.filter((f) => f.startsWith(`${page}-`) && f.endsWith(".mjs"));
    expect(more).toEqual([]);
    expect(hidden(read(file!))).toEqual([hide]);
  });

  it("packing says so to the server too; it began at the order's setting", () => {
    const starts = /send_notification: (.*?)(?:,|$)/gm;
    const page = files.find((f) => f.startsWith("order-create-fulfillment-") && f.endsWith(".mjs"));
    const off = "false // technova patch (issue 2089): no email goes out for this";
    const own = (code: string) => [...code.matchAll(starts)].map((m) => m[1]);
    expect(own(read(page!))).toContain(off);
    expect(own(app).filter((v) => v === off)).toHaveLength(1);
  });

  it("the same in the one-file copy", () => {
    const all = hidden(app);
    expect(all).toHaveLength(7);
    expect(all.filter(Boolean)).toHaveLength(5);
  });
});

describe("a .before widget stays at the top of its section (issue 2331)", () => {
  // Found by content, not by chunk name: a Medusa upgrade renames the chunks.
  const having = (text: string) => files.filter((f) => read(f).includes(text));

  it("every copy of the layout composer places widgets with placeWidgetEntry", () => {
    const composers = having("Object.entries(naturalWidgets)");
    expect(composers).toEqual(expect.arrayContaining(["app.js", "components.js"]));
    expect(composers.filter((f) => f.endsWith(".mjs"))).toHaveLength(1); // chunk-JCUTJ2WQ.mjs in 2.25.5
    for (const file of composers) {
      const code = read(file);
      expect(code.match(/function placeWidgetEntry\(entries, placement, entry\) \{/g)).toHaveLength(
        1,
      );
      expect(code).toContain("placeWidgetEntry(rawEntries, w.placement, {");
      expect(code).not.toMatch(/rawEntries\.push\(\{\s*widgetId: w\.widgetId/);
    }
  });

  it("getWidgetsForSections keeps each widget's placement", () => {
    const sections = having("widgetId: `widget:${sourceId}`");
    expect(sections).toContain("app.js");
    expect(sections.filter((f) => f.endsWith(".mjs"))).toHaveLength(1); // chunk-Z7I64UFZ.mjs in 2.25.5
    for (const file of sections) {
      const code = read(file);
      expect(code).toContain(
        'const placement = /(^|\\.)before$/.test(zone.slice(route.length + 1)) ? "before" : "after";',
      );
      expect(code).toMatch(/widgetId: `widget:\$\{sourceId\}`,\n\s*placement\n/);
    }
  });
});

describe("a save of a product's photos says which ones the person saw (issue 2482)", () => {
  const code = files.filter((f) => f.endsWith(".mjs")).map((f) => ({ f, code: read(f) }));

  it("the save sends the version, and only with photos", () => {
    const hooks = code.filter((c) => c.code.includes("var useUpdateProduct = "));
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!.code).toMatch(
      /var useUpdateProduct = [\s\S]{0,300}sdk\.admin\.product\.update\(id, await withPhotoVersion\(payload\), \{/,
    );
    expect(hooks[0]!.code).toContain("if (!photosSeen) return payload;");
  });

  it("every save of a whole photo list does, also one that a new Medusa version adds", () => {
    const sends =
      /await mutateAsync\d*\(\s*\{\s*images: (?:(?!await )[\s\S]){0,300}?\}(?:,\s|\);)/g;
    const found = code.flatMap(({ f, code: c }) =>
      // The product pages only: a category or a variant sends what it adds and removes.
      (c.includes("useUpdateProduct(") ? [...c.matchAll(sends)] : []).map((m) => ({
        page: f.replace(/-[A-Z0-9]+\.mjs$/, ""),
        says: m[0].includes("photosSeen"),
      })),
    );
    expect(found).toEqual([
      { page: "product-detail", says: true },
      { page: "product-media", says: true },
      { page: "product-media", says: true },
    ]);
  });

  it("one save at a time: the next one needs the photos as read after the one before", () => {
    const of = (page: string) => code.find((c) => c.f.startsWith(`${page}-`))!.code;
    const hook = code.find((c) => c.code.includes("var useUpdateProduct = "))!.code;
    expect(hook).toMatch(
      /var useUpdateProduct = [^\n]+\n[^\n]+\n\s*mutationKey: \["save-product", id\],/,
    );
    expect(hook).toContain('useIsMutating({ mutationKey: ["save-product", id] }) > 0;');
    const media = of("product-media");
    expect(media).toContain("disabled: noMedia || isPending,");
    expect(media).toMatch(/if \(saving\.current\) return;\n\s*saving\.current = true;/);
    expect(media.match(/saving\.current = false;/g)).toHaveLength(2); // the upload and the save failed
    const detail = of("product-detail");
    expect(detail).toContain(
      "if (isPending || deleting.current || !Object.keys(selection).length) return;",
    );
    // Each product its own section; a photo ticked while a save runs stays ticked.
    expect(detail).toMatch(/jsx\d*\(ProductMediaSection, \{ product \}, product\.id\)/);
    expect(detail).toContain("filter(([id]) => !ids.includes(id))");
    expect(detail).toMatch(
      /useUpdateProduct\(product\.id, \{[^}]*onError: [^}]*id: "photos-refusal"/,
    );
    expect(detail).toContain('"aria-disabled": isPending || void 0,');
    for (const [page, toasts] of [
      ["product-media", 2],
      ["product-detail", 1],
    ] as const) {
      expect(of(page).match(/\{ id: "photos-refusal" \}/g)).toHaveLength(toasts);
    }
  });

  it("the form keeps the product it was opened with, and is opened with one just read", () => {
    const media = code.find((c) => c.f.startsWith("product-media-"))!.code;
    expect(media).toContain("const [photosSeen] = useState(product);");
    expect(media.match(/jsx\d*\(EditProductMediaForm,/g)).toHaveLength(1);
    expect(media).toMatch(/if \(started\) return [^\n]*jsx\d*\(EditProductMediaForm,/);
    expect(media).toMatch(/useProduct\(id, \{[\s\S]{0,300}?\}, \{\s*gcTime: 0 /);
  });
});
