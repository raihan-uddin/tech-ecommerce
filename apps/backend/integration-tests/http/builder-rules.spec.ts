import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedBuilderCatalogue, seedDoorProducts } from "../helpers/builder";
import { SETTING_CHANGED_MESSAGE } from "../../src/workflows/settings/update-shop-setting";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Builder rules (issue 566, B15): "Test a build" and the installation preview run the real engine
// on unsaved rules; a save needs builder.edit, is audited with before and after, revalidates the
// storefront's ready-made package prices, and leaves stored quotations as they were. The shop
// installs (`features.installation`) so the bands price installation; the customer builder stays
// off, as when staff set the rules up before switching it on.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return {
        ...c,
        features: { ...c.features, packageBuilder: false, installation: true },
        builder: { ...c.builder, installationPricing: "bands" },
      };
    },
  };
});

const [client] = loadAllClients();
const TEST = "/admin/builder/cctv/run";
const TEST_DOOR = "/admin/builder/security/run";
const SAMPLE = { place: "home", indoor: 2, outdoor: 0 };

/** A stand-in storefront that records the signed revalidation requests it gets. */
function fakeStorefront() {
  const bodies: { tags: string[]; paths?: string[] }[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/api/revalidate") bodies.push(JSON.parse(raw));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ purge: [] }));
    });
  });
  return { server, bodies };
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Builder rules screen (issue 566)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let settings: ShopSettingsModuleService;
      let variant: Record<string, string>;
      const storefront = fakeStorefront();
      const env = { ...process.env };

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.server.listen(0, "127.0.0.1", r));
        const { port } = storefront.server.address() as AddressInfo;
        process.env.STOREFRONT_INTERNAL_URL = `http://127.0.0.1:${port}`;
        process.env.REVALIDATE_SECRET = "builder-rules-test";
      });
      afterAll(async () => {
        process.env.STOREFRONT_INTERNAL_URL = env.STOREFRONT_INTERNAL_URL;
        process.env.REVALIDATE_SECRET = env.REVALIDATE_SECRET;
        if (env.STOREFRONT_INTERNAL_URL === undefined) delete process.env.STOREFRONT_INTERNAL_URL;
        if (env.REVALIDATE_SECRET === undefined) delete process.env.REVALIDATE_SECRET;
        await new Promise((r) => storefront.server.close(r));
      });

      beforeEach(async () => {
        const container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        await seedSettings(container, client!);
        settings = container.resolve(SHOP_SETTINGS_MODULE);
        variant = await seedBuilderCatalogue(container);
        // Installation priced by bands, whichever preset the first client seeds.
        const [row] = await settings.listShopSettings({ key: "builder" });
        const value = row!.value as { installation: Record<string, unknown> };
        await settings.updateShopSettings({
          id: row!.id,
          value: { ...value, installation: { ...value.installation, pricing: "bands" } },
        });
        storefront.bodies.length = 0;
      });

      const saved = async () =>
        (await settings.getSetting("builder")) as {
          installation: { bands: { up_to: number; price: number }[] };
          [k: string]: unknown;
        };

      it("Test a build: the real engine, on the saved rules or the screen's unsaved ones; nothing saved", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        const before = await saved();

        const onSaved = await api.post(TEST, { quick: [SAMPLE] }, opts(headers));
        expect(`${onSaved.status} ${JSON.stringify(onSaved.data).slice(0, 300)}`).toMatch(/^200 /);
        const [r] = onSaved.data.results;
        expect(r.status).toBe("ok");
        expect(r.lines.map((l: { variant_id: string }) => l.variant_id)).toEqual(
          expect.arrayContaining([variant.cam, variant.xvr, variant.disk]),
        );
        expect(r.installation).toMatchObject({ mode: "band", amount: 1500 });
        expect(r.totals.total).toBe(r.totals.items + 1500);
        // Same answer as the shop's own Quick quote would give: nothing about costs.
        expect(JSON.stringify(r)).not.toMatch(/cost/i);

        // The screen's unsaved bands price the same package differently.
        const draft = {
          ...before,
          installation: { ...before.installation, bands: [{ up_to: 15000, price: 999 }] },
        };
        const onDraft = await api.post(
          TEST,
          {
            settings: draft,
            evaluate: { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } },
          },
          opts(headers),
        );
        expect(onDraft.status).toBe(200);
        const [d] = onDraft.data.results;
        expect(d.installation).toMatchObject({ mode: "band", amount: 999 });
        expect(d.checks.length).toBeGreaterThan(0);
        expect(await saved()).toEqual(before);

        // The preview's three sample packages in one call.
        const preview = await api.post(
          TEST,
          {
            settings: draft,
            quick: [
              SAMPLE,
              { place: "shop", indoor: 6, outdoor: 2 },
              { place: "office", indoor: 12, outdoor: 4 },
            ],
          },
          opts(headers),
        );
        expect(preview.status).toBe(200);
        expect(preview.data.results).toHaveLength(3);
      });

      it("Test a build refuses bad rules and bad requests with 400; readers only (403)", async () => {
        const container = getContainer();
        const owner = (await staffUser(container, "owner")).headers;
        const before = await saved();
        for (const body of [
          { settings: { ...before, target_days: 0 }, quick: [SAMPLE] },
          { settings: { ...before, extra: true }, quick: [SAMPLE] },
          {
            settings: {
              ...before,
              accessories: {
                ...(before.accessories as object),
                balun: "variant_01JZZZZZZZZZZZZZZZZZ",
              },
            },
            quick: [SAMPLE],
          },
          {
            quick: [SAMPLE],
            evaluate: { answers: { place: "home", cameras: { indoor: 1, outdoor: 0 } } },
          },
          { settings: before },
          { quick: [{ place: "moon", indoor: 1 }] },
        ]) {
          const res = await api.post(TEST, body, opts(owner));
          expect([JSON.stringify(body).slice(0, 80), res.status]).toEqual([
            JSON.stringify(body).slice(0, 80),
            400,
          ]);
        }
        // settings.view (Manager, Accounts) may test; roles without it may not.
        expect(
          (
            await api.post(
              TEST,
              { quick: [SAMPLE] },
              opts((await staffUser(container, "manager")).headers),
            )
          ).status,
        ).toBe(200);
        for (const role of ["writer", "sales_showroom", undefined]) {
          const { headers } = await staffUser(container, role);
          expect([role, (await api.post(TEST, { quick: [SAMPLE] }, opts(headers))).status]).toEqual(
            [role, 403],
          );
        }
      });

      it("save: the security part (issue 606): products that exist, a U-bracket for glass, builder.edit only, audited", async () => {
        const container = getContainer();
        const owner = (await staffUser(container, "owner")).headers;
        const before = await saved();
        const security = before.security as { doors: Record<string, object> };
        // Any products do here: the save checks that they exist and what their data says they are.
        const [lock, bracket] = [variant.xvr!, variant.balun!];
        const save = (headers: object, doors: object) =>
          api.post(
            "/admin/settings/builder",
            {
              value: {
                ...before,
                security: { ...security, doors: { ...security.doors, ...doors } },
              },
            },
            opts(headers),
          );
        const glass = { glass: { lock, bracket } };

        const missing = await save(owner, {
          wooden: { lock: "variant_01JZZZZZZZZZZZZZZZZZ", bracket: null },
        });
        expect(missing.status).toBe(400);
        expect(missing.data.message).toContain("security.doors.wooden.lock");

        // A product that is not known to be a lock or a bracket is refused by name (issue 606).
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [type, part] = await attributes.createAttributes([
          { key: "bracket_type", label: { en: "Bracket type", bn: "" }, type: "enum" },
          { key: "door_part", label: { en: "Part of a door", bn: "" }, type: "enum" },
        ]);
        const rows = await container
          .resolve(Modules.PRODUCT)
          .listProductVariants({ id: [lock, bracket] }, { select: ["id", "product_id"] });
        const productOf = (id: string) => rows.find((r) => r.id === id)!.product_id!;
        const row = { product_id: productOf(bracket) };
        const setPart = (id: string, value_text: string) =>
          attributes.createProductAttributeValues([
            { product_id: productOf(id), attribute_id: part!.id, value_text },
          ] as never);
        const noLock = await save(owner, glass);
        expect(noLock.status).toBe(400);
        expect(noLock.data.message).toBe(
          'XVR 4-Channel is not marked as "Lock". Set its "Part of a door" value first, or choose another product.',
        );
        await setPart(lock, "lock");
        expect((await save(owner, glass)).data.message).toMatch(/^Video Balun is not marked as/);
        await setPart(bracket, "bracket");
        // The lock is not an exit button.
        const asButton = await api.post(
          "/admin/settings/builder",
          {
            value: {
              ...before,
              security: {
                ...security,
                accessories: { exit_button: lock, power_supply: null, backup_battery: null },
              },
            },
          },
          opts(owner),
        );
        expect([asButton.status, asButton.data.message]).toEqual([
          400,
          expect.stringContaining('not marked as "Exit button"'),
        ]);

        // The bracket's type decides for glass: unknown and L are refused, U is taken.
        expect((await save(owner, glass)).status).toBe(400);
        const [value] = (await attributes.createProductAttributeValues([
          { product_id: row.product_id, attribute_id: type!.id, value_text: "l" },
        ] as never)) as unknown as { id: string }[];
        const refused = await save(owner, glass);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe(
          "A glass door needs a U-bracket, and this product's Bracket type is not set to U.",
        );
        // Test a build checks the same on unsaved rules; another door type takes an L bracket.
        const draft = {
          ...before,
          security: { ...security, doors: { ...security.doors, ...glass } },
        };
        expect(
          (await api.post(TEST, { settings: draft, quick: [SAMPLE] }, opts(owner))).status,
        ).toBe(400);
        expect(await saved()).toEqual(before);
        expect((await save(owner, { wooden: { lock, bracket } })).status).toBe(200);

        await attributes.updateProductAttributeValues({ id: value!.id, value_text: "u" } as never);
        const manager = (await staffUser(container, "manager")).headers;
        expect((await save(manager, glass)).status).toBe(403);
        expect((await save(owner, glass)).status).toBe(200);
        expect((await saved()).security).toMatchObject({ doors: glass });
        // A form opened before the Security builder existed sends no `security`: nothing is lost.
        const cctvOnly: Record<string, unknown> = { ...before, target_days: 21 };
        delete cctvOnly.security;
        const old = await api.post("/admin/settings/builder", { value: cctvOnly }, opts(owner));
        expect(old.status).toBe(200);
        expect(await saved()).toMatchObject({ target_days: 21, security: { doors: glass } });

        // Door products saved earlier that lost their value or were deleted do not stop a CCTV
        // change or its test; a changed door part is checked as before.
        const [lockPart] = await attributes.listProductAttributeValues({
          product_id: productOf(lock),
          attribute_id: part!.id,
        });
        await attributes.deleteProductAttributeValues([lockPart!.id]);
        const doorsNow = { ...security, doors: { ...security.doors, ...glass } };
        const cctv = { ...before, target_days: 22, security: doorsNow };
        const run = (settings: object) =>
          api.post(TEST, { settings, quick: [SAMPLE] }, opts(owner));
        const put = (value: object) => api.post("/admin/settings/builder", { value }, opts(owner));
        const changed = {
          ...cctv,
          security: { ...doorsNow, doors: { ...doorsNow.doors, metal: { lock, bracket } } },
        };
        expect((await run(cctv)).status).toBe(200);
        expect((await put(cctv)).status).toBe(200);
        expect((await run(changed)).status).toBe(400);
        expect((await put(changed)).data.message).toMatch(/^XVR 4-Channel is not marked as "Lock"/);
        await container.resolve(Modules.PRODUCT).softDeleteProducts([productOf(lock)]);
        expect((await run({ ...cctv, target_days: 23 })).status).toBe(200);
        expect((await put({ ...cctv, target_days: 23 })).status).toBe(200);
        expect((await put(changed)).data.message).toContain("does not exist");
        // The CCTV products are still checked on such a save.
        const accessories = { ...(before.accessories as object), balun: lock };
        expect((await put({ ...cctv, accessories })).data.message).toContain("accessories.balun");
        expect(await saved()).toMatchObject({ target_days: 23, security: { doors: glass } });

        // Sending it empty is a choice, and clears it.
        expect((await save(owner, {})).status).toBe(200);
        expect((await saved()).security).toEqual(security);
        const log = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "settings.builder.update" });
        expect(log.map((e) => e.after)).toContainEqual(
          expect.objectContaining({
            security: expect.objectContaining({ doors: expect.objectContaining(glass) }),
          }),
        );
      });

      it("save: refused with 409 when somebody else saved after the form was opened; nothing changes", async () => {
        const container = getContainer();
        const owner = (await staffUser(container, "owner")).headers;
        const put = (body: object) => api.post("/admin/settings/builder", body, opts(owner));
        const opened = await saved();
        // A colleague saves the cable per door while the form is open.
        const security = { ...(opened.security as object), cable_m_per_door: 25 };
        expect((await put({ value: { ...opened, security }, base: opened })).status).toBe(200);
        const colleagues = await saved();

        const stale = await put({ value: { ...opened, target_days: 40 }, base: opened });
        expect([stale.status, stale.data.message]).toEqual([409, SETTING_CHANGED_MESSAGE]);
        expect((await put({ value: { ...opened, target_days: 40 }, base: null })).status).toBe(409);
        expect(await saved()).toEqual(colleagues);
        const log = () =>
          container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "settings.builder.update" });
        expect(await log()).toHaveLength(1);

        // From what is saved now it goes through, and two saves at once cannot both win.
        const race = await Promise.all(
          [41, 42].map((target_days) =>
            put({ value: { ...colleagues, target_days }, base: colleagues }),
          ),
        );
        expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await log()).toHaveLength(2);
        expect(await saved()).toMatchObject({ security: { cable_m_per_door: 25 } });
      });

      it("a CCTV product deleted later does not stop another change or its test", async () => {
        const container = getContainer();
        const owner = (await staffUser(container, "owner")).headers;
        const put = (value: object) => api.post("/admin/settings/builder", { value }, opts(owner));
        const before = await saved();
        const accessories = before.accessories as Record<string, string | null>;
        expect(accessories.balun).toBe(variant.balun);
        const [row] = await container
          .resolve(Modules.PRODUCT)
          .listProductVariants({ id: [variant.balun!] }, { select: ["id", "product_id"] });
        await container.resolve(Modules.PRODUCT).softDeleteProducts([row!.product_id!]);

        const value = { ...before, target_days: 33 };
        const run = await api.post(TEST, { settings: value, quick: [SAMPLE] }, opts(owner));
        expect(run.status).toBe(200);
        expect((await put(value)).status).toBe(200);
        // Chosen again somewhere else, it is refused.
        const moved = await put({
          ...value,
          accessories: { ...accessories, rack: accessories.balun },
        });
        expect([moved.status, moved.data.message]).toEqual([
          400,
          "accessories.rack: this product variant does not exist",
        ]);
        // The screen asks for the names of all chosen products and marks the one that is gone.
        const names = await api.get(
          `/admin/builder/variants?ids=${variant.balun},${variant.cam}`,
          opts(owner),
        );
        expect(names.data.variants.map((v: { id: string }) => v.id)).toEqual([variant.cam]);
      });

      it("Test a door package (issue 606): saved or unsaved settings while the shop's switch is off; readers only", async () => {
        const container = getContainer();
        const owner = (await staffUser(container, "owner")).headers;
        const [channel] = await container
          .resolve(Modules.SALES_CHANNEL)
          .listSalesChannels({}, { take: 1 });
        const doors = await seedDoorProducts(container, channel!.id);
        const before = await saved();
        const evaluate = (type: string, escape_door = false) => ({
          answers: { place: "office", purpose: "access", doors: [{ type, count: 1 }], escape_door },
        });
        const run = (body: object, headers = owner) => api.post(TEST_DOOR, body, opts(headers));

        const status = await api.get("/admin/builder/status", opts(owner));
        expect(status.data).toMatchObject({ security_builder: false, door_products: true });

        const metal = await run({ evaluate: evaluate("metal") });
        expect([metal.status, metal.data.result?.status]).toEqual([200, "ok"]);
        expect(metal.data.result.lines.map((l: { variant_id: string }) => l.variant_id)).toEqual(
          expect.arrayContaining([doors.terminal, doors.gate, doors.bracket, doors.button]),
        );
        expect(JSON.stringify(metal.data)).not.toMatch(/cost/i);
        // A fire or escape door never ends in a finished package.
        const escape = (await run({ evaluate: evaluate("metal", true) })).data.result;
        expect(escape.status).not.toBe("ok");
        expect(escape.actions).toContain("ask_engineer");

        // The screen's unsaved settings: a shutter gets the metal door's lock.
        expect((await run({ evaluate: evaluate("shutter") })).data.result.status).not.toBe("ok");
        const security = before.security as { doors: Record<string, object> };
        const withShutter = (part: object) => ({
          ...before,
          security: { ...security, doors: { ...security.doors, shutter: part } },
        });
        const settings = withShutter({ lock: doors.gate, bracket: doors.bracket });
        const shutter = await run({ settings, evaluate: evaluate("shutter") });
        expect([shutter.status, shutter.data.result?.status]).toEqual([200, "ok"]);
        expect(await saved()).toEqual(before);

        for (const body of [
          {},
          { settings, evaluate: { answers: { place: "office", purpose: "access" } } },
          { settings: { ...before, extra: true }, evaluate: evaluate("metal") },
          // A bracket is not a lock.
          {
            settings: withShutter({ lock: doors.bracket, bracket: null }),
            evaluate: evaluate("metal"),
          },
        ]) {
          expect((await run(body)).status).toBe(400);
        }
        const manager = (await staffUser(container, "manager")).headers;
        expect((await run({ evaluate: evaluate("metal") }, manager)).status).toBe(200);
        for (const role of ["writer", "sales_showroom", undefined]) {
          const { headers } = await staffUser(container, role);
          expect([role, (await run({ evaluate: evaluate("metal") }, headers)).status]).toEqual([
            role,
            403,
          ]);
        }
      });

      it("save: builder.edit only, audited with before and after, revalidates the ready-made prices; stored quotations keep their prices", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const before = await saved();

        // A quotation sent before the change.
        const quotations = container.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        const lines = [
          {
            variant_id: variant.cam,
            title: "HDCVI Dome 2MP",
            quantity: 2,
            unit_price: 1450,
            total: 2900,
          },
        ];
        const installation = { mode: "band", amount: 1500, extras: [], quoted_separately: [] };
        const [quote] = (await quotations.createQuotations([
          {
            number: "Q-2026-99001",
            customer_id: "cus_builder_rules",
            title: "Home 2-camera package",
            request: { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } },
            lines,
            installation,
            subtotal: 2900,
            total: 4400,
            quoted_at: new Date(),
            expires_at: new Date(Date.now() + 7 * 86_400_000),
          },
        ] as never)) as unknown as { id: string }[];

        const value = {
          ...before,
          target_days: 45,
          installation: { ...before.installation, bands: [{ up_to: 15000, price: 2500 }] },
        };
        // Manager reads the rules (settings.view) but cannot change them (no builder.edit).
        expect((await api.get("/admin/settings/builder", opts(manager.headers))).status).toBe(200);
        expect(
          (await api.post("/admin/settings/builder", { value }, opts(manager.headers))).status,
        ).toBe(403);
        // Server-side validation with the shared schema.
        const bad = await api.post(
          "/admin/settings/builder",
          { value: { ...value, poe_spare_percent: 101 } },
          opts(owner.headers),
        );
        expect(bad.status).toBe(400);
        expect(JSON.stringify(bad.data)).toContain("poe_spare_percent");
        expect(await saved()).toEqual(before);
        // Only the builder revalidations count (product subscribers may revalidate too).
        const builderCalls = () => storefront.bodies.filter((b) => b.tags.includes("builder"));
        expect(builderCalls()).toEqual([]);

        const ok = await api.post("/admin/settings/builder", { value }, opts(owner.headers));
        expect(ok.status).toBe(200);
        expect(await saved()).toEqual(value);

        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { action: "settings.builder.update" },
            { order: { created_at: "DESC" }, take: 1 },
          );
        expect(entry).toMatchObject({
          entity_type: "shop_setting",
          entity_id: "builder",
          actor_user_id: owner.user.id,
        });
        expect((entry!.before as { target_days: number }).target_days).toBe(before.target_days);
        expect((entry!.after as { target_days: number }).target_days).toBe(45);
        expect((entry!.after as typeof value).installation.bands).toEqual([
          { up_to: 15000, price: 2500 },
        ]);

        // New builds follow at once.
        const now = await api.post(TEST, { quick: [SAMPLE] }, opts(owner.headers));
        expect(now.data.results[0].installation.amount).toBe(2500);

        // The storefront drops the cached ready-made package prices (home page and builder hub).
        await new Promise((r) => setTimeout(r, 300));
        expect(builderCalls()).toEqual([{ tags: ["builder"], paths: ["/", "/package-builder"] }]);

        // The quotation sent earlier is unchanged.
        const after = await quotations.retrieveQuotation(quote!.id);
        expect(after).toMatchObject({ subtotal: 2900, total: 4400, lines, installation });
      });
    });
  },
});
