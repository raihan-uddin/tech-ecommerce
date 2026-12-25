import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createPriceListsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { REDIRECT_MODULE } from "../../src/modules/redirect";
import type RedirectModuleService from "../../src/modules/redirect/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 1989: when a change of several products fails, every price is as it was before. Medusa
// has this since 2.24.0; until then it comes from patches/@medusajs__core-flows@2.23.1.patch.
const ok = { validateStatus: () => true };
const OPTIONS = [{ title: "Size", values: ["S", "M"] }];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a failed change keeps the prices (issue 1989)", () => {
      type Product = { id: string; variants: { id: string; title: string }[] };
      let owner: Record<string, string>;
      let one: Product;
      let two: Product;

      const variant = (title: string, sku: string, amount: number) => ({
        title,
        sku,
        options: { Size: title },
        manage_inventory: false,
        prices: [{ currency_code: "bdt", amount }],
      });

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        const [region] = await container
          .resolve(Modules.REGION)
          .createRegions([{ name: "Test", currency_code: "bdt" }]);
        const product = (n: string) => ({
          title: `Product ${n}`,
          handle: `product-${n}`,
          status: ProductStatus.PUBLISHED,
          options: OPTIONS,
          variants: ["S", "M"].map((size) => {
            const v = variant(size, `${n}-${size}`, 5000);
            // A price with a rule too: it must keep the rule.
            return {
              ...v,
              prices: [
                ...v.prices,
                { currency_code: "bdt", amount: 4900, rules: { region_id: region!.id } },
              ],
            };
          }),
        });
        const { result } = await createProductsWorkflow(container).run({
          input: { products: [product("one"), product("two")] },
        });
        [one, two] = result as unknown as [Product, Product];
        await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Sale",
                description: "Sale",
                status: "active" as const,
                prices: [one, two].flatMap((p) =>
                  p.variants.map((v) => ({
                    variant_id: v.id,
                    currency_code: "bdt",
                    amount: 4500,
                    min_quantity: 5,
                  })),
                ),
              },
            ],
          },
        });
      });

      /** Every price of both products, with its rules and its price list. */
      const prices = async () => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_variant_price_set",
            fields: ["variant_id", "price_set_id"],
            filters: { variant_id: [one, two].flatMap((p) => p.variants.map((v) => v.id)) },
          });
        const links = data as { variant_id: string; price_set_id: string }[];
        const rows = await getContainer()
          .resolve(Modules.PRICING)
          .listPrices(
            { price_set_id: links.map((l) => l.price_set_id) },
            { relations: ["price_rules", "price_list"], take: null },
          );
        return rows
          .map((row) => {
            const p = row as unknown as {
              price_set_id: string;
              amount: unknown;
              min_quantity?: unknown;
              price_list_id?: string | null;
              rules_count?: number;
              price_rules?: { attribute: string; value: string }[];
            };
            return [
              links.find((l) => l.price_set_id === p.price_set_id)!.variant_id,
              Number(p.amount),
              p.price_list_id ? "price list" : "normal",
              p.min_quantity == null ? null : Number(p.min_quantity),
              p.rules_count ?? 0,
              (p.price_rules ?? []).map((r) => `${r.attribute}=${r.value}`).join(),
            ].join(" | ");
          })
          .sort();
      };
      const batch = (body: object) =>
        api.post("/admin/products/batch", body, { headers: owner, ...ok });
      const newPrices = (p: Product, extra: object = {}) => ({
        id: p.id,
        variants: p.variants.map((v) => ({
          id: v.id,
          prices: [{ currency_code: "bdt", amount: 5500 }],
        })),
        ...extra,
      });

      it("starts with a normal price, one with a rule and one in a price list each", async () => {
        const all = await prices();
        expect(all).toHaveLength(12);
        expect(all.filter((p) => p.includes("| 4900 | normal | "))).toHaveLength(4);
        expect(all.filter((p) => p.includes("region_id=reg_"))).toHaveLength(4);
        expect(all.filter((p) => p.includes("| 4500 | price list | 5 |"))).toHaveLength(4);
      });

      it("existing products together with a new one that is refused", async () => {
        const before = await prices();
        const res = await batch({
          update: [newPrices(one), newPrices(two)],
          create: [{ title: "New", options: OPTIONS, variants: [variant("S", "one-S", 100)] }],
        });
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(await prices()).toEqual(before);
      });

      it("only existing products, and a step after the prices fails", async () => {
        const before = await prices();
        const redirects = getContainer().resolve<RedirectModuleService>(REDIRECT_MODULE);
        const broken = jest.spyOn(redirects, "listRedirects").mockRejectedValue(new Error("down"));
        try {
          const res = await batch({
            update: [newPrices(one, { handle: "moved" }), newPrices(two)],
          });
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(broken).toHaveBeenCalled();
        } finally {
          broken.mockRestore();
        }
        expect(await prices()).toEqual(before);
      });

      const callForPrice = () =>
        api.post(
          `/admin/variants/${one.variants[0]!.id}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner, ...ok },
        );

      it("call for price, when its audit entry cannot be written", async () => {
        const before = await prices();
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const broken = jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("down"));
        try {
          const res = await callForPrice();
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(broken).toHaveBeenCalled();
        } finally {
          broken.mockRestore();
        }
        expect(await prices()).toEqual(before);
      });

      it("call for price that works removes the variant's own prices and no others", async () => {
        const id = one.variants[0]!.id;
        const before = await prices();
        expect((await callForPrice()).status).toBe(200);
        expect(await prices()).toEqual(
          before.filter((p) => !p.startsWith(id) || p.includes("| price list |")),
        );
      });

      it("a change that works still sets the new prices", async () => {
        expect((await batch({ update: [newPrices(one)] })).status).toBe(200);
        const all = await prices();
        expect(all.filter((p) => p.startsWith(one.variants[0]!.id))).toEqual([
          `${one.variants[0]!.id} | 4500 | price list | 5 | 0 | `,
          `${one.variants[0]!.id} | 5500 | normal |  | 0 | `,
        ]);
        expect(all.filter((p) => p.includes("| 5000 | normal"))).toHaveLength(2);
      });
    });
  },
});
