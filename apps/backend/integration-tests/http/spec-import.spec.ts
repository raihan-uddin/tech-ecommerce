import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const options = (values: string[]) =>
  values.map((value) => ({ value, label: { en: value, bn: value } })) as unknown as Record<
    string,
    unknown
  >;

type Stored = {
  attribute: { key: string };
  value_text: string | null;
  value_list: string[] | null;
  value_number: unknown;
  value_bool: boolean | null;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /admin/spec-import (issue 1080)", () => {
      let service: AttributeModuleService;
      let writer: Awaited<ReturnType<typeof staffUser>>;
      let products: Record<string, string>;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        service = container.resolve(ATTRIBUTE_MODULE);
        writer = await staffUser(container, "writer"); // catalogue.view + catalogue.edit_content
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["cam-a", "cam-b"].map((handle, i) => ({
              title: `Camera ${i}`,
              handle,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  sku: `SKU-${i}`,
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 3000 }],
                },
              ],
            })),
          },
        });
        products = Object.fromEntries(result.map((p) => [p.handle, p.id]));
        await service.createAttributes([
          { key: "resolution_mp", label: { en: "Resolution", bn: "রেজোলিউশন" }, type: "number" },
          {
            key: "lens",
            label: { en: "Lens", bn: "লেন্স" },
            type: "enum",
            options: options(["2.8mm", "3.6mm"]),
          },
          {
            key: "power",
            label: { en: "Power", bn: "পাওয়ার" },
            type: "enum_multi",
            options: options(["poe", "12v"]),
          },
          { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean" },
        ]);
        // cam-a starts with a lens and audio; the file changes the lens and leaves audio alone.
        await service.setProductAttributeValues(products["cam-a"]!, { lens: "2.8mm", audio: true });
      });

      const post = (csv: string, dry_run = false, headers = writer.headers) =>
        api.post("/admin/spec-import", { csv, dry_run }, { headers, ...ok });
      const valuesOf = async (productId: string) => {
        const rows = (await service.listProductAttributeValues(
          { product_id: productId },
          { relations: ["attribute"] },
        )) as unknown as Stored[];
        return Object.fromEntries(
          rows.map((v) => [
            v.attribute.key,
            v.value_list ??
              v.value_text ??
              (v.value_number !== null ? Number(v.value_number) : v.value_bool),
          ]),
        );
      };

      const FILE = [
        "handle,resolution_mp,lens,power,audio",
        "cam-a,4,3.6mm,,",
        "cam-b,2,,poe|12v,no",
        "cam-c,4,,,",
        "cam-b,5,,,",
        "cam-a,,turret,,",
      ].join("\n");

      it("dry run counts and reports, and writes nothing", async () => {
        const res = await post(FILE, true);
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ dry_run: true, updated: 2, unchanged: 0 });
        expect(res.data.errors.map((e: { line: number }) => e.line)).toEqual([4, 5, 6]);
        expect(await valuesOf(products["cam-a"]!)).toEqual({ lens: "2.8mm", audio: true });
        expect(await valuesOf(products["cam-b"]!)).toEqual({});
      });

      it("updates the good rows only, keeps untouched values, reports each refused row; audited", async () => {
        const res = await post(FILE);
        expect(res.status).toBe(200);
        expect(res.data.updated).toBe(2);
        expect(res.data.errors).toEqual([
          { line: 4, ref: "cam-c", error: 'No product with handle "cam-c"' },
          { line: 5, ref: "cam-b", error: "The same product is on line 3" },
          { line: 6, ref: "cam-a", error: expect.stringMatching(/turret/) },
        ]);
        expect(await valuesOf(products["cam-a"]!)).toEqual({
          resolution_mp: 4,
          lens: "3.6mm",
          audio: true,
        });
        const b = await valuesOf(products["cam-b"]!);
        expect({ ...b, power: [...(b.power as string[])].sort() }).toEqual({
          resolution_mp: 2,
          power: ["12v", "poe"],
          audio: false,
        });

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_id: products["cam-a"]!,
          action: "product.attributes.update",
        });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ actor_user_id: writer.user.id });

        // The same values again change nothing.
        const again = await post("handle,resolution_mp,lens\ncam-a,4,3.6mm\n");
        expect(again.data).toMatchObject({ updated: 0, unchanged: 1, errors: [] });
      });

      it("by SKU, and - clears a value", async () => {
        const res = await post("sku,lens,audio\nSKU-0,-,\n");
        expect(res.data).toMatchObject({ updated: 1, errors: [] });
        expect(await valuesOf(products["cam-a"]!)).toEqual({ audio: true });
      });

      it("a bad header refuses the whole file; permissions follow the spec editor", async () => {
        const bad = await post("handle,zoom\ncam-a,2\n");
        expect(bad.status).toBe(400);
        expect(bad.data.message).toMatch(/Unknown attribute: zoom/);
        expect(await valuesOf(products["cam-a"]!)).toEqual({ lens: "2.8mm", audio: true });

        const sales = await staffUser(getContainer(), "sales_showroom"); // catalogue.view only
        expect((await post("handle,lens\ncam-a,3.6mm\n", false, sales.headers)).status).toBe(403);
      });
    });
  },
});
