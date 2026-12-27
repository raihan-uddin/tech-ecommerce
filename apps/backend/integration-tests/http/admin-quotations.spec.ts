import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBuilderCache } from "../../src/lib/builder";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// Staff quotations (#607 PR 2, Figma F-33 B2B): admin routes on the Demand board's keys, lines
// priced live, cancel, the request link, and the customer's Accept of a staff quotation.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const ADMIN = "/admin/quotations";
const QUOTES = "/store/customers/me/quotations";

type Opts = { headers: Record<string, string>; validateStatus: () => boolean };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff quotations (#607)", () => {
      let store: Record<string, string>;
      let regionId: string;
      let locationId: string;
      let variant: Record<string, string>;
      let sales: Opts & { user: { id: string } };
      let warehouse: Opts;
      let accounts: Opts;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        locationId = seeded.locationIds[0]!;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
        const as = async (role: string) => {
          const s = await staffUser(container, role);
          return { headers: s.headers, user: s.user, ...ok };
        };
        sales = await as("sales_showroom"); // demand.view + demand.edit + customers.view
        warehouse = await as("warehouse_stock"); // demand.view only
        accounts = await as("accounts"); // no demand keys
      });

      const word = ["staff", "quote", "607"].join("-");
      async function signUp(phone: string) {
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test`, first_name: "Karim" },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        const opts = {
          headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
        const id = (await api.get("/store/customers/me", opts)).data.customer.id as string;
        return { ...opts, id };
      }
      const create = (who: Opts, body: Record<string, unknown>) => api.post(ADMIN, body, who);
      const body = (customer_id: string, extra: Record<string, unknown> = {}) => ({
        customer_id,
        title: "Office cameras",
        locale: "en",
        lines: [
          { variant_id: variant.cam, quantity: 3 },
          { variant_id: variant.xvr, quantity: 1 },
        ],
        ...extra,
      });
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });
      const cartOf = async (who: Opts) =>
        (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id as string;
      /** Makes a product's stock tracked; returns how to change it. */
      const trackStock = async (variant_id: string, stocked_quantity: number) => {
        const container = getContainer();
        const inventory = container.resolve(Modules.INVENTORY);
        const item = await inventory.createInventoryItems({ sku: "QUOTE-CAM" });
        const at = { inventory_item_id: item.id, location_id: locationId };
        await inventory.createInventoryLevels([{ ...at, stocked_quantity }]);
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.PRODUCT]: { variant_id },
          [Modules.INVENTORY]: { inventory_item_id: item.id },
          data: { required_quantity: 1 },
        });
        await container
          .resolve(Modules.PRODUCT)
          .updateProductVariants(variant_id, { manage_inventory: true });
        return (stocked: number) =>
          inventory.updateInventoryLevels([{ ...at, stocked_quantity: stocked }]);
      };
      const setPrice = async (variantId: string, amount: number) => {
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variantId },
            update: { prices: [{ currency_code: "bdt", amount }] },
          },
        });
        resetBuilderCache();
      };

      it("staff quote a customer's request: priced live, audited, shown on the request and in the account", async () => {
        const customer = await signUp("01711060801");
        const request = await getContainer()
          .resolve<DemandModuleService>(DEMAND_MODULE)
          .createProductRequests({
            customer_id: customer.id,
            product_text: "Cameras for our office",
            quantity: 3,
            name: "Karim",
            phone: "01711060801",
          });
        const res = await create(sales, body(customer.id, { request_id: request.id }));
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^201 /);
        const q = res.data.quotation;
        expect(q).toMatchObject({
          source: "staff",
          status: "quoted",
          title: "Office cameras",
          request_id: request.id,
          created_by: sales.user.id,
          subtotal: 3 * 1450 + 3300,
          total: 3 * 1450 + 3300,
          has_pdf: true,
          customer: { email: "01711060801@example.test", first_name: "Karim" },
        });
        expect(q.number).toMatch(/^Q-\d{4}-\d{5}$/);
        expect(q.lines).toEqual([
          expect.objectContaining({ variant_id: variant.cam, quantity: 3, unit_price: 1450 }),
          expect.objectContaining({ variant_id: variant.xvr, quantity: 1, unit_price: 3300 }),
        ]);
        expect(JSON.stringify(q)).not.toMatch(/pdf_file_id|builder-quotation-|cost|margin/);
        const [entry] = await audits("quotation.create");
        expect(entry).toMatchObject({ entity_id: q.id, actor_user_id: sales.user.id });
        expect(entry!.after).toMatchObject({
          source: "staff",
          title: "Office cameras",
          request_id: request.id,
        });

        // The customer sees it, and the request shows its number.
        const mine = (await api.get(QUOTES, customer)).data.quotations;
        expect(mine).toEqual([expect.objectContaining({ id: q.id, source: "staff" })]);
        const requests = (await api.get("/store/demand/requests", customer)).data.requests;
        expect(requests[0].quotation).toEqual({
          id: q.id,
          number: q.number,
          status: "quoted",
          total: q.total,
        });
        const pdf = await api.get(`${QUOTES}/${q.id}/pdf`, {
          ...customer,
          responseType: "arraybuffer",
        });
        expect(Buffer.from(pdf.data).subarray(0, 5).toString()).toBe("%PDF-");
      });

      it("permissions: no demand keys → 403; demand.view reads without contacts and cannot write", async () => {
        const customer = await signUp("01711060802");
        const q = (await create(sales, body(customer.id))).data.quotation;
        for (const [method, path] of [
          ["get", ADMIN],
          ["get", `${ADMIN}/${q.id}`],
          ["get", `${ADMIN}/${q.id}/pdf`],
          ["post", ADMIN],
          ["post", `${ADMIN}/${q.id}/cancel`],
        ] as const) {
          const res =
            method === "get" ? await api.get(path, accounts) : await api.post(path, {}, accounts);
          expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
        }
        const listed = await api.get(ADMIN, warehouse);
        expect(listed.status).toBe(200);
        expect(listed.data.quotations[0]).toMatchObject({ id: q.id, customer: null });
        expect(JSON.stringify(listed.data)).not.toContain("example.test");
        expect((await api.get(`${ADMIN}/${q.id}`, warehouse)).data.quotation.customer).toBeNull();
        expect((await create(warehouse, body(customer.id))).status).toBe(403);
        expect((await api.post(`${ADMIN}/${q.id}/cancel`, {}, warehouse)).status).toBe(403);
        // Customers cannot use the admin routes at all.
        expect((await api.get(ADMIN, customer)).status).toBe(401);
      });

      it("validation: strict body, account customers only, own requests only, live products only", async () => {
        const customer = await signUp("01711060803");
        const other = await signUp("01711060804");
        const otherRequest = await getContainer()
          .resolve<DemandModuleService>(DEMAND_MODULE)
          .createProductRequests({ customer_id: other.id, name: "X", phone: "01711060804" });
        for (const bad of [
          body(customer.id, { total: 1 }),
          body(customer.id, { lines: [] }),
          body(customer.id, { lines: [{ variant_id: variant.cam, quantity: 1, unit_price: 1 }] }),
          body(customer.id, {
            lines: [
              { variant_id: variant.cam, quantity: 1 },
              { variant_id: variant.cam, quantity: 2 },
            ],
          }),
          body(customer.id, { lines: [{ variant_id: variant.cam, quantity: 0 }] }),
          body(customer.id, { locale: "fr" }),
          body(customer.id, { title: "" }),
        ]) {
          expect((await create(sales, bad)).status).toBe(400);
        }
        expect((await create(sales, body("cus_missing"))).status).toBe(400);
        const notHers = await create(sales, body(customer.id, { request_id: otherRequest.id }));
        expect(notHers.status).toBe(400);
        const unavailable = await create(
          sales,
          body(customer.id, {
            lines: [
              { variant_id: variant.draft, quantity: 1 },
              { variant_id: variant.cheap, quantity: 1 },
              { variant_id: "variant_missing", quantity: 1 },
            ],
          }),
        );
        expect(unavailable.status).toBe(400);
        expect(unavailable.data).toMatchObject({
          code: "lines_unavailable",
          problems: [
            { variant_id: variant.draft, reason: "not_found" },
            { variant_id: variant.cheap, reason: "out_of_stock" },
            { variant_id: "variant_missing", reason: "not_found" },
          ],
        });
        expect(await audits("quotation.create")).toHaveLength(0);
      });

      it("only products in the shop's sales channel can be quoted (re-check L2)", async () => {
        const customer = await signUp("01711060810");
        // Published and priced, but in no sales channel of this shop.
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: "Other channel camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 999 }],
                  },
                ],
              },
            ],
          },
        });
        const outside = result[0]!.variants![0]!.id;
        const res = await create(
          sales,
          body(customer.id, { lines: [{ variant_id: outside, quantity: 1 }] }),
        );
        expect(res.status).toBe(400);
        expect(res.data).toMatchObject({
          code: "lines_unavailable",
          problems: [{ variant_id: outside, reason: "not_found" }],
        });
      });

      it("the admin PDF is streamed and audited; list filters by status, customer and number", async () => {
        const customer = await signUp("01711060805");
        const other = await signUp("01711060806");
        const a = (await create(sales, body(customer.id))).data.quotation;
        const b = (await create(sales, body(other.id))).data.quotation;
        await getContainer()
          .resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE)
          .updateQuotations({ id: b.id, expires_at: new Date(Date.now() - 1000) });

        const pdf = await api.get(`${ADMIN}/${a.id}/pdf`, {
          ...warehouse,
          responseType: "arraybuffer",
        });
        expect(pdf.status).toBe(200);
        expect(pdf.headers["cache-control"]).toBe("no-store");
        expect(Buffer.from(pdf.data).subarray(0, 5).toString()).toBe("%PDF-");
        expect((await audits("quotation.pdf_download"))[0]).toMatchObject({ entity_id: a.id });

        const ids = async (query: string) =>
          ((await api.get(`${ADMIN}?${query}`, sales)).data.quotations as { id: string }[]).map(
            (q) => q.id,
          );
        expect(await ids("status=expired")).toEqual([b.id]);
        expect(await ids("status=quoted")).toEqual([a.id]);
        expect((await ids("status=quoted,expired")).sort()).toEqual([a.id, b.id].sort());
        expect(await ids(`customer_id=${other.id}`)).toEqual([b.id]);
        expect(await ids(`q=${a.number}`)).toEqual([a.id]);
        expect((await api.get(`${ADMIN}?status=nope`, sales)).status).toBe(400);
      });

      it("cancel: only while quoted, audited; the customer can no longer accept", async () => {
        const customer = await signUp("01711060807");
        const q = (await create(sales, body(customer.id))).data.quotation;
        const res = await api.post(`${ADMIN}/${q.id}/cancel`, {}, sales);
        expect(res.status).toBe(200);
        expect(res.data.quotation.status).toBe("cancelled");
        expect((await audits("quotation.cancel"))[0]).toMatchObject({
          entity_id: q.id,
          actor_user_id: sales.user.id,
        });
        expect((await api.post(`${ADMIN}/${q.id}/cancel`, {}, sales)).status).toBe(400);
        expect((await api.post(`${ADMIN}/${q.id}/cancel`, { reason: "x" }, sales)).status).toBe(
          400,
        );
        const accept = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: await cartOf(customer) },
          customer,
        );
        expect(accept.status).toBe(409);
        expect(accept.data.code).toBe("quotation_cancelled");
        expect((await api.post(`${ADMIN}/quo_missing/cancel`, {}, sales)).status).toBe(404);
      });

      it("the customer accepts a staff quotation (builder off too): plain lines at live prices", async () => {
        await setPackageBuilderSwitch(getContainer(), false);
        const customer = await signUp("01711060808");
        const q = (await create(sales, body(customer.id))).data.quotation;
        await setPrice(variant.cam!, 1500);
        const cartId = await cartOf(customer);

        const changed = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, customer);
        expect(changed.status).toBe(409);
        expect(changed.data).toMatchObject({
          code: "price_changed",
          total: q.total + 150,
          changes: [
            {
              variant_id: variant.cam,
              from: { quantity: 3, unit_price: 1450 },
              to: { quantity: 3, unit_price: 1500 },
            },
          ],
        });
        const res = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: cartId, accept_total: q.total + 150 },
          customer,
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        expect(res.data).toMatchObject({ package_id: null, quotation: { status: "accepted" } });
        const items = (await api.get(`/store/carts/${cartId}`, customer)).data.cart.items as {
          variant_id: string;
          quantity: number;
          unit_price: number;
          is_custom_price?: boolean;
          metadata?: Record<string, unknown> | null;
        }[];
        expect(items.map((l) => [l.variant_id, l.quantity, l.unit_price]).sort()).toEqual(
          [
            [variant.cam, 3, 1500],
            [variant.xvr, 1, 3300],
          ].sort(),
        );
        expect(items.every((l) => !l.is_custom_price && !l.metadata?.package)).toBe(true);
        // Accepted quotations cannot be cancelled.
        expect((await api.post(`${ADMIN}/${q.id}/cancel`, {}, sales)).status).toBe(400);
        // The admin never sees the cart id (re-check M1): it would open the customer's cart.
        const admin = await api.get(`${ADMIN}/${q.id}`, sales);
        expect(admin.data.quotation).toMatchObject({ status: "accepted" });
        expect(admin.data.quotation).not.toHaveProperty("cart_id");
        expect(JSON.stringify((await api.get(ADMIN, sales)).data)).not.toContain(cartId);
      });

      it("quantity tier prices (issue 1510): quoted at the tier, accepted in one call at the cart's total", async () => {
        const customer = await signUp("01711060811");
        const tiers = async (from2: number) => {
          await updateProductVariantsWorkflow(getContainer()).run({
            input: {
              selector: { id: variant.cam! },
              update: {
                prices: [
                  { currency_code: "bdt", amount: 1450 },
                  { currency_code: "bdt", amount: from2, min_quantity: 2 },
                ],
              },
            },
          });
          resetBuilderCache();
        };
        await tiers(1400);
        const q = (await create(sales, body(customer.id))).data.quotation; // 3 cameras
        const quotedCam = q.lines.find((l: { variant_id: string }) => l.variant_id === variant.cam);
        expect(quotedCam).toMatchObject({ quantity: 3, unit_price: 1400, total: 4200 });
        const cartId = await cartOf(customer);
        const res = await api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, customer);
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const items = (await api.get(`/store/carts/${cartId}`, customer)).data.cart.items as {
          variant_id: string;
          quantity: number;
          unit_price: number;
        }[];
        expect(items.find((l) => l.variant_id === variant.cam)).toMatchObject({
          quantity: 3,
          unit_price: 1400,
        });
        expect(items.reduce((n, l) => n + l.unit_price * l.quantity, 0)).toBe(q.total);

        // A tier that drops after quoting: lower, so accepted in one call at the cart's total.
        const again = (await create(sales, body(customer.id))).data.quotation;
        await tiers(1350);
        const cart2 = await cartOf(customer);
        const lower = await api.post(`${QUOTES}/${again.id}/accept`, { cart_id: cart2 }, customer);
        expect(`${lower.status} ${JSON.stringify(lower.data).slice(0, 300)}`).toMatch(/^200 /);
        const items2 = (await api.get(`/store/carts/${cart2}`, customer)).data.cart.items as {
          unit_price: number;
          quantity: number;
        }[];
        expect(items2.reduce((n, l) => n + l.unit_price * l.quantity, 0)).toBe(again.total - 150);
      });

      it("accept refuses a staff quotation whose product is gone or out of stock", async () => {
        const customer = await signUp("01711060809");
        const q = (await create(sales, body(customer.id))).data.quotation;
        await getContainer()
          .resolve("product")
          .updateProducts(
            (await getContainer().resolve("product").listProductVariants({ id: variant.xvr }))[0]!
              .product_id!,
            { status: "draft" },
          );
        const res = await api.post(
          `${QUOTES}/${q.id}/accept`,
          { cart_id: await cartOf(customer) },
          customer,
        );
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "lines_unavailable", variant_ids: [variant.xvr] });
        expect((await api.get(`${QUOTES}/${q.id}`, customer)).data.quotation.status).toBe("quoted");
      });

      it("accept with too little stock says so, adds nothing and stays open (issue 1796)", async () => {
        const customer = await signUp("01711060810");
        const setStock = await trackStock(variant.cam!, 4);
        const q = (await create(sales, body(customer.id))).data.quotation;
        const cartId = await cartOf(customer);
        const accept = () => api.post(`${QUOTES}/${q.id}/accept`, { cart_id: cartId }, customer);
        const inCart = async () =>
          (
            (await api.get(`/store/carts/${cartId}`, customer)).data.cart.items as {
              variant_id: string;
              quantity: number;
            }[]
          ).map((l) => [l.variant_id, l.quantity]);
        const refused = async () => {
          const res = await accept();
          expect([res.status, res.data.code]).toEqual([409, "out_of_stock"]);
          expect((await api.get(`${QUOTES}/${q.id}`, customer)).data.quotation.status).toBe(
            "quoted",
          );
        };

        // 3 quoted fit in the 4 there are, but not with the 2 the cart already has.
        const line = { variant_id: variant.cam, quantity: 2 };
        expect((await api.post(`/store/carts/${cartId}/line-items`, line, customer)).status).toBe(
          200,
        );
        await refused();
        expect(await inCart()).toEqual([[variant.cam, 2]]);

        // Too few for the quotation alone.
        await setStock(2);
        await refused();
        expect(await inCart()).toEqual([[variant.cam, 2]]);

        await setStock(5);
        expect((await accept()).status).toBe(200);
      });
    });
  },
});
