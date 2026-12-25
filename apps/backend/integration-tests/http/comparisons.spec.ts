import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { COMPARISON_MODULE } from "../../src/modules/comparison";
import type ComparisonModuleService from "../../src/modules/comparison/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

const verdict = {
  en: "The TUF is faster for games; the LOQ has the better screen.",
  bn: "গেমে TUF দ্রুত; LOQ-এর স্ক্রিন ভালো।",
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe('"X vs Y" comparison pages (issue 194)', () => {
      let store: Record<string, string>;
      let owner: Record<string, string>;
      let ids: Record<"tuf" | "loq" | "draft", string>;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        owner = (await staffUser(container, "owner")).headers;
        const product = (title: string, handle: string, status: ProductStatus) => ({
          title,
          handle,
          status,
          sales_channels: [{ id: seeded.salesChannelId }],
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 100000 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("ASUS TUF F15", "asus-tuf-f15", ProductStatus.PUBLISHED),
              product("Lenovo LOQ 15", "lenovo-loq-15", ProductStatus.PUBLISHED),
              product("Draft laptop", "draft-laptop", ProductStatus.DRAFT),
            ],
          },
        });
        ids = { tuf: result[0]!.id, loq: result[1]!.id, draft: result[2]!.id };
      });

      const admin = {
        post: (path: string, body: unknown, headers = owner) =>
          api.post(path, body, { headers, ...ok }),
        get: (path: string, headers = owner) => api.get(path, { headers, ...ok }),
        delete: (path: string, headers = owner) => api.delete(path, { headers, ...ok }),
      };
      const shown = async () =>
        (await api.get("/store/comparisons", { headers: store })).data.comparisons as {
          path: string;
        }[];
      const body = {
        product_a: "asus-tuf-f15",
        product_b: "lenovo-loq-15",
        verdict,
        author_name: "Rahim Uddin",
        author_url: "https://example.test/rahim",
      };

      it("staff create a draft, publish it, edit and delete; every write is audited", async () => {
        const created = await admin.post("/admin/comparisons", body);
        expect(created.status).toBe(201);
        expect(created.data.comparison).toMatchObject({
          product_a: { handle: "asus-tuf-f15", title: "ASUS TUF F15" },
          product_b: { handle: "lenovo-loq-15" },
          path: "/compare/asus-tuf-f15-vs-lenovo-loq-15",
          published: false,
          live: false,
          author_url: "https://example.test/rahim",
        });
        const id = created.data.comparison.id as string;
        // Not published: not on the shop.
        expect(await shown()).toEqual([]);

        const published = await admin.post(`/admin/comparisons/${id}`, {
          verdict,
          author_name: "Rahim Uddin",
          published: true,
        });
        expect(published.status).toBe(200);
        expect(published.data.comparison).toMatchObject({ live: true, author_url: null });
        expect(await shown()).toEqual([
          {
            path: "/compare/asus-tuf-f15-vs-lenovo-loq-15",
            product_a: "asus-tuf-f15",
            product_b: "lenovo-loq-15",
            title_a: "ASUS TUF F15",
            title_b: "Lenovo LOQ 15",
            verdict,
            author_name: "Rahim Uddin",
            author_url: null,
            content: null,
            updated_at: expect.any(String),
          },
        ]);

        // The reverse order is a 301 rule to the page (answered by the storefront's proxy).
        const rules = async () =>
          (await api.get("/store/redirects", { headers: store })).data.redirects as {
            from_path: string;
            to_path: string;
          }[];
        expect(await rules()).toContainEqual({
          from_path: "/compare/lenovo-loq-15-vs-asus-tuf-f15",
          to_path: "/compare/asus-tuf-f15-vs-lenovo-loq-15",
          type: "301",
        });

        // A product taken off the shop takes the page with it.
        await updateProductsWorkflow(getContainer()).run({
          input: { selector: { id: ids.loq }, update: { status: ProductStatus.DRAFT } },
        });
        expect(await shown()).toEqual([]);

        expect((await admin.delete(`/admin/comparisons/${id}`)).status).toBe(200);
        // Its address now goes to the first product (and the reverse order follows in one hop).
        expect(await rules()).toEqual(
          expect.arrayContaining([
            {
              from_path: "/compare/asus-tuf-f15-vs-lenovo-loq-15",
              to_path: "/asus-tuf-f15",
              type: "301",
            },
            {
              from_path: "/compare/lenovo-loq-15-vs-asus-tuf-f15",
              to_path: "/asus-tuf-f15",
              type: "301",
            },
          ]),
        );
        expect((await admin.get("/admin/comparisons")).data.comparisons).toEqual([]);
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const actions = (await audit.listAuditEntries({ entity_type: "comparison" })).map(
          (e) => e.action,
        );
        expect(actions.sort()).toEqual(
          ["comparison.create", "comparison.delete", "comparison.update"].sort(),
        );
      });

      it("written content (F-49): saved checked, on the Store API, audited; null clears it", async () => {
        const id = (await admin.post("/admin/comparisons", { ...body, published: true })).data
          .comparison.id as string;
        const content = {
          a: {
            pros: { en: ["Cheaper", "  "], bn: ["সস্তা"] },
            cons: { en: ["Needs an XVR"], bn: [] },
            best_for: { en: "Homes on a budget", bn: "" },
            badge: "best_value",
          },
          b: {
            pros: { en: ["One PoE cable"], bn: [] },
            cons: { en: [], bn: [] },
            best_for: { en: "Shops", bn: "দোকান" },
            badge: "best_performance",
          },
          our_verdict: {
            en: "The IP camera is the better long-term buy.",
            bn: "আইপি ক্যামেরাই ভালো।",
          },
          author_role: { en: "Senior technician", bn: "" },
          author_bio: { en: "Installs cameras every week.", bn: "" },
        };
        const saved = await admin.post(`/admin/comparisons/${id}`, {
          verdict,
          author_name: "Rahim Uddin",
          published: true,
          content,
        });
        expect(saved.status).toBe(200);
        // Empty lines are dropped.
        expect(saved.data.comparison.content.a.pros.en).toEqual(["Cheaper"]);
        const [page] = (await api.get("/store/comparisons", { headers: store })).data
          .comparisons as { content: typeof content }[];
        expect(page!.content.our_verdict.en).toBe("The IP camera is the better long-term buy.");
        expect(page!.content.b.badge).toBe("best_performance");

        // Left out = unchanged.
        await admin.post(`/admin/comparisons/${id}`, {
          verdict,
          author_name: "Rahim",
          published: true,
        });
        expect((await admin.get("/admin/comparisons")).data.comparisons[0].content.a.badge).toBe(
          "best_value",
        );
        // Checked: length, the same badge twice. "<" and ">" are text ("4MP > 2MP").
        const bad = (over: object) =>
          admin.post(`/admin/comparisons/${id}`, {
            verdict,
            author_name: "Rahim",
            published: true,
            content: { ...content, ...over },
          });
        expect((await bad({ our_verdict: { en: "x".repeat(3001), bn: "" } })).status).toBe(400);
        expect((await bad({ our_verdict: { en: "4MP > 2MP", bn: "" } })).status).toBe(200);
        expect((await bad({ b: { ...content.b, badge: "best_value" } })).status).toBe(400);
        // null clears it.
        await admin.post(`/admin/comparisons/${id}`, {
          verdict,
          author_name: "Rahim",
          published: true,
          content: null,
        });
        expect((await admin.get("/admin/comparisons")).data.comparisons[0].content).toBeNull();

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const updates = await audit.listAuditEntries({
          entity_id: id,
          action: "comparison.update",
        });
        expect(updates.some((e) => JSON.stringify(e.after).includes("best_performance"))).toBe(
          true,
        );
      });

      it("the author is never an email address: refused when saved, hidden in old rows (issue 1736)", async () => {
        const email = "staff.member@example.test";
        const save = (author_name: string) =>
          admin.post("/admin/comparisons", { ...body, author_name, published: true });
        for (const name of ["", email, `Rahim (${email})`, "user_01JABCDEFGHJKMNPQRSTVWXYZ0"]) {
          expect([name, (await save(name)).status]).toEqual([name, 400]);
        }
        expect((await save(email)).data.message).toMatch(/cannot be an email address/);
        const saved = await save(" Rahim  Uddin ");
        expect(saved.data.comparison.author_name).toBe("Rahim Uddin");

        // A row saved before the rule: the shop signs the page; the row itself stays as it is.
        const id = saved.data.comparison.id as string;
        const service = getContainer().resolve<ComparisonModuleService>(COMPARISON_MODULE);
        for (const author_name of [email, `Rahim (${email})`, ""]) {
          await service.updateComparisons({ id, author_name });
          const pages = await shown();
          expect(pages).toEqual([expect.objectContaining({ author_name: null, author_url: null })]);
          expect(JSON.stringify(pages)).not.toContain("@");
        }
        await service.updateComparisons({ id, author_name: email });
        await getContainer()
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({
            key: "business",
            value: { trading_name: { en: "Example Shop", bn: "উদাহরণ শপ" } },
          });
        const { comparisons, shop_name } = (await admin.get("/admin/comparisons")).data;
        expect(comparisons[0].author_name).toBe(email); // staff see it, to correct it
        expect(shop_name).toEqual({ en: "Example Shop", bn: "উদাহরণ শপ" });
      });

      it("refuses the same product twice, a pair in either order, unknown handles and bad text", async () => {
        expect((await admin.post("/admin/comparisons", body)).status).toBe(201);
        const reverse = { ...body, product_a: body.product_b, product_b: body.product_a };
        const cases: [object, number][] = [
          [reverse, 400],
          [{ ...body, product_b: body.product_a }, 400],
          [{ ...body, product_b: "no-such-product" }, 404],
          [{ ...body, product_b: "draft-laptop", verdict: { en: "", bn: "x" } }, 400],
          [{ ...body, product_b: "draft-laptop", verdict: { en: "<b>x</b>", bn: "x" } }, 400],
          [{ ...body, product_b: "draft-laptop", author_url: "http://example.test" }, 400],
          [{ ...body, product_b: "draft-laptop", extra: 1 }, 400],
        ];
        for (const [input, status] of cases) {
          expect([input, (await admin.post("/admin/comparisons", input)).status]).toEqual([
            input,
            status,
          ]);
        }
        // A draft product can be compared, but the page shows only once it is published.
        const draftPair = await admin.post("/admin/comparisons", {
          ...body,
          product_b: "draft-laptop",
          published: true,
        });
        expect(draftPair.status).toBe(201);
        expect(draftPair.data.comparison.live).toBe(false);
      });

      it("roles: Writers without publish rights and read-only staff cannot write", async () => {
        const container = getContainer();
        for (const role of ["support_readonly", "warehouse_stock"] as const) {
          const headers = (await staffUser(container, role)).headers;
          expect((await admin.post("/admin/comparisons", body, headers)).status).toBe(403);
        }
        const content = (await staffUser(container, "content_seo")).headers;
        expect((await admin.post("/admin/comparisons", body, content)).status).toBe(201);
        expect((await admin.get("/admin/comparisons", content)).status).toBe(200);
      });
    });
  },
});
