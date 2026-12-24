import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };

// Issue 1316: the batch route cannot set the successor keys, and the reverse-chain check
// finds incoming redirects with a metadata filter.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("discontinued successor guards (issue 1316)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      const make = async (title: string, metadata?: Record<string, unknown>) => {
        const [p] = await getContainer()
          .resolve(Modules.PRODUCT)
          .createProducts([{ title, handle: title.toLowerCase(), status: "published", metadata }]);
        return p!;
      };

      it("strips successor keys sent to POST /admin/products/batch", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const target = await make("target");
        const existing = await make("existing");

        const res = await api.post(
          "/admin/products/batch",
          {
            create: [
              {
                title: "Created",
                handle: "created",
                options: [{ title: "Default", values: ["Default"] }],
                metadata: {
                  manufacturer_discontinued: true,
                  successor_id: target.id,
                  redirect_to_successor: true,
                  note: "x",
                },
              },
            ],
            update: [
              {
                id: existing.id,
                metadata: { successor_id: target.id, redirect_to_successor: true, note: "y" },
              },
            ],
          },
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(200);

        const products = getContainer().resolve(Modules.PRODUCT);
        const [created] = await products.listProducts({ handle: "created" });
        const [updated] = await products.listProducts({ id: existing.id });
        expect(created!.metadata).toEqual({ manufacturer_discontinued: true, note: "x" });
        expect(updated!.metadata).toEqual({ note: "y" });
      });

      // Issue 1627: an update with a key merges, one without (`{}`, `null`) must not replace.
      describe("an empty or null metadata leaves the stored metadata alone (issue 1627)", () => {
        const stored = (old: string) => ({
          manufacturer_discontinued: true,
          successor_id: old,
          redirect_to_successor: false,
          in_stock_min: 3,
          note: "before",
        });
        const read = async (id: string) =>
          (await getContainer().resolve(Modules.PRODUCT).listProducts({ id }))[0]!.metadata;

        const writes: Record<string, (id: string, metadata: unknown) => [string, unknown]> = {
          "/admin/products/:id": (id, metadata) => [
            `/admin/products/${id}`,
            { title: "Renamed", metadata },
          ],
          "/admin/products/batch": (id, metadata) => [
            "/admin/products/batch",
            { update: [{ id, title: "Renamed", metadata }] },
          ],
        };

        it.each(
          Object.keys(writes).flatMap((path) => [
            [path, "{}", {}],
            [path, "null", null],
          ]),
        )("POST %s with metadata %s", async (path, _name, metadata) => {
          const owner = await staffUser(getContainer(), "owner");
          const old = await make("old");
          const p = await make("p", stored(old.id));

          const [url, body] = writes[path as string]!(p.id, metadata);
          const res = await api.post(url, body, { headers: owner.headers, ...ok });
          expect(res.status).toBe(200);

          expect(await read(p.id)).toEqual(stored(old.id));
        });

        it("still clears an unrelated key sent as an empty string", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const old = await make("old");
          const p = await make("p", stored(old.id));

          const res = await api.post(
            `/admin/products/${p.id}`,
            { metadata: { note: "" } },
            { headers: owner.headers, ...ok },
          );
          expect(res.status).toBe(200);
          const kept: Record<string, unknown> = stored(old.id);
          delete kept.note;
          expect(await read(p.id)).toEqual(kept);
        });
      });

      it("denies the batch route without catalogue.edit", async () => {
        const nobody = await staffUser(getContainer());
        const res = await api.post(
          "/admin/products/batch",
          { update: [{ id: "prod_x", metadata: { successor_id: "prod_y" } }] },
          { headers: nobody.headers, ...ok },
        );
        expect(res.status).toBe(403);
      });

      it("rejects a redirect onto a product that another product already redirects to", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const p = await make("p");
        await make("x", {
          manufacturer_discontinued: true,
          redirect_to_successor: true,
          successor_id: p.id,
        });
        const s = await make("s");

        const res = await api.post(
          `/admin/products/${p.id}/discontinued`,
          { manufacturer_discontinued: true, successor_id: s.id, redirect_to_successor: true },
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.data)).toMatch(/redirect chains/i);

        const lone = await api.post(
          `/admin/products/${s.id}/discontinued`,
          { manufacturer_discontinued: true, successor_id: p.id, redirect_to_successor: true },
          { headers: owner.headers, ...ok },
        );
        expect(lone.status).toBe(200);
      });
    });
  },
});
