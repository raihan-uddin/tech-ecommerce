import type { MedusaContainer } from "@medusajs/framework/types";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 391: two people at the category screen (lib/category-write.ts, categories/:id/move).
const ok = { validateStatus: () => true };
const [client] = loadAllClients();
const TOP = ["cameras", "network", "storage"];
type Answer = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the category tree in the new admin (issue 391)", () => {
      let container: MedusaContainer;
      let owner: Record<string, string>;
      const id: Record<string, string> = {};

      const get = (path: string, headers = owner): Promise<Answer> =>
        api.get(`/admin/${path}`, { headers, ...ok });
      const post = (path: string, body: object, headers = owner): Promise<Answer> =>
        api.post(`/admin/${path}`, body, { headers, ...ok });
      const names = (ids: string[]) =>
        ids.map((one) => Object.keys(id).find((name) => id[name] === one));
      /** The children of a parent ("" = the top level), by name, in their order now. */
      const under = async (parent: string) => {
        const { data } = await get(
          "product-categories?fields=id,parent_category_id,rank&limit=100",
        );
        return names(
          data.product_categories
            .filter((c: any) => (c.parent_category_id ?? "") === (id[parent] ?? "")) // eslint-disable-line @typescript-eslint/no-explicit-any
            .sort((a: any, b: any) => a.rank - b.rank) // eslint-disable-line @typescript-eslint/no-explicit-any
            .map((c: { id: string }) => c.id),
        );
      };
      const move = (
        name: string,
        to: { parent?: string; position?: number },
        saw: { parent?: string; siblings: string[] },
        headers = owner,
      ) =>
        post(
          `categories/${id[name]}/move`,
          {
            parent_category_id: to.parent ? id[to.parent] : null,
            ...(to.position === undefined ? {} : { position: to.position }),
            expected: {
              parent_category_id: saw.parent ? id[saw.parent] : null,
              siblings: saw.siblings.map((s) => id[s]),
            },
          },
          headers,
        );

      beforeEach(async () => {
        container = getContainer();
        await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        for (const key of Object.keys(id)) delete id[key];
        for (const [name, parent] of [
          ["cameras"],
          ["network"],
          ["storage"],
          ["dome", "cameras"],
          ["bullet", "cameras"],
          ["ptz", "cameras"],
        ] as [string, string?][]) {
          const made = await post("product-categories", {
            name,
            handle: name,
            is_active: true,
            parent_category_id: parent ? id[parent] : null,
          });
          expect(made.status).toBe(200);
          id[name] = made.data.product_category.id;
        }
      });

      it("puts a category in another place among its siblings, and logs from where to where", async () => {
        const saw = { parent: "cameras", siblings: ["dome", "bullet", "ptz"] };
        const up = await move("ptz", { parent: "cameras", position: 0 }, saw);
        expect(up.status).toBe(200);
        expect(names(up.data.siblings)).toEqual(["ptz", "dome", "bullet"]);
        expect(await under("cameras")).toEqual(["ptz", "dome", "bullet"]);
        const down = await move(
          "ptz",
          { parent: "cameras", position: 1 },
          { parent: "cameras", siblings: ["ptz", "dome", "bullet"] },
        );
        expect(names(down.data.siblings)).toEqual(["dome", "ptz", "bullet"]);
        // No address changed, so no redirect was made.
        expect((await get("redirects")).data.redirects).toEqual([]);

        const { data } = await get(`audit?entity_type=product_category&entity_id=${id.ptz}`);
        const entry = data.entries.find((e: { action: string }) => e.action === "category.move");
        expect(entry).toMatchObject({
          before: { name: "ptz", parent_category_id: id.cameras, rank: 0 },
          after: { name: "ptz", parent_category_id: id.cameras, rank: 1 },
        });
      });

      it("refuses a move from an order that is not the one now: of two at once, one is saved", async () => {
        const saw = { parent: "cameras", siblings: ["dome", "bullet", "ptz"] };
        const answers = await Promise.all([
          move("ptz", { parent: "cameras", position: 0 }, saw),
          move("dome", { parent: "cameras", position: 2 }, saw),
        ]);
        expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
        expect(answers.find((a) => a.status === 409)!.data.code).toBe("category_tree_changed");
        const now = await under("cameras");
        expect([
          ["ptz", "dome", "bullet"],
          ["bullet", "ptz", "dome"],
        ]).toContainEqual(now);
      });

      it("moves it under another parent with a redirect from the old address", async () => {
        const moved = await move("ptz", { parent: "network" }, { parent: "cameras", siblings: [] });
        expect(moved.status).toBe(200);
        expect(await under("cameras")).toEqual(["dome", "bullet"]);
        expect(await under("network")).toEqual(["ptz"]);
        const { data } = await get("redirects");
        expect(data.redirects).toEqual([
          expect.objectContaining({ from_path: "/cameras/ptz", to_path: "/network/ptz" }),
        ]);
        // A colleague's screen still has it under cameras.
        const late = await move("ptz", { parent: "storage" }, { parent: "cameras", siblings: [] });
        expect([late.status, late.data.code]).toEqual([409, "category_tree_changed"]);
      });

      it("refuses a place under itself or its own sub-category, and a role without the right", async () => {
        const siblings = ["dome", "bullet", "ptz"];
        expect((await move("cameras", { parent: "cameras" }, { siblings })).status).toBe(400);
        expect((await move("cameras", { parent: "dome" }, { siblings: [] })).status).toBe(400);
        expect(await under("")).toEqual(["cameras", "network", "storage"]);
        const writer = (await staffUser(container, "writer")).headers;
        const top = { siblings: ["cameras", "network", "storage"] };
        expect((await move("storage", { position: 0 }, top, writer)).status).toBe(403);
        expect(
          (await post(`categories/${id.dome}/move`, { parent_category_id: null })).status,
        ).toBe(400);
      });

      it("refuses a save of a category somebody else changed since; a move is no such change", async () => {
        const path = `product-categories/${id.dome}`;
        const opened = (await get(path)).data.version as string;
        expect(opened).toMatch(/^[0-9a-f]{32}$/);

        // Moved by a colleague: the texts are as they were.
        await move(
          "dome",
          { parent: "cameras", position: 2 },
          { parent: "cameras", siblings: ["dome", "bullet", "ptz"] },
        );
        const text = await post(`categories/${id.dome}/content`, {
          note: "New models",
          expected_version: opened,
        });
        expect(text.status).toBe(200);
        expect(text.data.version).toBe((await get(path)).data.version);
        expect(text.data.version).not.toBe(opened);

        const late = await post(path, { name: "Domes", expected_version: opened });
        expect([late.status, late.data.code]).toEqual([409, "category_changed"]);
        const lateText = await post(`categories/${id.dome}/content`, {
          note: "Old models",
          expected_version: opened,
        });
        expect([lateText.status, lateText.data.code]).toEqual([409, "category_changed"]);
        const { product_category } = (await get(path)).data;
        expect([product_category.name, product_category.metadata.note]).toEqual([
          "dome",
          "New models",
        ]);

        const saved = await post(path, {
          name: "Domes",
          handle: "dome-cameras",
          expected_version: text.data.version,
        });
        expect(saved.status).toBe(200);
        expect(saved.data.version).toBe((await get(path)).data.version);
        // Without a version (the old admin) a write works as before.
        const before = await post(path, { name: "Dome" });
        expect([before.status, before.data.version]).toEqual([200, undefined]);
      });

      it.each([
        ["equal ranks", [0, 0, 0, 0]],
        ["gaps", [0, 5, 9, 12]],
      ])("with %s every move among four ends where it was put", async (_name, ranks) => {
        const made = await post("product-categories", {
          name: "extra",
          handle: "extra",
          parent_category_id: id.cameras,
        });
        id.extra = made.data.product_category.id;
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const four = ["dome", "bullet", "ptz", "extra"].sort((a, b) => (id[a]! < id[b]! ? -1 : 1));
        for (let from = 0; from < 4; from++) {
          for (let position = 0; position < 4; position++) {
            for (const [i, name] of four.entries()) {
              await pg.raw(`update product_category set rank = ? where id = ?`, [
                ranks[i]!,
                id[name]!,
              ]);
            }
            const name = four[from]!;
            const want = four.filter((n) => n !== name);
            want.splice(position, 0, name);
            const { status, data } = await move(
              name,
              { parent: "cameras", position },
              { parent: "cameras", siblings: four },
            );
            expect([status, names(data.siblings)]).toEqual([200, want]);
          }
        }
        // To another parent: the last place there, and no gap behind it.
        await pg.raw(`update product_category set rank = 7 where id = ?`, [id.network!]);
        const before = await under("cameras");
        const away = await move(
          before[1]!,
          { parent: undefined, position: 1 },
          { parent: "cameras", siblings: ["cameras", "storage", "network"] },
        );
        expect(names(away.data.siblings)).toEqual(["cameras", before[1], "storage", "network"]);
        expect(await under("cameras")).toEqual(before.filter((_, i) => i !== 1));
      });

      it("writes no log entry for a move that changes nothing", async () => {
        const siblings = ["dome", "bullet", "ptz"];
        const saw = { parent: "cameras", siblings };
        expect((await move("dome", { parent: "cameras", position: 0 }, saw)).status).toBe(200);
        const { data } = await get(`audit?entity_type=product_category&entity_id=${id.dome}`);
        expect(data.entries.filter((e: any) => e.action === "category.move")).toEqual([]); // eslint-disable-line @typescript-eslint/no-explicit-any
      });

      it("keeps the addresses of the shop's pages and of products free", async () => {
        const product = await post("products", {
          title: "Acme",
          handle: "acme-dome-4mp",
          options: [{ title: "Default", values: ["Default"] }],
        });
        expect(product.status).toBe(200);
        for (const handle of ["cart", "search", "brand", "bn", "acme-dome-4mp"]) {
          const made = await post("product-categories", { name: "x", handle });
          expect([handle, made.status]).toEqual([handle, 400]);
          expect((await post(`product-categories/${id.storage}`, { handle })).status).toBe(400);
        }
        expect((await post("product-categories", { name: "Contact" })).status).toBe(400);
        const taken = await post("products", {
          title: "Cart",
          options: [{ title: "Default", values: ["Default"] }],
        });
        expect(taken.status).toBe(400);
        expect(
          (await post(`products/${product.data.product.id}`, { handle: "checkout" })).status,
        ).toBe(400);

        // Nor a product the address of a main category; many products at once as well.
        const values = { options: [{ title: "Default", values: ["Default"] }] };
        const own = product.data.product.id;
        for (const title of ["Storage", "Help!", "(Offers)", "Cart  "]) {
          const made = await post("products", { ...values, title });
          const many = await post("products/batch", { create: [{ ...values, title }] });
          expect([title, made.status, many.status]).toEqual([title, 400, 400]);
        }
        expect((await post(`products/${own}`, { handle: "storage" })).status).toBe(400);
        const batch = await post("products/batch", {
          create: [
            { ...values, title: "Fine" },
            { ...values, title: "Cart" },
          ],
          update: [{ id: own, handle: "network" }],
        });
        expect([batch.status, batch.data.message]).toEqual([
          400,
          expect.stringMatching(/^\/cart, \/network: /),
        ]);
        // The address of a sub-category is below its parent's: free.
        expect((await post(`products/${own}`, { handle: "bullet" })).status).toBe(200);
        await container.resolve(Modules.PRODUCT).updateProducts(own, { handle: "offers" });
        const keeps = { id: own, title: "Acme 2", handle: "offers" };
        expect((await post("products/batch", { update: [keeps] })).status).toBe(200);
        expect((await post(`products/${own}`, { handle: "offers" })).status).toBe(200);

        // Below a main category it is free; then it cannot come to the top, by either route.
        const sub = await post(`product-categories/${id.dome}`, { handle: "search" });
        expect(sub.status).toBe(200);
        const up = await move("dome", {}, { parent: "cameras", siblings: TOP });
        expect([up.status, up.data.message]).toEqual([400, expect.stringMatching(/page of the/)]);
        expect(
          (await post(`product-categories/${id.dome}`, { parent_category_id: null })).status,
        ).toBe(400);

        // One that has such an address from before stays editable, and its rename leaves no redirect.
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(`update product_category set handle = 'cart' where id = ?`, [id.storage!]);
        const edit = { name: "Storage", handle: "cart" };
        expect((await post(`product-categories/${id.storage}`, edit)).status).toBe(200);
        expect((await post(`product-categories/${id.storage}`, { handle: "disks" })).status).toBe(
          200,
        );
        const { data } = await get("redirects");
        expect(data.redirects.map((r: { from_path: string }) => r.from_path)).not.toContain(
          "/cart",
        );
      });

      it("refuses a loop on Medusa's own update as well", async () => {
        for (const parent of ["cameras", "dome"]) {
          const loop = await post(`product-categories/${id.cameras}`, {
            parent_category_id: id[parent],
          });
          expect(loop.status).toBe(400);
        }
        expect(await under("")).toEqual(TOP);
        const fine = await post(`product-categories/${id.dome}`, {
          parent_category_id: id.network,
        });
        expect(fine.status).toBe(200);
      });

      it("keeps both texts when two people save different ones at the same moment", async () => {
        const path = `categories/${id.dome}/content`;
        const answers = await Promise.all([
          post(path, { note: "Offer" }),
          post(path, { name_bn: "ডোম ক্যামেরা" }),
        ]);
        expect(answers.map((a) => a.status)).toEqual([200, 200]);
        const { metadata } = (await get(`product-categories/${id.dome}`)).data.product_category;
        expect(metadata).toMatchObject({ note: "Offer", name_bn: "ডোম ক্যামেরা" });
      });

      it("refuses a filter order made from another order than the one now", async () => {
        const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const made = await service.createAttributes(
          ["t391_a", "t391_b"].map((key) => ({
            key,
            label: { en: key, bn: key },
            type: "text" as const,
          })),
        );
        const [a, b] = made.map((m) => m.id) as [string, string];
        const path = `categories/${id.dome}/attributes`;
        for (const add of [a, b]) expect((await post(path, { add })).status).toBe(201);
        const first = await post(path, { order: [b, a], expected_order: [a, b] });
        expect(first.status).toBe(200);
        const late = await post(path, { order: [a, b], expected_order: [a, b] });
        expect([late.status, late.data.code]).toEqual([409, "category_filters_changed"]);
        const now = (await get(`attributes?category_id=${id.dome}`)).data.attributes;
        expect(now.map((x: { id: string }) => x.id)).toEqual([b, a]);
      });
    });
  },
});
