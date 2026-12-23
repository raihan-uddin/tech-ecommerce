import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../src/lib/order-metadata";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();

// Issue 1539: every writer of order.metadata shares one lock per order and writes only its own
// key, so changes saved at the same time on one order all survive.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order metadata: one lock for every writer (issue 1539)", () => {
      let seeded: SeedStoreResult;
      const post = (path: string, headers: object, body: object) =>
        api.post(path, body, { headers, validateStatus: () => true });

      beforeEach(async () => {
        seeded = await seedStore(getContainer(), client!);
        await seedRoles(getContainer());
      });

      const order = () =>
        getContainer()
          .resolve(Modules.ORDER)
          .createOrders({
            currency_code: "bdt",
            email: "buyer@example.test",
            region_id: seeded.regionId,
            items: [{ title: "Camera", quantity: 1, unit_price: 5000 }],
            metadata: { locale: "en" },
          });
      const metadataOf = async (id: string) =>
        (
          await getContainer()
            .resolve(Modules.ORDER)
            .retrieveOrder(id, { select: ["metadata"] })
        ).metadata as Record<string, unknown>;

      it("notes, COD calls, tracking and a core-route pickup save run in parallel and all survive", async () => {
        const sales = await staffUser(getContainer(), "order_manager");
        const o = await order();
        const N = 4;
        const responses = await Promise.all([
          ...Array.from({ length: N }, (_, i) =>
            post(`/admin/orders/${o.id}/notes`, sales.headers, { text: `note ${i}` }),
          ),
          ...Array.from({ length: N }, (_, i) =>
            post(`/admin/orders/${o.id}/cod-call`, sales.headers, {
              outcome: "no_answer",
              note: `call ${i}`,
            }),
          ),
          post(`/admin/orders/${o.id}`, sales.headers, {
            metadata: { pickup_ready: { at: "2026-12-22T10:00:00Z", by: sales.user.id } },
          }),
          post(`/admin/orders/${o.id}/tracking`, sales.headers, { packed: true }),
        ]);
        expect(responses.map((r) => r.status)).toEqual(Array(2 * N + 2).fill(200));

        const meta = await metadataOf(o.id);
        const notes = (meta.staff_notes as { text: string }[]).map((n) => n.text).sort();
        const calls = (meta.cod_call as { note: string }[]).map((c) => c.note).sort();
        expect(notes).toEqual(Array.from({ length: N }, (_, i) => `note ${i}`));
        expect(calls).toEqual(Array.from({ length: N }, (_, i) => `call ${i}`));
        expect(meta.pickup_ready).toEqual({ at: "2026-12-22T10:00:00Z", by: sales.user.id });
        expect((meta.tracking as { packed_at?: string }).packed_at).toEqual(expect.any(String));
        expect(meta.locale).toBe("en");
      });

      it("a writer changes only its own key; the undo restores or removes only that key", async () => {
        const container = getContainer();
        const o = await order();
        const first = await writeOrderMetadataKey(container, o.id, "cod_call", () => ["a"]);
        expect(first).toEqual({ before: undefined, after: ["a"] });
        // Another writer saves in between: the undo of the first must not touch it.
        await writeOrderMetadataKey(container, o.id, "staff_notes", () => ["n"]);
        await restoreOrderMetadataKey(container, o.id, "cod_call", first.before);
        expect(await metadataOf(o.id)).toEqual({ locale: "en", staff_notes: ["n"] });

        const second = await writeOrderMetadataKey(container, o.id, "staff_notes", (cur) => [
          ...(cur as string[]),
          "m",
        ]);
        expect(second).toEqual({ before: ["n"], after: ["n", "m"] });
        await restoreOrderMetadataKey(container, o.id, "staff_notes", second.before);
        expect(await metadataOf(o.id)).toEqual({ locale: "en", staff_notes: ["n"] });
      });

      it("the core route still refuses staff_notes and frees the lock after an error", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const o = await order();
        const refused = await post(`/admin/orders/${o.id}`, sales.headers, {
          metadata: { staff_notes: [] },
        });
        expect(refused.status).toBe(400);
        // A core-route save that fails on the same order must release the lock it took; a leaked
        // lock would make the next note wait out the 10 s timeout and fail.
        const bad = await post(`/admin/orders/${o.id}`, sales.headers, {
          email: "not-an-email",
          metadata: { pickup_ready: null },
        });
        expect(bad.status).toBe(400);
        const note = await post(`/admin/orders/${o.id}/notes`, sales.headers, { text: "after" });
        expect(note.status).toBe(200);
      });
    });
  },
});
