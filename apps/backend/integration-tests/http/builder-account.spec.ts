import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBuilderCache } from "../../src/lib/builder";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { fileNeed } from "../../src/lib/rbac/route-table";

jest.setTimeout(300 * 1000);

// Saved builder packages and quotations (issues 607, 225; owner, 21 Dec 2026). The builder is
// switched on for this backend only, as in builder-cart.spec.ts.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true, installation: true } };
    },
  };
});

// Lets a test change prices between Accept's check and the cart route's own pricing (review L1).
const beforeAdd: { run?: () => Promise<void>; removeFails?: boolean } = {};
jest.mock("../../src/lib/builder/cart-package", () => {
  const actual = jest.requireActual("../../src/lib/builder/cart-package");
  return {
    ...actual,
    addPackage: async (...args: unknown[]) => {
      await beforeAdd.run?.();
      return actual.addPackage(...args);
    },
    removePackage: async (...args: unknown[]) => {
      if (beforeAdd.removeFails) throw new Error("remove failed (test)");
      return actual.removePackage(...args);
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PACKAGES = "/store/customers/me/packages";
const QUOTES = "/store/customers/me/quotations";
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };

type Opts = { headers: Record<string, string>; validateStatus: () => boolean };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("saved packages and quotations (#607, #225)", () => {
      let store: Record<string, string>;
      let regionId: string;
      let variant: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        beforeAdd.run = undefined;
        beforeAdd.removeFails = false;
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const word = ["saved", "pkg", "607"].join("-");
      async function signUp(phone: string): Promise<Opts> {
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test` },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        return {
          headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
      }
      const save = (who: Opts, body: Record<string, unknown> = { name: "Home kit", request }) =>
        api.post(PACKAGES, body, who);
      const quote = (who: Opts, id: string) =>
        api.post(`${PACKAGES}/${id}/quote`, { locale: "en" }, who);
      const cartOf = async (who: Opts) =>
        (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id as string;
      const setPrice = async (variantId: string, amount: number) => {
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variantId },
            update: { prices: [{ currency_code: "bdt", amount }] },
          },
        });
        resetBuilderCache();
      };
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });

      it("saves a package priced by the server and lists it with today's price and delta", async () => {
        const me = await signUp("01711060701");
        const res = await save(me, {
          name: "  Home kit ",
          request: { ...request, seen_prices: { [variant.cam!]: 1 } },
        });
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^201 /);
        const pkg = res.data.package;
        expect(pkg).toMatchObject({
          name: "Home kit",
          builder: "cctv",
          state: "draft",
          quotation: null,
          saved: { status: "ok" },
          current: { status: "ok", delta: 0 },
        });
        expect(pkg.saved.total).toBe(pkg.current.total);
        // The parts the engine chose are kept, so the package reopens the same; seen prices are not.
        expect(pkg.request).toEqual({
          answers: request.answers,
          picks: expect.objectContaining({ recorder: { variant_id: variant.xvr, quantity: 1 } }),
        });
        // Never a cost or margin.
        expect(JSON.stringify(pkg)).not.toMatch(/cost|margin/i);

        await setPrice(variant.cam!, 1250); // 2 cameras, ৳400 cheaper
        const list = await api.get(PACKAGES, me);
        expect(list.status).toBe(200);
        expect(list.data.packages).toHaveLength(1);
        expect(list.data.packages[0]).toMatchObject({
          id: pkg.id,
          current: { total: pkg.saved.total - 400, delta: -400 },
        });
      });

      it("customer A cannot read, change, quote, delete or accept B's packages and quotations", async () => {
        const a = await signUp("01711060702");
        const b = await signUp("01711060703");
        const pkg = (await save(b)).data.package;
        const q = (await quote(b, pkg.id)).data.quotation;
        expect(q.number).toMatch(/^Q-\d{4}-\d{5}$/);

        expect((await api.get(PACKAGES, a)).data.packages).toEqual([]);
        expect((await api.get(QUOTES, a)).data.quotations).toEqual([]);
        expect((await api.get(`${PACKAGES}/${pkg.id}`, a)).status).toBe(404);
        expect((await api.post(`${PACKAGES}/${pkg.id}`, { name: "Mine" }, a)).status).toBe(404);
        expect((await quote(a, pkg.id)).status).toBe(404);
        expect((await api.delete(`${PACKAGES}/${pkg.id}`, a)).status).toBe(404);
        expect((await api.get(`${QUOTES}/${q.id}`, a)).status).toBe(404);
        expect((await api.get(`${QUOTES}/${q.id}/pdf`, a)).status).toBe(404);
        const aCart = await cartOf(a);
        expect((await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: aCart }, a)).status).toBe(
          404,
        );

        // B's rows are untouched.
        expect((await api.get(`${PACKAGES}/${pkg.id}`, b)).data.package.name).toBe("Home kit");
        expect((await api.get(`${QUOTES}/${q.id}`, b)).data.quotation.status).toBe("quoted");
        // And B cannot accept into A's cart.
        const intoA = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: aCart }, b);
        expect([intoA.status, intoA.data.code]).toEqual([409, "cart_not_yours"]);
      });

      it("guests get 401 on every route", async () => {
        const guest = { headers: store, ...ok };
        for (const [method, path] of [
          ["get", PACKAGES],
          ["post", PACKAGES],
          ["get", `${PACKAGES}/spkg_x`],
          ["post", `${PACKAGES}/spkg_x/quote`],
          ["get", QUOTES],
          ["get", `${QUOTES}/quo_x`],
          ["get", `${QUOTES}/quo_x/pdf`],
          ["post", `${QUOTES}/quo_x/accept`],
        ] as const) {
          const res =
            method === "get" ? await api.get(path, guest) : await api.post(path, {}, guest);
          expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 401`);
        }
      });

      it("rejects invalid bodies (strict): unknown keys, empty names, prices from the browser", async () => {
        const me = await signUp("01711060704");
        for (const body of [
          { name: "", request },
          { name: "x".repeat(81), request },
          { name: "Kit", request, total: 1 },
          { name: "Kit", request: { ...request, lines: [] } },
          { name: "Kit" },
        ]) {
          expect((await save(me, body)).status).toBe(400);
        }
        const pkg = (await save(me)).data.package;
        expect((await api.post(`${PACKAGES}/${pkg.id}`, {}, me)).status).toBe(400);
        expect((await api.post(`${PACKAGES}/${pkg.id}`, { customer_id: "x" }, me)).status).toBe(
          400,
        );
        expect((await api.post(`${PACKAGES}/${pkg.id}/quote`, { locale: "fr" }, me)).status).toBe(
          400,
        );
        const q = (await quote(me, pkg.id)).data.quotation;
        for (const body of [{}, { cart_id: "c", accept_total: -1 }, { cart_id: "c", price: 1 }]) {
          expect((await api.post(`${QUOTES}/${q.id}/accept`, body, me)).status).toBe(400);
        }
      });

      it("renames and re-saves a package, deletes it; an incomplete package is a draft with no quote", async () => {
        const me = await signUp("01711060705");
        const pkg = (await save(me)).data.package;
        const renamed = await api.post(`${PACKAGES}/${pkg.id}`, { name: "Shop kit" }, me);
        expect(renamed.data.package).toMatchObject({ name: "Shop kit", saved: pkg.saved });

        const tooMany = { answers: { place: "home", cameras: { indoor: 9, outdoor: 0 } } };
        const draft = (await save(me, { name: "Big", request: tooMany })).data.package;
        expect(draft).toMatchObject({ saved: { status: "incomplete" }, state: "draft" });
        const refused = await quote(me, draft.id);
        expect(refused.status).toBe(409);
        expect(refused.data).toMatchObject({ code: "package_not_ready", status: "incomplete" });

        const del = await api.delete(`${PACKAGES}/${pkg.id}`, me);
        expect(del.data).toMatchObject({ id: pkg.id, deleted: true });
        expect((await api.get(`${PACKAGES}/${pkg.id}`, me)).status).toBe(404);
        // Deleted for good, not soft-deleted (review L4).
        const left = await getContainer()
          .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
          .listSavedPackages({ id: pkg.id }, { withDeleted: true });
        expect(left).toEqual([]);
      });

      it("saving over a package replaces its answers: one left out is gone", async () => {
        const me = await signUp("01711060715");
        const wishes = { ...request.answers, target_days: 45 };
        const pkg = (await save(me, { name: "Home kit", request: { answers: wishes } })).data
          .package;
        expect(pkg.request.answers).toEqual(wishes);
        const res = await api.post(`${PACKAGES}/${pkg.id}`, { name: "Shop kit", request }, me);
        expect(res.data.package.name).toBe("Shop kit");
        expect(res.data.package.request.answers).toEqual(request.answers);
        const again = await api.get(`${PACKAGES}/${pkg.id}`, me);
        expect(again.data.package.request.answers).toEqual(request.answers);
        expect(again.data.package.saved).toEqual(res.data.package.saved);

        // Another customer's: refused by the route, and by the write itself.
        const other = await signUp("01711060716");
        const taken = { name: "Mine now", request };
        const path = `${PACKAGES}/${pkg.id}`;
        expect((await api.post(path, taken, { ...other, ...ok })).status).toBe(404);
        const { customer } = (await api.get("/store/customers/me", other)).data;
        await expect(
          getContainer()
            .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
            .replaceSavedPackage({ id: pkg.id, customer_id: customer.id, ...taken }),
        ).rejects.toThrow("Package not found");
        expect((await api.get(path, me)).data.package).toEqual(again.data.package);
      });

      it("asking again at the same prices gives the same quotation; a new price, a new one", async () => {
        const me = await signUp("01711060711");
        const pkg = (await save(me)).data.package;
        const first = await quote(me, pkg.id);
        expect(first.status).toBe(201);
        const again = await quote(me, pkg.id);
        expect(again.status).toBe(200);
        expect(again.data.quotation.id).toBe(first.data.quotation.id);
        // Another language is another PDF.
        const bn = await api.post(`${PACKAGES}/${pkg.id}/quote`, { locale: "bn" }, me);
        expect(bn.status).toBe(201);
        await setPrice(variant.disk!, 3600);
        const repriced = await quote(me, pkg.id);
        expect(repriced.status).toBe(201);
        expect(repriced.data.quotation.id).not.toBe(first.data.quotation.id);
        expect(repriced.data.quotation.total).toBe(first.data.quotation.total + 100);
        expect((await api.get(QUOTES, me)).data.quotations).toHaveLength(3);
      });

      it("at most 20 new quotations a day per customer: then 429 quotation_limit", async () => {
        const me = await signUp("01711060712");
        const pkg = (await save(me)).data.package;
        const customerId = (await api.get("/store/customers/me", me)).data.customer.id as string;
        const svc = getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        const now = Date.now();
        await svc.createQuotations(
          Array.from({ length: 20 }, (_, i) => ({
            number: `Q-2026-9${String(i).padStart(4, "0")}`,
            customer_id: customerId,
            title: "Old",
            lines: [] as unknown as Record<string, unknown>,
            subtotal: 1,
            total: 1,
            quoted_at: new Date(now - i * 60_000),
            expires_at: new Date(now + 86_400_000),
          })),
        );
        const capped = await quote(me, pkg.id);
        expect(capped.status).toBe(429);
        expect(capped.data.code).toBe("quotation_limit");
        // Another customer is not affected.
        const other = await signUp("01711060713");
        expect((await quote(other, (await save(other)).data.package.id)).status).toBe(201);
      });

      it("at most 50 saved packages, even when saves arrive in parallel (issue 1506)", async () => {
        const me = await signUp("01711060790");
        const first = (await save(me)).data.package;
        const customerId = (await api.get("/store/customers/me", me)).data.customer.id as string;
        const svc = getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        await svc.createSavedPackages(
          Array.from({ length: 45 }, (_, i) => ({
            customer_id: customerId,
            name: `Old ${i}`,
            request: first.request,
            total_at_save: first.saved.total,
            lines_at_save: first.saved.lines,
            status_at_save: "ok" as const,
          })),
        );
        // 46 saved: 8 saves at once, so the early count lets all of them through to the insert.
        const tries = await Promise.all(
          Array.from({ length: 8 }, (_, i) => save(me, { name: `Parallel ${i}`, request })),
        );
        const statuses = tries.map((r) => r.status).sort();
        expect(statuses).toEqual([201, 201, 201, 201, 400, 400, 400, 400]);
        for (const r of tries.filter((t) => t.status === 400)) {
          expect(r.data.message).toMatch(/up to 50 packages/);
        }
        const [, count] = await svc.listAndCountSavedPackages({ customer_id: customerId });
        expect(count).toBe(50);
        // Another customer is not affected.
        const other = await signUp("01711060791");
        expect((await save(other)).status).toBe(201);
      });

      it("a quotation: number, 7 days to accept, a private PDF for its owner, audited", async () => {
        const me = await signUp("01711060706");
        const pkg = (await save(me)).data.package;
        const res = await quote(me, pkg.id);
        expect(res.status).toBe(201);
        const q = res.data.quotation;
        expect(q).toMatchObject({
          title: "Home kit",
          source: "builder",
          status: "quoted",
          saved_package_id: pkg.id,
          total: pkg.saved.total,
          has_pdf: true,
        });
        const days = (Date.parse(q.expires_at) - Date.parse(q.quoted_at)) / 86_400_000;
        expect(days).toBeGreaterThan(7);
        expect(days).toBeLessThanOrEqual(8);
        // No storage id or URL in the API.
        expect(JSON.stringify(q)).not.toMatch(/pdf_file_id|builder-quotation-|https?:/);
        const row = await getContainer()
          .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
          .retrieveQuotation(q.id);
        expect(row.pdf_file_id).toMatch(/builder-quotation-[0-9a-f-]+\.pdf$/);
        // The key the real writer stored gets the quote board's key, not the export key (issue 1523).
        expect(fileNeed(row.pdf_file_id!)).toEqual({ all: ["demand.view"] });

        const pdf = await api.get(`${QUOTES}/${q.id}/pdf`, { ...me, responseType: "arraybuffer" });
        expect(pdf.status).toBe(200);
        expect(pdf.headers["content-type"]).toBe("application/pdf");
        expect(pdf.headers["cache-control"]).toBe("no-store");
        expect(pdf.headers["content-disposition"]).toBe(`attachment; filename="${q.number}.pdf"`);
        expect(Buffer.from(pdf.data).subarray(0, 5).toString()).toBe("%PDF-");

        const listed = (await api.get(PACKAGES, me)).data.packages[0];
        expect(listed).toMatchObject({
          state: "quoted",
          quotation: { id: q.id, number: q.number, status: "quoted" },
        });
        const [entry] = await audits("quotation.create");
        expect(entry).toMatchObject({
          entity_id: q.id,
          actor_role: "customer",
          actor_user_id: null,
        });
      });

      it("an expired quotation is shown as expired and cannot be accepted", async () => {
        const me = await signUp("01711060707");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        await getContainer()
          .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
          .updateQuotations({ id: q.id, expires_at: new Date(Date.now() - 1000) });
        expect((await api.get(`${QUOTES}/${q.id}`, me)).data.quotation.status).toBe("expired");
        expect((await api.get(PACKAGES, me)).data.packages[0].state).toBe("draft");
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: await cartOf(me) }, me);
        expect(res.status).toBe(409);
        expect(res.data.code).toBe("quotation_expired");
      });

      it("accept adds the package to the customer's cart once, at today's prices", async () => {
        const me = await signUp("01711060708");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        const cartId = await cartOf(me);
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        expect(res.data).toMatchObject({ cart_id: cartId, quotation: { status: "accepted" } });
        const items = (await api.get(`/store/carts/${cartId}`, me)).data.cart.items as {
          variant_id: string;
          unit_price: number;
          is_custom_price?: boolean;
          metadata?: { package?: { id: string } };
        }[];
        expect(items.length).toBeGreaterThan(0);
        expect(items.every((l) => l.metadata?.package?.id === res.data.package_id)).toBe(true);
        expect(items.every((l) => !l.is_custom_price)).toBe(true);
        const sum = (items as unknown as { unit_price: number; quantity: number }[]).reduce(
          (s, l) => s + l.unit_price * l.quantity,
          0,
        );
        expect(sum).toBe(q.subtotal);

        const again = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(again.status).toBe(409);
        expect(again.data.code).toBe("quotation_accepted");
        const [entry] = await audits("quotation.accept");
        expect(entry).toMatchObject({ entity_id: q.id, actor_role: "customer" });
      });

      it("a new package needs the margin of its price; a quotation keeps the limit on the cost (issue 2167)", async () => {
        const me = await signUp("01711060767");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        const line = q.lines[0] as { variant_id: string; unit_price: number };
        const container = getContainer();
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        await settings.createShopSettings({ key: "pricing", value: { min_margin_pct: 10 } });
        const costs = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const [cost] = await costs.createVariantCosts([
          { variant_id: line.variant_id, cost_amount: line.unit_price / 1.05, source: "manual" },
        ]);
        const accept = async () =>
          api.post(`${QUOTES}/${q.id}/accept`, { cart_id: await cartOf(me) }, me);
        const sell = async () =>
          api.post(
            `/store/carts/${await cartOf(me)}/packages`,
            { source: { kind: "evaluate", request } },
            me,
          );
        resetBuilderCache();
        expect((await accept()).data.code).toBe("package_not_ready"); // 5% on the cost
        // 10.5% on the cost is 9.5% of the price
        await costs.updateVariantCosts({ id: cost!.id, cost_amount: line.unit_price / 1.105 });
        resetBuilderCache();
        expect((await sell()).status).toBe(409);
        expect((await accept()).status).toBe(200);
      });

      it("quantity tier prices (issue 1510): the quote is priced at the tier and equals the cart after Accept", async () => {
        // 2 cameras reach a 2+ tier (৳1,300 instead of ৳1,450).
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variant.cam! },
            update: {
              prices: [
                { currency_code: "bdt", amount: 1450 },
                { currency_code: "bdt", amount: 1300, min_quantity: 2 },
              ],
            },
          },
        });
        resetBuilderCache();
        const me = await signUp("01711060715");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        const cam = q.lines.find((l: { variant_id: string }) => l.variant_id === variant.cam);
        expect(cam).toMatchObject({ quantity: 2, unit_price: 1300, total: 2600 });
        expect(q.total).toBe(pkg.saved.total);
        const cartId = await cartOf(me);
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const items = (await api.get(`/store/carts/${cartId}`, me)).data.cart.items as {
          unit_price: number;
          quantity: number;
        }[];
        expect(items.reduce((n, l) => n + l.unit_price * l.quantity, 0)).toBe(q.subtotal);
      });

      it("accept after a price change: 409 price_changed per line, then the confirmed total", async () => {
        const me = await signUp("01711060709");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        await setPrice(variant.xvr!, 3500);
        const cartId = await cartOf(me);

        const changed = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(changed.status).toBe(409);
        expect(changed.data).toMatchObject({
          code: "price_changed",
          quoted_total: q.total,
          total: q.total + 200,
          changes: [
            {
              role: "recorder",
              variant_id: variant.xvr,
              from: { quantity: 1, unit_price: 3300 },
              to: { quantity: 1, unit_price: 3500 },
            },
          ],
        });
        // The old total does not confirm; nothing was added.
        const stale = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: cartId, accept_total: q.total },
          me,
        );
        expect(stale.data.code).toBe("price_changed");
        expect((await api.get(`/store/carts/${cartId}`, me)).data.cart.items).toEqual([]);

        const confirmed = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: cartId, accept_total: q.total + 200 },
          me,
        );
        expect(confirmed.status).toBe(200);
        const recorder = (await api.get(`/store/carts/${cartId}`, me)).data.cart.items.find(
          (l: { variant_id: string }) => l.variant_id === variant.xvr,
        );
        expect(recorder.unit_price).toBe(3500);
        const [entry] = await audits("quotation.accept");
        expect(entry!.before).toMatchObject({ total: q.total });
        expect(entry!.after).toMatchObject({ total: q.total + 200 });
        expect(entry!.after).not.toHaveProperty("cart_id");
      });

      it("accept: a price change while adding to the cart takes the package out again (review L1)", async () => {
        const me = await signUp("01711060714");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        const cartId = await cartOf(me);
        beforeAdd.run = async () => {
          beforeAdd.run = undefined;
          await setPrice(variant.xvr!, 3400);
        };
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "price_changed", total: q.total + 100 });
        expect((await api.get(`/store/carts/${cartId}`, me)).data.cart.items).toEqual([]);
        expect((await api.get(`${QUOTES}/${q.id}`, me)).data.quotation.status).toBe("quoted");
        expect(await audits("quotation.accept")).toHaveLength(0);
        // Confirming today's total then goes through.
        const ok2 = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: cartId, accept_total: q.total + 100 },
          me,
        );
        expect(ok2.status).toBe(200);
      });

      it("accept: when taking the package out fails, the quotation is still released (review R1)", async () => {
        const me = await signUp("01711060716");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        beforeAdd.run = async () => {
          beforeAdd.run = undefined;
          await setPrice(variant.xvr!, 3400);
        };
        beforeAdd.removeFails = true;
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: await cartOf(me) }, me);
        expect(res.status).toBeGreaterThanOrEqual(500);
        expect((await api.get(`${QUOTES}/${q.id}`, me)).data.quotation.status).toBe("quoted");
        expect(await audits("quotation.accept")).toHaveLength(0);
      });

      it("accept: a lower quantity-tier price in the cart is accepted in one call", async () => {
        const me = await signUp("01711060717");
        const pkg = (await save(me)).data.package; // 2 cameras
        const q = (await quote(me, pkg.id)).data.quotation;
        // From 2 cameras the cart charges ৳1,400 each; the engine prices one unit (৳1,450).
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variant.cam! },
            update: {
              prices: [
                { currency_code: "bdt", amount: 1450 },
                { currency_code: "bdt", amount: 1400, min_quantity: 2 },
              ],
            },
          },
        });
        resetBuilderCache();
        const cartId = await cartOf(me);
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, me);
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const cam = (await api.get(`/store/carts/${cartId}`, me)).data.cart.items.find(
          (l: { variant_id: string }) => l.variant_id === variant.cam,
        );
        expect(cam).toMatchObject({ quantity: 2, unit_price: 1400 });
        // Issue 1510: the engine prices the tier too, so the cart is today's total (no loop).
        const items = (await api.get(`/store/carts/${cartId}`, me)).data.cart.items as {
          unit_price: number;
          quantity: number;
        }[];
        expect(items.reduce((n, l) => n + l.unit_price * l.quantity, 0)).toBe(q.subtotal - 100);
        const [entry] = await audits("quotation.accept");
        expect(entry!.after).toMatchObject({ total: q.total - 100 });
      });

      it("audit rows for customers hold no IP or browser (review M1)", async () => {
        const me = await signUp("01711060715");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: await cartOf(me) }, me);
        for (const action of ["quotation.create", "quotation.accept"]) {
          const [entry] = await audits(action);
          expect(entry).toMatchObject({ actor_role: "customer", ip: null, user_agent: null });
        }
      });

      it("builder off: package routes and accept are 404; quotations stay readable", async () => {
        const me = await signUp("01711060710");
        const pkg = (await save(me)).data.package;
        const q = (await quote(me, pkg.id)).data.quotation;
        await setPackageBuilderSwitch(getContainer(), false);
        expect((await api.get(PACKAGES, me)).status).toBe(404);
        expect((await save(me)).status).toBe(404);
        expect((await quote(me, pkg.id)).status).toBe(404);
        expect((await api.get(QUOTES, me)).data.quotations).toHaveLength(1);
        expect((await api.get(`${QUOTES}/${q.id}/pdf`, me)).status).toBe(200);
        const accept = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: await cartOf(me) },
          me,
        );
        expect(accept.status).toBe(404);
      });
    });
  },
});
