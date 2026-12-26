import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Tap targets (issue 761) at 390 px on the mock Store API (E2E_MOCK=1): every link, button and
// field a shopper can tap is at least 44 × 44 px (WCAG 2.5.5), hit areas do not overlap, and the
// footer's stacked links keep 8 px between them. EN and /bn. Links inside a sentence are exempt
// (WCAG's inline exception).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");
test.skip(({ isMobile }) => !isMobile, "phones only");

const MIN = 44;
const FOOTER_GAP = 8;
const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (matches the 10+ characters with a digit rule). */
const PASSWORD = `camera-${"pass"}1`;
const PK = { "x-publishable-api-key": process.env.MEDUSA_PUBLISHABLE_KEY ?? "pk_mock" };

type Box = {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  footer: boolean;
  /** Its fixed or sticky bar (0: none): a bar floats over the page, so only boxes in one layer compare. */
  layer: number;
  /** A tap at the edge of the hit area lands on something else (clipped or covered). */
  blocked: boolean;
};

/** Hit boxes (page coordinates) of the visible controls under `root`. */
function boxes(root: Locator): Promise<Box[]> {
  return root.evaluate((el, min) => {
    const controls =
      'a[href], button, summary, select, textarea, input:not([type="hidden"]), [role="tab"]';
    /** The element's box, grown by an absolutely positioned ::after (`tap-target`, a card's stretched link). */
    const hitBox = (t: Element) => {
      const r = t.getBoundingClientRect();
      const box = { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom, grown: false };
      const after = getComputedStyle(t, "::after");
      if (after.content === "none" || after.position !== "absolute") return box;
      let block: Element | null = t;
      while (block && getComputedStyle(block).position === "static") block = block.parentElement;
      const b = (block ?? document.documentElement).getBoundingClientRect();
      const px = (v: string) => parseFloat(v) || 0;
      box.x0 = Math.min(box.x0, b.left + px(after.left));
      box.y0 = Math.min(box.y0, b.top + px(after.top));
      box.x1 = Math.max(box.x1, b.right - px(after.right));
      box.y1 = Math.max(box.y1, b.bottom - px(after.bottom));
      box.grown = true;
      return box;
    };
    const layers: Element[] = [];
    const out: Box[] = [];
    for (const c of el.querySelectorAll<HTMLElement>(controls)) {
      if (!c.checkVisibility({ visibilityProperty: true }) || c.matches(":disabled")) continue;
      // A checkbox or radio is tapped through its label.
      const target =
        (c.matches('input[type="checkbox"], input[type="radio"]') &&
          (c.closest("label") ?? (c as HTMLInputElement).labels?.[0])) ||
        c;
      const r = target.getBoundingClientRect();
      // Screen-reader-only controls (1 px).
      if (r.width <= 1 || r.height <= 1) continue;
      // A link inside a sentence.
      const inline =
        c.matches("a") &&
        [...(c.parentElement?.childNodes ?? [])].some(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
        );
      if (inline) continue;
      let box = hitBox(target);
      let blocked = false;
      if (box.grown) {
        // The area outside the control only counts where a tap really reaches the control.
        // That also scrolls a row that scrolls sideways (the product tabs on a phone), so the
        // row is put back afterwards: every box is measured in the same layout.
        const rows: [Element, number][] = [];
        for (let p = target.parentElement; p; p = p.parentElement) rows.push([p, p.scrollLeft]);
        target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        box = hitBox(target);
        const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
        const [dx, dy] = [
          Math.min(box.x1 - box.x0, min) / 2 - 1,
          Math.min(box.y1 - box.y0, min) / 2 - 1,
        ];
        blocked = [
          [cx - dx, cy],
          [cx + dx, cy],
          [cx, cy - dy],
          [cx, cy + dy],
        ].some(([x, y]) => !target.contains(document.elementFromPoint(x!, y!)));
        for (const [p, left] of rows) p.scrollLeft = left;
        box = hitBox(target);
      }
      const text =
        c.getAttribute("aria-label") ?? (c.textContent?.trim() || c.querySelector("img")?.alt);
      out.push({
        name: `${c.tagName.toLowerCase()} "${(text ?? "").slice(0, 40)}"`,
        x: box.x0 + scrollX,
        y: box.y0 + scrollY,
        w: box.x1 - box.x0,
        h: box.y1 - box.y0,
        footer: !!c.closest("footer"),
        layer: (() => {
          for (let p: Element | null = c; p; p = p.parentElement) {
            if (!["fixed", "sticky"].includes(getComputedStyle(p).position)) continue;
            if (!layers.includes(p)) layers.push(p);
            return layers.indexOf(p) + 1;
          }
          return 0;
        })(),
        blocked,
      });
    }
    return out;
  }, MIN);
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The problems on what is shown now; `[]` is a pass. */
async function problems(root: Locator): Promise<string[]> {
  const all = await boxes(root);
  expect(all.length).toBeGreaterThan(0);
  const out = all
    // Half a pixel for sub-pixel layout.
    .filter((b) => b.w < MIN - 0.5 || b.h < MIN - 0.5)
    .map((b) => `${b.name}: ${round(b.w)} × ${round(b.h)}`)
    .concat(all.filter((b) => b.blocked).map((b) => `${b.name}: hit area clipped or covered`));
  // One control per label: a checkbox and its label are the same box.
  const unique = all.filter(
    (b, i) => all.findIndex((o) => o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h) === i,
  );
  for (const [i, a] of unique.entries()) {
    for (const b of unique.slice(i + 1)) {
      if (a.layer !== b.layer) continue;
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (overlapX > 0.5 && overlapY > 0.5) {
        // A control inside another (a card's link around its button) is one target, not two.
        const inside = (p: Box, q: Box) =>
          p.x >= q.x - 0.5 &&
          p.y >= q.y - 0.5 &&
          p.x + p.w <= q.x + q.w + 0.5 &&
          p.y + p.h <= q.y + q.h + 0.5;
        if (!inside(a, b) && !inside(b, a)) out.push(`${a.name} overlaps ${b.name}`);
      } else if (a.footer && b.footer && overlapX > 0.5 && overlapY > -FOOTER_GAP + 0.5) {
        out.push(`${a.name} is ${round(-overlapY)} px from ${b.name}`);
      }
    }
  }
  return out;
}

/** Problems per page or overlay; `{}` is a pass. */
type Found = Record<string, string[]>;
async function check(found: Found, page: Page, root = page.locator("body"), what = "") {
  const list = await problems(root);
  if (list.length) found[`${new URL(page.url()).pathname}${what}`] = list;
}

/** Sign in as a new customer with one saved address and one order. */
async function signedIn(page: Page, request: APIRequestContext) {
  const phone = `016${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const post = async (path: string, data: object = {}, token?: string) =>
    (await (
      await request.post(`${MOCK}${path}`, {
        data,
        headers: { ...PK, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      })
    ).json()) as Record<string, { id: string }> & { token: string };
  const provider = "/auth/customer/phonepass";
  const registration = await post(`${provider}/register`, { phone, password: PASSWORD });
  await post("/store/customers", { first_name: "Karim", last_name: "Ahmed" }, registration.token);
  const { token } = await post(provider, { identifier: phone, password: PASSWORD });
  const address = {
    first_name: "Karim Ahmed",
    phone,
    address_1: "House 12, Road 4",
    address_2: "Mirpur",
    city: "Dhaka",
    province: "Dhaka",
    country_code: "bd",
  };
  await post("/store/customers/me/addresses", address, token);
  const { cart } = await post("/store/carts");
  const base = `/store/carts/${cart!.id}`;
  await post(`${base}/line-items`, { variant_id: "variant_2", quantity: 1 });
  await post(`${base}/customer`, {}, token);
  // From here on the cart is the customer's: only they may go on with it.
  await post(base, { shipping_address: address, metadata: { locale: "en" } }, token);
  await post(`${base}/shipping-methods`, { option_id: "so_dhaka" }, token);
  const { payment_collection } = await post(
    "/store/payment-collections",
    { cart_id: cart!.id },
    token,
  );
  await post(
    `/store/payment-collections/${payment_collection!.id}/payment-sessions`,
    { provider_id: "pp_system_default" },
    token,
  );
  const { order } = await post(`${base}/complete`, {}, token);

  await page.goto("/account/login?next=/account");
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/account");
  return order!.id;
}

for (const prefix of ["", "/bn"]) {
  const at = prefix || "/";

  test(`browsing pages (${at})`, async ({ page }) => {
    const found: Found = {};
    for (const path of [
      "/",
      "/cctv-camera",
      "/cctv-camera/ip-camera",
      "/brand/dahua",
      "/brands",
      "/search?q=camera",
      "/uniview-ipc2101-3mp",
      "/dahua-ipc2100-2mp",
      // Every content card (issue 904): the call, compare, spec sheet and showroom links.
      "/imou-ipc2114-4mp",
      "/delivery",
      "/contact",
      "/stores",
      "/stores/dhaka",
      "/about",
      "/help",
      "/faq",
      "/track-order",
      "/cart",
      "/no-such-page",
      "/account/login",
      "/account/register",
      "/account/forgot-password",
    ]) {
      await page.goto(prefix + path);
      await check(found, page);
    }
    expect(found).toEqual({});
  });

  test(`menu drawer (${at})`, async ({ page }) => {
    const found: Found = {};
    await page.goto(prefix || "/");
    await page.locator("header button[aria-haspopup=dialog]").click();
    const menu = page.locator("dialog#mobile-menu");
    await menu.locator("summary").first().click();
    await check(found, page, menu, " menu");
    expect(found).toEqual({});
  });

  test(`notify me dialog (${at})`, async ({ page }) => {
    const found: Found = {};
    await page.goto(`${prefix}/dahua-ipc2100-2mp`);
    // The first one on show: the bulk price box (desktop only) comes first in the HTML.
    await page.locator("main button[aria-haspopup=dialog]:visible").first().click();
    await check(found, page, page.getByRole("dialog"), " notify me");
    expect(found).toEqual({});
  });

  test(`filter sheet (${at})`, async ({ page }) => {
    // With Meilisearch (E2E_MEILI=1, as facets.spec.ts) the sheet also lists the facet groups.
    const found: Found = {};
    await page.goto(`${prefix}/cctv-camera/ip-camera?in_stock=1`);
    await check(found, page);
    // The first one on show: the bulk price box (desktop only) comes first in the HTML.
    await page.locator("main button[aria-haspopup=dialog]:visible").first().click();
    await check(found, page, page.getByRole("dialog"), " filters");
    expect(found).toEqual({});
  });

  test(`cart drawer, cart and checkout (${at})`, async ({ page }) => {
    const drawer = await addFromProductPage(
      page,
      `${prefix}/hikvision-ipc2102-4mp`,
      true,
      prefix ? "কার্টে যোগ করুন" : "Add to Cart",
    );
    const found: Found = {};
    await check(found, page, drawer, " cart drawer");
    await page.goto(`${prefix}/cart`);
    await check(found, page);
    await page.goto(`${prefix}/checkout`);
    await check(found, page);
    expect(found).toEqual({});
  });

  test(`account area (${at})`, async ({ page, request }) => {
    const order = await signedIn(page, request);
    const found: Found = {};
    for (const path of ["", "/orders", `/orders/${order}`, "/addresses", "/profile"]) {
      await page.goto(`${prefix}/account${path}`);
      await check(found, page);
    }
    expect(found).toEqual({});
  });
}
