import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { loadClient } from "../../src/lib/client";
import { loadNotifications } from "../../src/lib/notifications/gate";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const clients = loadAllClients();
const client = clients[0]!;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("shop settings (#367, #627)", () => {
      let store: { "x-publishable-api-key": string };
      let regionId: string;
      let settings: ShopSettingsModuleService;
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const getSetting = (key: string, headers: object) =>
        api.get(`/admin/settings/${key}`, opts(headers));
      const postSetting = (key: string, value: unknown, headers: object) =>
        api.post(`/admin/settings/${key}`, { value }, opts(headers));

      /** A cart in the BD region holding one new product priced `amount` BDT. */
      const cartWithItem = async (amount: number) => {
        const container = getContainer();
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: `VAT camera ${amount}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [
                  {
                    id: (await container.resolve(Modules.STORE).listStores({}))[0]!
                      .default_sales_channel_id!,
                  },
                ],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount }],
                  },
                ],
              },
            ],
          },
        });
        const cart = await api.post(
          "/store/carts",
          { region_id: regionId, shipping_address: { country_code: "bd" } },
          { headers: store },
        );
        const withItem = await api.post(
          `/store/carts/${cart.data.cart.id}/line-items`,
          { variant_id: result[0]!.variants[0]!.id, quantity: 1 },
          { headers: store },
        );
        return withItem.data.cart;
      };

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        await seedRoles(container);
        await seedSettings(container, client);
        settings = container.resolve(SHOP_SETTINGS_MODULE);
      });

      it("a stored `checkout` value of an older version does no harm: start, read and save work", async () => {
        const container = getContainer();
        const value = { cod_confirm_note: { en: "Old note", bn: "" } };
        await settings.createShopSettings([{ key: "checkout", value, updated_by: null }]);
        expect((await seedSettings(container, client)).created).toEqual([]);
        expect((await api.get("/store/settings/storefront", { headers: store })).status).toBe(200);

        const { headers } = await staffUser(container, "owner");
        const stock = { in_stock_min: 6, out_of_stock_listing: "last" };
        expect(
          (await api.post("/admin/settings/stock", { value: stock }, { headers })).status,
        ).toBe(200);
        expect(await settings.getSetting("stock")).toEqual(stock);
        const gone = await api.get("/admin/settings/checkout", {
          headers,
          validateStatus: () => true,
        });
        expect([gone.status, gone.data.message]).toEqual([400, "Unknown setting: checkout"]);
        // Left as it is, not deleted.
        expect(await settings.getSetting("checkout")).toEqual(value);
      });

      it.each(clients.map((c) => [c.id, c]))(
        "%s: seeded from client.json; re-seeding never overwrites",
        async (_id, c) => {
          const container = getContainer();
          await settings.deleteShopSettings((await settings.listShopSettings({})).map((s) => s.id));
          expect((await seedSettings(container, c)).created).toEqual([
            "business",
            "stock",
            "pricing",
            "demand",
            "tax",
            "order_alerts",
            "couriers",
            "theme",
            "payments",
            "seo",
            "robots",
            "seo_templates",
            "home_banners",
            "builder",
            "campaign_pages",
            "shop_by_need",
            "notifications",
            "quotations",
            "staff_login",
          ]);
          // Theme & Layout starts as the look the client was built with (issue 356).
          expect(await settings.getSetting("theme")).toEqual({
            palette: (c as unknown as { theme: { preset: string } }).theme.preset,
            hero: "a",
            // Layout switches start at today's look (#362, #363, #361).
            header: "v2",
            home_layout: "a",
            login: "c",
            heading_font: "inter",
            flags: {
              installation: (c as unknown as { features: { installation: boolean } }).features
                .installation,
              shopper_dark_mode: false,
              package_builder: (c as unknown as { features: { packageBuilder: boolean } }).features
                .packageBuilder,
              // Off until staff switch it on (issue 606).
              security_builder: false,
              // Store pickup starts on, as before the switch existed (#1434).
              store_pickup: true,
              // On by default (issues 1426, 1427).
              wishlist: true,
              compare: true,
              reviews: true,
              qna: true,
              // The Bangla site starts as client.json `features.bangla` (#1435).
              bangla_site: (c as unknown as { features: { bangla: boolean } }).features.bangla,
            },
          });
          const business = (await settings.getSetting("business")) as Record<string, unknown>;
          expect(business).toMatchObject({
            legal_name: c.legalName,
            hotline: (c.seed as unknown as { contact: { phone: string } }).contact.phone,
            highlights: [],
          });
          const [row] = await settings.listShopSettings({ key: "stock" });
          await settings.updateShopSettings({ id: row!.id, value: { in_stock_min: 9 } });
          expect((await seedSettings(container, c)).created).toEqual([]);
          // The module merges the saved value: the listing order seeded with it stays (issue 817).
          expect(await settings.getSetting("stock")).toMatchObject({ in_stock_min: 9 });
        },
      );

      it("store: GET /store/settings/business returns the business value", async () => {
        const res = await api.get("/store/settings/business", { headers: store });
        expect(res.data.business).toEqual(await settings.getSetting("business"));
      });

      it("store: GET /store/settings/storefront gives the delivery fees before a cart exists", async () => {
        const res = await api.get("/store/settings/storefront", { headers: store });
        const { delivery } = client.seed as {
          delivery: { insideDhaka: number; outsideDhaka: number };
        };
        expect(res.data).toEqual({
          storefront: {
            // Seeded blank: no verification tag (issue 526).
            seo_verification: { google: "", bing: "" },
            // Every crawler allowed until the shop blocks one (issue 520).
            robots: { blocked: [] },
            analytics: {
              ga4_measurement_id: null,
              meta_pixel_id: null,
              meta_server_events: false,
            },
            demand: { notify_me: true, product_requests: true },
            // Sold-out products after the rest until the shop changes it (issue 817).
            listing: { out_of_stock: "last" },
            tax: { vat_rate_pct: 0, prices_include_tax: true },
            theme: await settings.getSetting("theme"),
            // Seeded blank: every page uses its built-in title and description (issue 514).
            seo_templates: await settings.getSetting("seo_templates"),
            // Seeded {}: every banner list comes from client.json (issue 1081).
            home_banners: {},
            // Seeded with none (issue 244).
            campaign_pages: { campaigns: [] },
            // Seeded {}: the Shop by need tiles come from client.json (issue 1271).
            shop_by_need: {},
            delivery: {
              inside_dhaka: delivery.insideDhaka,
              outside_dhaka: delivery.outsideDhaka,
              pickup: 0,
              free_over: null,
            },
            // No gateway is switched on: the footer shows no online payment mark (issue 945).
            payment_marks: [],
            payment_gateway: null,
          },
        });
      });

      it("about: seeded blank, edited by the owner, audited, public on the store API (issue 945)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const business = (await getSetting("business", owner.headers)).data.value;
        expect(business.about).toEqual({ en: "", bn: "" });

        const about = { en: "CCTV and security shop.", bn: "সিসিটিভি ও নিরাপত্তার দোকান।" };
        expect((await postSetting("business", { ...business, about }, owner.headers)).status).toBe(
          200,
        );
        expect(
          (await api.get("/store/settings/business", { headers: store })).data.business.about,
        ).toEqual(about);
        const [entry] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.business.update" });
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ about: { en: "", bn: "" } }),
          after: expect.objectContaining({ about }),
        });

        const long = { en: "x".repeat(301), bn: "" };
        const bad = await postSetting("business", { ...business, about: long }, owner.headers);
        expect(bad.status).toBe(400);
        expect(bad.data.message).toMatch(/about/);
        const sales = await staffUser(getContainer(), "sales_showroom");
        expect((await postSetting("business", { ...business, about }, sales.headers)).status).toBe(
          403,
        );
      });

      it("about: settings saved before the field existed still load and save", async () => {
        const container = getContainer();
        const [row] = await settings.listShopSettings({ key: "business" });
        const old = { ...(row!.value as Record<string, unknown>) };
        delete old.about;
        // A new row: an update would merge the JSON and keep `about`.
        await settings.deleteShopSettings(row!.id);
        await settings.createShopSettings({ key: "business", value: old });

        const shop = (await api.get("/store/settings/business", { headers: store })).data.business;
        expect(shop.about).toBeUndefined();
        expect(shop.hotline).toBe(old.hotline);

        // Content & SEO still saves the highlights alone: the form sends the blank about text.
        const seo = await staffUser(container, "content_seo");
        const highlights = [{ en: "Official warranty", bn: "" }];
        const blank = { en: "", bn: "" };
        expect(
          (await postSetting("business", { ...old, about: blank, highlights }, seo.headers)).status,
        ).toBe(200);
        expect(
          (
            await postSetting(
              "business",
              { ...old, about: { en: "Ours", bn: "" }, highlights },
              seo.headers,
            )
          ).status,
        ).toBe(403);

        // An old value sent back as it was stored is saved with the blank text.
        const owner = await staffUser(container, "owner");
        expect((await postSetting("business", old, owner.headers)).status).toBe(200);
        expect(await settings.getSetting("business")).toMatchObject({ about: blank });
      });

      it("store: the GA4 id saved under Integrations reaches GET /store/settings/storefront (#549)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const saved = await api.post(
          "/admin/integrations/ga4",
          { values: { measurement_id: "G-TEST000001" } },
          opts(owner.headers),
        );
        expect(saved.status).toBe(200);
        const res = await api.get("/store/settings/storefront", { headers: store });
        expect(res.data.storefront.analytics).toEqual({
          ga4_measurement_id: "G-TEST000001",
          meta_pixel_id: null,
          meta_server_events: false,
        });
      });

      it("store: the Meta pixel id reaches the storefront, the token never does (issue 558)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const save = (values: Record<string, string>) =>
          api.post("/admin/integrations/meta", { values }, opts(owner.headers));
        expect((await save({ pixel_id: "123456789012345" })).status).toBe(200);
        const pixelOnly = await api.get("/store/settings/storefront", { headers: store });
        expect(pixelOnly.data.storefront.analytics).toMatchObject({
          meta_pixel_id: "123456789012345",
          meta_server_events: false,
        });

        const token = `EAAB${"t".repeat(120)}`;
        expect((await save({ access_token: token })).status).toBe(200);
        const res = await api.get("/store/settings/storefront", { headers: store });
        expect(res.data.storefront.analytics).toMatchObject({
          meta_pixel_id: "123456789012345",
          meta_server_events: true,
        });
        expect(JSON.stringify(res.data)).not.toContain(token);
      });

      it("admin: owner edits business (validated, audited); view/edit per matrix", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const accounts = await staffUser(container, "accounts");
        const sales = await staffUser(container, "sales_showroom");
        const business = (await getSetting("business", owner.headers)).data.value;

        const changed = { ...business, hotline: "01700-000000" };
        const ok = await postSetting("business", changed, owner.headers);
        expect(ok.status).toBe(200);
        expect(
          (await api.get("/store/settings/business", { headers: store })).data.business.hotline,
        ).toBe("01700-000000");

        const bad = await postSetting("business", { ...business, hotline: "12345" }, owner.headers);
        expect(bad.status).toBe(400);
        expect(bad.data.message).toMatch(/hotline/);
        // #760: a time that is not HH:MM is refused, never stored as "no time".
        const badTime = await postSetting(
          "business",
          {
            ...business,
            opening_hours: [{ day: "mon", open: "10am", close: "20:00", closed: false }],
          },
          owner.headers,
        );
        expect(badTime.status).toBe(400);
        expect(badTime.data.message).toMatch(/opening_hours/);
        // An open day needs both times (lead decision on #760).
        const oneTime = await postSetting(
          "business",
          {
            ...business,
            opening_hours: [{ day: "mon", open: null, close: "20:00", closed: false }],
          },
          owner.headers,
        );
        expect(oneTime.status).toBe(400);
        expect(oneTime.data.message).toMatch(/opening_hours.*open/s);
        expect((await postSetting("nope", {}, owner.headers)).status).toBe(400);
        expect((await postSetting("stock", undefined, owner.headers)).status).toBe(400);

        expect((await getSetting("business", accounts.headers)).status).toBe(200);
        expect((await postSetting("business", changed, accounts.headers)).status).toBe(403);
        expect((await getSetting("business", sales.headers)).status).toBe(403);

        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.business.update" });
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ hotline: business.hotline }),
          after: expect.objectContaining({ hotline: "01700-000000" }),
        });
      });

      it("admin: Content & SEO may change only the highlights", async () => {
        const seo = await staffUser(getContainer(), "content_seo");
        const business = (await getSetting("business", seo.headers)).data.value;
        const highlights = [{ en: "Official warranty", bn: "অফিসিয়াল ওয়ারেন্টি" }];
        expect(
          (await postSetting("business", { ...business, highlights }, seo.headers)).status,
        ).toBe(200);
        expect(
          ((await settings.getSetting("business")) as { highlights: unknown }).highlights,
        ).toEqual(highlights);
        expect(
          (
            await postSetting(
              "business",
              { ...business, highlights, hotline: "01700-000000" },
              seo.headers,
            )
          ).status,
        ).toBe(403);
        expect((await getSetting("stock", seo.headers)).status).toBe(403);
      });

      it("tax: Owner only; 7.5 % keeps the displayed price and shows the VAT part (#627)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        for (const role of ["accounts", "sales_showroom", "developer", "manager"]) {
          const user = await staffUser(container, role);
          expect([
            role,
            (await postSetting("tax", { vat_rate_pct: 5, prices_include_tax: true }, user.headers))
              .status,
          ]).toEqual([role, 403]);
        }
        const res = await postSetting(
          "tax",
          { vat_rate_pct: 7.5, prices_include_tax: true },
          owner.headers,
        );
        expect(res.status).toBe(200);
        const [rate] = await container.resolve(Modules.TAX).listTaxRates({ code: "vat" });
        expect(Number(rate!.rate)).toBe(7.5);

        const cart = await cartWithItem(1075);
        expect(cart.total).toBe(1075);
        expect(cart.tax_total).toBeCloseTo(75, 0);
      });

      it("tax: a rate with prices without VAT is refused; without a rate it can be saved (#2122)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const save = (vat_rate_pct: number, prices_include_tax: boolean) =>
          postSetting("tax", { vat_rate_pct, prices_include_tax }, owner.headers);
        const refused = await save(7.5, false);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain("VAT on top of the prices is not supported");
        expect(await settings.getSetting("tax")).toEqual({
          vat_rate_pct: 0,
          prices_include_tax: true,
        });

        // The region and currency preferences follow, and no amount changes without a rate.
        expect((await save(0, false)).status).toBe(200);
        const prefs = await container
          .resolve(Modules.PRICING)
          .listPricePreferences({ attribute: ["region_id", "currency_code"] });
        expect(prefs.filter((p) => p.value === regionId || p.value === "bdt")).toEqual([
          expect.objectContaining({ is_tax_inclusive: false }),
          expect.objectContaining({ is_tax_inclusive: false }),
        ]);
        const cart = await cartWithItem(1000);
        expect([cart.total, cart.tax_total]).toEqual([1000, 0]);

        // Such a shop can save everything else, and go on to prices with VAT included.
        const alerts = await postSetting("order_alerts", { emails: [] }, owner.headers);
        expect(alerts.status).toBe(200);
        expect((await save(7.5, true)).status).toBe(200);
      });

      it("fail-closed: if the audit entry cannot be written, the setting and the VAT rate stay", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("down"));
        const res = await postSetting(
          "tax",
          { vat_rate_pct: 15, prices_include_tax: true },
          owner.headers,
        );
        spy.mockRestore();
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(await settings.getSetting("tax")).toMatchObject({ vat_rate_pct: 0 });
        const [rate] = await container.resolve(Modules.TAX).listTaxRates({ code: "vat" });
        expect(Number(rate!.rate)).toBe(0);
      });

      it("order alerts: owner sets the recipient emails", async () => {
        const owner = await staffUser(getContainer(), "owner");
        expect(
          (await postSetting("order_alerts", { emails: ["orders@example.test"] }, owner.headers))
            .data,
        ).toEqual({ key: "order_alerts", value: { emails: ["orders@example.test"] } });
        expect(
          (await postSetting("order_alerts", { emails: ["not-an-email"] }, owner.headers)).status,
        ).toBe(400);
      });

      it("saving replaces the whole value: a key left out is gone (module update merges objects)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const { defaults } = (await api.get("/admin/theme/options", opts(owner.headers))).data;
        const flags = { ...defaults.flags };
        delete flags.package_builder;
        const theme = { palette: defaults.palette, hero: "a", flags };
        const withFlag = { ...theme, flags: { ...flags, package_builder: true } };
        expect((await postSetting("theme", withFlag, owner.headers)).status).toBe(200);
        expect((await getSetting("theme", owner.headers)).data.value.flags.package_builder).toBe(
          true,
        );

        expect((await postSetting("theme", theme, owner.headers)).status).toBe(200);
        expect((await getSetting("theme", owner.headers)).data.value.flags).not.toHaveProperty(
          "package_builder",
        );
      });

      it("theme: curated options only, theme keys per matrix, audited, live on the store API", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager"); // theme.view only
        const accounts = await staffUser(container, "accounts"); // settings.view, no theme key
        const storeTheme = async () =>
          (await api.get("/store/settings/storefront", { headers: store })).data.storefront.theme;

        const options = await api.get("/admin/theme/options", opts(manager.headers));
        expect(options.status).toBe(200);
        const { palettes, defaults } = options.data;
        expect(palettes.length).toBeGreaterThan(1);
        expect(palettes[0].id).toBe(defaults.palette);
        expect(defaults.flags.shopper_dark_mode).toBe(false);
        expect((await api.get("/admin/theme/options", opts(accounts.headers))).status).toBe(403);

        // Read: theme.view. Write: theme.edit + theme.publish (Owner, Developer).
        expect((await getSetting("theme", manager.headers)).status).toBe(200);
        expect((await getSetting("theme", accounts.headers)).status).toBe(403);
        expect(defaults.hero).toBe("a");
        const next = {
          palette: palettes[1].id,
          hero: "a",
          flags: { ...defaults.flags, shopper_dark_mode: true },
        };
        expect((await postSetting("theme", next, manager.headers)).status).toBe(403);
        expect((await postSetting("theme", next, accounts.headers)).status).toBe(403);

        // Only this shop's designed palettes; switches that are not designed yet do not exist.
        for (const bad of [
          { ...defaults, palette: "no-such-palette" },
          { ...defaults, radius: "soft" },
          { ...defaults, heading_font: "comic-sans" },
          { ...defaults, home_layout: "z" },
          { ...defaults, primary: "red" },
          { ...defaults, flags: { ...defaults.flags, reward_points: true } },
          { ...defaults, flags: { ...defaults.flags, wishlist: "off" } },
        ]) {
          expect((await postSetting("theme", bad, owner.headers)).status).toBe(400);
        }

        expect((await postSetting("theme", next, owner.headers)).status).toBe(200);
        expect(await storeTheme()).toMatchObject(next);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.theme.update" });
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ palette: expect.any(String) }),
          after: expect.objectContaining({ palette: palettes[1].id }),
        });
      });

      it("theme hero (issue 138): a, b or c; publishing needs theme.edit + theme.publish; audited", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager"); // theme.view only
        const accounts = await staffUser(container, "accounts"); // no theme key
        const storeTheme = async () =>
          (await api.get("/store/settings/storefront", { headers: store })).data.storefront.theme;
        const { defaults } = (await api.get("/admin/theme/options", opts(owner.headers))).data;
        const before = await storeTheme();
        const next = { ...defaults, hero: "b" };

        expect((await postSetting("theme", next, manager.headers)).status).toBe(403);
        expect((await postSetting("theme", next, accounts.headers)).status).toBe(403);
        expect(await storeTheme()).toEqual(before);
        for (const hero of ["d", "B", "dynamic", "", null]) {
          expect((await postSetting("theme", { ...defaults, hero }, owner.headers)).status).toBe(
            400,
          );
        }

        const saved = await postSetting("theme", next, owner.headers);
        expect(saved.status).toBe(200);
        expect(saved.data.value.hero).toBe("b");
        expect((await storeTheme()).hero).toBe("b");
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.theme.update" });
        expect(
          entries.find((e) => (e.after as { hero?: string } | null)?.hero === "b"),
        ).toMatchObject({
          actor_user_id: owner.user.id,
          before: expect.objectContaining({ hero: before.hero }),
          after: expect.objectContaining({ hero: "b" }),
        });

        // A theme published before the switch existed (no `hero`) is saved as hero A.
        const old = { palette: defaults.palette, flags: defaults.flags };
        expect((await postSetting("theme", old, owner.headers)).data.value.hero).toBe("a");
      });

      it("theme: an installation seeded before Theme & Layout answers null (today's look)", async () => {
        const [row] = await settings.listShopSettings({ key: "theme" });
        await settings.deleteShopSettings(row!.id);
        const res = await api.get("/store/settings/storefront", { headers: store });
        expect(res.data.storefront.theme).toBeNull();
      });

      it("seo (issue 526): Content & SEO saves tokens and statuses, audited; store API shows tokens only", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        const orders = await staffUser(container, "order_manager");
        const value = {
          verification: { google: "abc_DEF-123", bing: "0123456789ABCDEF" },
          connections: {
            search_console: { status: "connected", note: "Domain property" },
            bing_webmaster: { status: "pending", note: "" },
            merchant_center: { status: "not_connected", note: "After the stock count" },
            business_profile: { status: "not_connected", note: "" },
          },
        };
        expect((await getSetting("seo", writer.headers)).status).toBe(200);
        expect((await getSetting("seo", orders.headers)).status).toBe(403);
        expect((await postSetting("seo", value, writer.headers)).status).toBe(403);
        expect((await postSetting("seo", value, orders.headers)).status).toBe(403);
        expect((await postSetting("seo", value, seo.headers)).status).toBe(200);
        expect(await settings.getSetting("seo")).toEqual(value);
        const bad = await postSetting(
          "seo",
          { ...value, verification: { google: '"><script>', bing: "" } },
          seo.headers,
        );
        expect(bad.status).toBe(400);
        expect(await settings.getSetting("seo")).toEqual(value);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.seo.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.seo_verification).toEqual(value.verification);
        expect(JSON.stringify(front.data)).not.toContain("After the stock count");
      });

      it("robots (issue 520): Content & SEO blocks crawlers, audited; unknown ids refused; store API lists them", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        const value = { blocked: ["gptbot", "ccbot"] };
        expect((await postSetting("robots", value, writer.headers)).status).toBe(403);
        expect((await postSetting("robots", value, seo.headers)).status).toBe(200);
        expect(await settings.getSetting("robots")).toEqual(value);
        expect((await postSetting("robots", { blocked: ["evilbot"] }, seo.headers)).status).toBe(
          400,
        );
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.robots.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id, after: value });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.robots).toEqual(value);
      });

      it("seo_templates (issue 514): Content & SEO saves, unknown variables refused, audited, on the store API", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        const value = (await getSetting("seo_templates", writer.headers)).data.value;
        expect(value.product.title).toEqual({ en: "", bn: "" });
        value.product.title.en = "Buy {name} online";
        expect((await postSetting("seo_templates", value, writer.headers)).status).toBe(403);
        expect((await postSetting("seo_templates", value, seo.headers)).status).toBe(200);
        const bad = structuredClone(value);
        bad.category.title.en = "{model} price";
        const refused = await postSetting("seo_templates", bad, seo.headers);
        expect(refused.status).toBe(400);
        expect(JSON.stringify(refused.data)).toContain("{model}");
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.seo_templates.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.seo_templates.product.title.en).toBe("Buy {name} online");
        const counts = await api.get("/admin/seo/overrides", opts(writer.headers));
        expect(counts.status).toBe(200);
        expect(counts.data).toEqual({
          products: expect.any(Number),
          categories: expect.any(Number),
          brands: expect.any(Number),
        });
      });

      it("home_banners (issue 1081): Content & SEO saves, photos checked, audited, on the store API", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        const value = {
          heroSlides: [
            {
              category: "ip-camera",
              tab: { en: "IP" },
              title: { en: "IP cameras", bn: "আইপি ক্যামেরা" },
              cta: { en: "Shop" },
              image: "/brand/banners/hero-ip.webp",
              link: "/deals",
              enabled: true,
              startsAt: "2099-01-01T00:00:00.000Z",
            },
          ],
          promoBanners: [
            {
              category: "ups-power",
              title: { en: "UPS" },
              cta: { en: "Shop" },
              tone: "teal",
              enabled: false,
            },
          ],
        };
        expect((await getSetting("home_banners", writer.headers)).status).toBe(200);
        expect((await postSetting("home_banners", value, writer.headers)).status).toBe(403);
        expect((await postSetting("home_banners", value, seo.headers)).status).toBe(200);
        expect(await settings.getSetting("home_banners")).toEqual(value);
        // A photo that is not on this shop's media storage is refused before anything is fetched.
        const foreign = structuredClone(value);
        foreign.heroSlides[0]!.image = "https://images.example.org/hero.webp";
        const refused = await postSetting("home_banners", foreign, seo.headers);
        expect(refused.status).toBe(400);
        expect(JSON.stringify(refused.data)).toContain("heroSlides.0.image");
        expect(
          (await postSetting("home_banners", { heroSlides: [{ category: "x" }] }, seo.headers))
            .status,
        ).toBe(400);
        expect(await settings.getSetting("home_banners")).toEqual(value);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.home_banners.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id });
        const front = await api.get("/store/settings/storefront", { headers: store });
        // Only what is shown now: the slide starts later and the promo is switched off, so the
        // public value keeps both lists, empty (the admin still has them).
        expect(front.data.storefront.home_banners).toEqual({ heroSlides: [], promoBanners: [] });
        expect((await getSetting("home_banners", writer.headers)).data.value).toEqual(value);
        const defaults = await api.get("/admin/home-banners/defaults", opts(writer.headers));
        expect(defaults.status).toBe(200);
        expect(Array.isArray(defaults.data.heroSlides)).toBe(true);

        // A slide's linked product (issue 330) must be a published product; it is then public,
        // for the storefront's stock rule.
        const linked = (product: string) => ({
          heroSlides: [{ ...value.heroSlides[0]!, startsAt: undefined, product }],
        });
        const typo = await postSetting("home_banners", linked("no-such-camera"), seo.headers);
        expect(typo.status).toBe(400);
        expect(JSON.stringify(typo.data)).toContain("heroSlides.0.product");
        const [shop] = await container.resolve(Modules.STORE).listStores({});
        const camera = (handle: string, inChannel: boolean) => ({
          title: handle,
          handle,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          variants: [{ title: "Default", options: { Default: "Default" }, prices: [] }],
          ...(inChannel ? { sales_channels: [{ id: shop!.default_sales_channel_id! }] } : {}),
        });
        await createProductsWorkflow(container).run({
          input: { products: [camera("hero-camera", true), camera("other-channel-camera", false)] },
        });
        // Published, but not in the shop's sales channel: the storefront never sees it.
        const elsewhere = await postSetting(
          "home_banners",
          linked("other-channel-camera"),
          seo.headers,
        );
        expect(elsewhere.status).toBe(400);
        expect(JSON.stringify(elsewhere.data)).toContain("heroSlides.0.product");
        expect((await postSetting("home_banners", linked("hero-camera"), seo.headers)).status).toBe(
          200,
        );
        const after = await api.get("/store/settings/storefront", { headers: store });
        expect(after.data.storefront.home_banners.heroSlides[0].product).toBe("hero-camera");
      });

      it("campaign_pages (issue 244): Content & SEO saves, handles and photos checked, audited, drafts not public", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        await container
          .resolve(Modules.PRODUCT)
          .createProductCategories([{ name: "Wi-Fi cameras", handle: "campaign-wifi" }]);
        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Campaign camera",
                handle: "campaign-camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" }, prices: [] }],
              },
            ],
          },
        });
        const live = {
          slug: "eid-2027",
          enabled: true,
          title: { en: "Secure your home before Eid", bn: "ঈদের আগে বাড়ি সুরক্ষিত করুন" },
          startsAt: "2027-02-17T00:00:00+06:00",
          endsAt: "2027-03-07T00:00:00+06:00",
          category: "campaign-wifi",
          products: ["campaign-camera"],
        };
        const draft = { ...live, slug: "draft", enabled: false, products: [] };
        const value = { campaigns: [live, draft] };
        expect((await getSetting("campaign_pages", writer.headers)).status).toBe(200);
        expect((await postSetting("campaign_pages", value, writer.headers)).status).toBe(403);
        expect((await postSetting("campaign_pages", value, seo.headers)).status).toBe(200);
        expect(await settings.getSetting("campaign_pages")).toEqual(value);
        // A mistyped handle or a foreign photo is refused with the field it is in.
        for (const [bad, field] of [
          [{ ...live, category: "no-such-category" }, "campaigns.0.category"],
          [{ ...live, products: ["no-such-product"] }, "campaigns.0.products.0"],
          [{ ...live, image: "https://images.example.org/hero.webp" }, "campaigns.0.image"],
        ] as const) {
          const refused = await postSetting("campaign_pages", { campaigns: [bad] }, seo.headers);
          expect(refused.status).toBe(400);
          expect(JSON.stringify(refused.data)).toContain(field);
        }
        expect(await settings.getSetting("campaign_pages")).toEqual(value);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.campaign_pages.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.campaign_pages).toEqual({ campaigns: [live] });
      });

      it("shop_by_need (issue 1271): Content & SEO saves, unknown categories refused, audited, on the store API", async () => {
        const container = getContainer();
        const seo = await staffUser(container, "content_seo");
        const writer = await staffUser(container, "writer");
        const [category] = await container
          .resolve(Modules.PRODUCT)
          .createProductCategories([{ name: "Need tile", handle: "need-tile-1271" }]);
        const value = {
          tiles: [
            {
              category: category!.handle,
              title: { en: "Watch from your phone", bn: "ফোনে দেখুন" },
              subtitle: { en: "Live view anywhere" },
            },
          ],
        };
        expect((await getSetting("shop_by_need", writer.headers)).status).toBe(200);
        expect((await postSetting("shop_by_need", value, writer.headers)).status).toBe(403);
        expect((await postSetting("shop_by_need", value, seo.headers)).status).toBe(200);
        expect(await settings.getSetting("shop_by_need")).toEqual(value);
        const unknown = { tiles: [{ ...value.tiles[0]!, category: "no-such-category" }] };
        const refused = await postSetting("shop_by_need", unknown, seo.headers);
        expect(refused.status).toBe(400);
        expect(JSON.stringify(refused.data)).toContain("tiles.0.category");
        expect(
          (await postSetting("shop_by_need", { tiles: [{ category: "x" }] }, seo.headers)).status,
        ).toBe(400);
        expect(await settings.getSetting("shop_by_need")).toEqual(value);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.shop_by_need.update" });
        expect(entry).toMatchObject({ actor_user_id: seo.user.id });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.shop_by_need).toEqual(value);
        // An empty list hides the section; it needs no category lookup.
        expect((await postSetting("shop_by_need", { tiles: [] }, seo.headers)).status).toBe(200);
        const defaults = await api.get("/admin/shop-by-need/defaults", opts(writer.headers));
        expect(defaults.status).toBe(200);
        expect(Array.isArray(defaults.data.tiles)).toBe(true);
      });

      it("builder rules (issue 566): seeded with the starting values; Owner and Developer save, others read or not; accessories checked; audited; not public", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const developer = await staffUser(container, "developer");
        const manager = await staffUser(container, "manager");
        const writer = await staffUser(container, "writer");
        const none = (await staffUser(container)).headers;
        const seeded = (await getSetting("builder", owner.headers)).data.value;
        expect(seeded).toMatchObject({ motion_multiplier: 3, target_days: 30 });
        expect(seeded.accessories).toEqual({
          balun: null,
          power_adapter_12v: null,
          cat6_per_m: null,
          coax_per_m: null,
          conduit_per_m: null,
          rack: null,
          monitor: null,
        });

        // Reading: settings.view (Manager yes, Writer no). Writing: settings.edit only.
        expect((await getSetting("builder", manager.headers)).status).toBe(200);
        expect((await getSetting("builder", writer.headers)).status).toBe(403);
        expect((await getSetting("builder", none)).status).toBe(403);
        const value = {
          ...seeded,
          target_days: 45,
          installation: { ...seeded.installation, above_15ft_per_camera: 500 },
        };
        expect((await postSetting("builder", value, manager.headers)).status).toBe(403);
        expect((await postSetting("builder", value, writer.headers)).status).toBe(403);
        expect(await settings.getSetting("builder")).toEqual(seeded);

        // The shape is checked on the server with the shared schema.
        for (const bad of [
          { ...value, target_days: 0 },
          { ...value, installation: { ...value.installation, bands: [] } },
          {
            ...value,
            installation: {
              ...value.installation,
              bands: [
                { up_to: 9, price: 1 },
                { up_to: 5, price: 1 },
              ],
            },
          },
          { ...value, accessories: { ...value.accessories, balun: "not-a-variant" } },
          { ...value, extra: true },
        ]) {
          expect((await postSetting("builder", bad, developer.headers)).status).toBe(400);
        }
        // An accessory must be a variant that exists.
        const missing = await postSetting(
          "builder",
          {
            ...value,
            accessories: { ...value.accessories, balun: "variant_01JZZZZZZZZZZZZZZZZZ" },
          },
          developer.headers,
        );
        expect(missing.status).toBe(400);
        expect(JSON.stringify(missing.data)).toContain("accessories.balun");
        expect(await settings.getSetting("builder")).toEqual(seeded);

        await cartWithItem(100);
        const [variant] = await container
          .resolve(Modules.PRODUCT)
          .listProductVariants({}, { take: 1 });
        const withVariant = {
          ...value,
          accessories: { ...value.accessories, cat6_per_m: variant!.id },
        };
        expect((await postSetting("builder", withVariant, developer.headers)).status).toBe(200);
        // Saved as the schema reads it: a survey setting that was not sent is Off.
        expect(await settings.getSetting("builder")).toEqual({
          ...withVariant,
          site_survey: withVariant.site_survey ?? { mode: "off" },
        });
        // The site survey: Off / Free / Paid; a fee is required for Paid and only then.
        for (const survey of [
          { mode: "paid" },
          { mode: "paid", fee: 0 },
          { mode: "free", fee: 500 },
          { mode: "other" },
        ]) {
          expect(
            (
              await postSetting(
                "builder",
                { ...withVariant, site_survey: survey },
                developer.headers,
              )
            ).status,
          ).toBe(400);
        }
        const paid = { ...withVariant, site_survey: { mode: "paid", fee: 1500 } };
        expect((await postSetting("builder", paid, developer.headers)).status).toBe(200);
        expect(await settings.getSetting("builder")).toEqual(paid);

        // Installation pricing (issue 1328): by bands or by phone; anything else is refused, and
        // the bands are kept while it is by phone. Audited like the rest.
        const byPhone = {
          ...paid,
          installation: { ...paid.installation, pricing: "phone" },
        };
        expect(
          (
            await postSetting(
              "builder",
              { ...paid, installation: { ...paid.installation, pricing: "survey" } },
              developer.headers,
            )
          ).status,
        ).toBe(400);
        expect((await postSetting("builder", byPhone, developer.headers)).status).toBe(200);
        expect(await settings.getSetting("builder")).toEqual(byPhone);
        expect(
          (
            await container
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ action: "settings.builder.update" })
          ).length,
        ).toBeGreaterThanOrEqual(3);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.builder.update" });
        expect(entry).toMatchObject({ actor_user_id: developer.user.id });

        // The accessory pickers: settings.view + catalogue.view; the status says the customer builder is off.
        const picked = await api.get(
          `/admin/builder/variants?ids=${variant!.id}`,
          opts(manager.headers),
        );
        expect(picked.status).toBe(200);
        expect(picked.data.variants.map((v: { id: string }) => v.id)).toEqual([variant!.id]);
        expect((await api.get("/admin/builder/variants?q=VAT", opts(manager.headers))).status).toBe(
          200,
        );
        expect(
          (await api.get("/admin/builder/variants?ids=bad", opts(manager.headers))).status,
        ).toBe(400);
        expect((await api.get("/admin/builder/variants?q=x", opts(writer.headers))).status).toBe(
          403,
        );
        expect((await api.get("/admin/builder/status", opts(manager.headers))).data).toEqual({
          customer_builder: expect.any(Boolean),
          // The client's preset (client.json `builder`): by price bands or confirmed by phone.
          installation_pricing: expect.stringMatching(/^(bands|phone)$/),
          security_builder: false,
          door_products: false,
        });
        expect((await api.get("/admin/builder/status", opts(writer.headers))).status).toBe(403);

        // Staff only: never on the store API.
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(JSON.stringify(front.data)).not.toContain("motion_multiplier");
      });

      it("couriers: seeded empty; the Owner sets https tracking templates (#624)", async () => {
        const container = getContainer();
        expect(await settings.getSetting("couriers")).toEqual({ tracking_url_templates: {} });
        const owner = await staffUser(container, "owner");
        const orders = await staffUser(container, "order_manager");
        const value = {
          tracking_url_templates: { pathao: "https://track.example.test/p?id={tracking_number}" },
        };
        expect((await postSetting("couriers", value, orders.headers)).status).toBe(403);
        expect((await postSetting("couriers", value, owner.headers)).status).toBe(200);
        expect(await settings.getSetting("couriers")).toEqual(value);
        const bad = await postSetting(
          "couriers",
          { tracking_url_templates: { pathao: "http://track.example.test/p" } },
          owner.headers,
        );
        expect(bad.status).toBe(400);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.couriers.update" });
        // The audit log leaves out what comes after the "?" of a URL (#663 A1), and says so.
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          after: { tracking_url_templates: { pathao: "https://track.example.test/p?…" } },
        });
      });

      it("a saved link that the rules refuse today keeps nothing else from being saved", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const seo = await staffUser(container, "content_seo");
        const old = (await settings.getSetting("business")) as Record<string, object>;
        const saved = {
          ...old,
          social: { ...old.social, facebook: "https://a.test@example.test/" },
        };
        const [row] = await settings.listShopSettings({ key: "business" });
        await settings.updateShopSettings({ id: row!.id, value: saved });
        const highlights = [{ en: "Official warranty", bn: "" }];
        expect((await postSetting("business", { ...saved, highlights }, seo.headers)).status).toBe(
          200,
        );
        expect(await settings.getSetting("business")).toMatchObject({ social: saved.social });
        const other = {
          ...saved,
          social: { ...old.social, facebook: "https://b.test@example.test/" },
        };
        expect((await postSetting("business", other, owner.headers)).status).toBe(400);
      });

      it("notifications (issue 368): settings.view reads, settings.edit writes, unknown variables are 400", async () => {
        const container = getContainer();
        expect(await settings.getSetting("notifications")).toEqual({ templates: {} });
        const manager = await staffUser(container, "manager");
        const orders = await staffUser(container, "order_manager");
        const seo = await staffUser(container, "content_seo");
        const developer = await staffUser(container, "developer", ["settings.edit"]);
        expect((await getSetting("notifications", orders.headers)).status).toBe(403);
        expect((await getSetting("notifications", manager.headers)).data.value).toEqual({
          templates: {},
        });
        const value = {
          templates: {
            order_placed: {
              email: {
                enabled: true,
                subject: { en: "Order {order_no}", bn: "অর্ডার {order_no}" },
                body: { en: "Hi {customer_name}", bn: "হ্যালো {customer_name}" },
              },
              sms: { enabled: false, body: { en: "", bn: "" } },
            },
          },
        };
        expect((await postSetting("notifications", value, manager.headers)).status).toBe(403);
        expect((await postSetting("notifications", value, seo.headers)).status).toBe(403);
        const unknown = await postSetting(
          "notifications",
          {
            templates: {
              order_placed: {
                email: {
                  enabled: true,
                  subject: { en: "Hi {hack}", bn: "" },
                  body: { en: "", bn: "" },
                },
              },
            },
          },
          developer.headers,
        );
        expect(unknown.status).toBe(400);
        expect(unknown.data.message).toMatch(/unknown variable \{hack\}/);
        expect((await postSetting("notifications", value, developer.headers)).status).toBe(200);
        expect(await settings.getSetting("notifications")).toEqual(value);
        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.notifications.update" });
        expect(entry).toMatchObject({ actor_user_id: developer.user.id, after: value });
        const front = await api.get("/store/settings/storefront", { headers: store });
        expect(front.data.storefront.notifications).toBeUndefined();
      });

      it("notifications: a typed web address is the shop's own, unless it is saved already", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        const value = (body: string, subject = "") => ({
          templates: {
            order_shipped: {
              email: {
                enabled: true,
                subject: { en: "", bn: subject },
                body: { en: body, bn: "" },
              },
              sms: { enabled: false, body: { en: "", bn: body } },
            },
          },
        });
        const save = (v: object) => postSetting("notifications", v, headers);
        const { domains } = (await loadClient()) as unknown as { domains: string[] };
        for (const host of domains) {
          const own = `Your parcel: {tracking_url}. Help: https://${host}/contact or help@mail.test`;
          expect((await save(value(own))).status).toBe(200);
        }
        const kept = await settings.getSetting("notifications");
        for (const v of [value("Pay at https://other.test/pay"), value("Hi", "other.test")]) {
          const res = await save(v);
          expect(res.status).toBe(400);
          expect(res.data.message).toMatch(
            /^Nothing was saved: “(https:\/\/)?other\.test(\/pay)?” is not/,
          );
        }
        expect(await settings.getSetting("notifications")).toEqual(kept);

        // Saved before the rule: it is named, still sent, and the words around it can change.
        const old = value("Pay at https://other.test/pay");
        const [row] = await settings.listShopSettings({ key: "notifications" });
        await settings.updateShopSettings({ id: row!.id, value: old });
        const address = "https://other.test/pay";
        expect((await getSetting("notifications", headers)).data).toEqual({
          key: "notifications",
          value: old,
          other_addresses: [
            { event: "order_shipped", channel: "email", address },
            { event: "order_shipped", channel: "sms", address },
          ],
        });
        expect(await loadNotifications(getContainer())).toEqual(old);
        expect((await save(value("Please pay at https://other.test/pay"))).status).toBe(200);
        expect((await save(value("Please pay at https://other.test/else"))).status).toBe(400);
        expect((await save(value("Thank you"))).status).toBe(200);
        expect((await getSetting("notifications", headers)).data.other_addresses).toEqual([]);
      });

      it("the shop's name and address: a typed web address is the shop's own, unless it is saved already", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "owner");
        const stores = container.resolve(Modules.STORE);
        const [shop] = await stores.listStores({}, { take: 1 });
        const { domains } = (await loadClient()) as unknown as { domains: string[] };
        const rename = (name: string) =>
          api.post(`/admin/stores/${shop!.id}`, { name }, { headers, validateStatus: () => true });
        const address = "https://other.test/pay";
        const refused = `Nothing was saved: “${address}” is not on the shop's own website.`;

        expect((await rename(`Shop ${domains[0]}`)).status).toBe(200);
        const bad = await rename(`Shop, pay at ${address}`);
        expect([bad.status, bad.data.message]).toEqual([400, expect.stringContaining(refused)]);
        expect((await stores.retrieveStore(shop!.id)).name).toBe(`Shop ${domains[0]}`);
        await stores.updateStores(shop!.id, { name: `Old ${address}` });
        expect((await rename(`New ${address}`)).status).toBe(200);
        expect((await rename("Test shop")).status).toBe(200);

        const business = (await settings.getSetting("business")) as {
          address: Record<"en" | "bn", Record<string, string>>;
        };
        const street = (locale: "en" | "bn", text: string) => ({
          ...business,
          address: {
            ...business.address,
            [locale]: { ...business.address[locale], street: text },
          },
        });
        const save = (value: object) => postSetting("business", value, headers);
        for (const locale of ["en", "bn"] as const) {
          const res = await save(street(locale, `Pay at ${address}`));
          expect([res.status, res.data.message]).toEqual([400, expect.stringContaining(refused)]);
        }
        expect(await settings.getSetting("business")).toEqual(business);
        const [row] = await settings.listShopSettings({ key: "business" });
        await settings.updateShopSettings({ id: row!.id, value: street("en", `See ${address}`) });
        expect((await save(street("en", `Look at ${address}`))).status).toBe(200);
        expect((await save(street("en", "House 1, Road 2"))).status).toBe(200);
      });

      it("notifications (issue 368 review): reset and invite templates are Owner only and must keep the link", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const developer = await staffUser(container, "developer", ["settings.edit"]);
        const reset = (body: string) => ({
          email: {
            enabled: true,
            subject: { en: "Reset", bn: "" },
            body: { en: body, bn: "" },
          },
        });
        const withReset = (event: string, body: string) => ({
          templates: { [event]: reset(body) },
        });
        for (const event of ["password_reset", "staff_password_reset"]) {
          const value = withReset(event, "Open {reset_url}");
          expect((await postSetting("notifications", value, developer.headers)).status).toBe(403);
          const noLink = await postSetting(
            "notifications",
            withReset(event, "Call us instead"),
            owner.headers,
          );
          expect(noLink.status).toBe(400);
          expect(noLink.data.message).toMatch(/must include \{reset_url\}/);
        }
        const invite = await postSetting(
          "notifications",
          {
            templates: {
              staff_invite: { sms: { enabled: true, body: { en: "", bn: "যোগ দিন" } } },
            },
          },
          owner.headers,
        );
        expect(invite.status).toBe(400);
        expect(invite.data.message).toMatch(/must include \{invite_url\}/);
        const inviteEmail = withReset("staff_invite", "Join: {invite_url}");
        expect((await postSetting("notifications", inviteEmail, developer.headers)).status).toBe(
          403,
        );
        expect((await postSetting("notifications", inviteEmail, owner.headers)).status).toBe(200);
        const saved = withReset("password_reset", "Open {reset_url}");
        expect((await postSetting("notifications", saved, owner.headers)).status).toBe(200);
        // Other events can still be edited with settings.edit while the reset template is unchanged.
        const next = {
          templates: {
            ...saved.templates,
            order_placed: { sms: { enabled: false, body: { en: "Order {order_no}", bn: "" } } },
          },
        };
        expect((await postSetting("notifications", next, developer.headers)).status).toBe(200);
        expect(
          (await postSetting("notifications", { templates: {} }, developer.headers)).status,
        ).toBe(403);
      });
    });
  },
});
