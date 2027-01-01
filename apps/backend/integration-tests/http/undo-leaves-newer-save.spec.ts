import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2043: a save whose activity log entry cannot be written is undone, but never over a save
// that somebody else made in between. Two savers each time: the first one's change is written,
// the second one saves the same record with success, then the first one's entry fails.
const ok = { validateStatus: () => true };
type Headers = Record<string, string>;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("undoing a failed save leaves a newer save alone (issue 2043)", () => {
      let owner: Headers;
      let second: Headers;
      let variants: string[];

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        second = (await staffUser(container, "owner")).headers;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Camera",
                handle: "camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Size", values: ["S", "M"] }],
                variants: ["S", "M"].map((size) => ({
                  title: size,
                  sku: `cam-${size}`,
                  options: { Size: size },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 5000 }],
                })),
              },
            ],
          },
        });
        variants = result[0]!.variants.map((v) => v.id);
      });

      /**
       * Runs `first`; when its activity log entry is about to be written, `between` runs to its
       * end (with its own entry), and then the first one's entry fails. Returns the log lines
       * that say an undo was left out.
       */
      async function failAfter(first: () => Promise<{ status: number }>, between?: () => unknown) {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const write = audit.createAuditEntries.bind(audit);
        const spy = jest.spyOn(audit, "createAuditEntries");
        const warn = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "warn");
        try {
          let reached = false;
          spy.mockImplementationOnce(async () => {
            reached = true;
            spy.mockImplementation(write as never);
            await between?.();
            throw new Error("audit down");
          });
          expect((await first()).status).toBeGreaterThanOrEqual(400);
          expect(reached).toBe(true);
          return warn.mock.calls
            .map(([line]) => String(line))
            .filter((line) => /was not undone|rollback of .* (skipped|switched off)/.test(line));
        } finally {
          spy.mockRestore();
          warn.mockRestore();
        }
      }

      const saved = async (res: Promise<{ status: number }>) =>
        expect((await res).status).toBe(200);

      it("a cost price: one row changed, and one row made by the failed save", async () => {
        const pricing = getContainer().resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const [changed, made] = variants as [string, string];
        const setCost = (variant: string, cost_amount: number, headers: Headers) =>
          api.post(`/admin/variants/${variant}/cost`, { cost_amount }, { headers, ...ok });
        const cost = async (variant: string) =>
          (await pricing.listVariantCosts({ variant_id: variant })).map((c) =>
            Number(c.cost_amount),
          );
        await saved(setCost(changed, 100, owner));

        // Nobody in between: the failed save is undone, as before.
        expect(await failAfter(() => setCost(changed, 200, owner))).toEqual([]);
        expect(await cost(changed)).toEqual([100]);
        expect(await failAfter(() => setCost(made, 50, owner))).toEqual([]);
        expect(await cost(made)).toEqual([]);

        // Somebody else saved in between: that save stays, and the log says so.
        const lines = await failAfter(
          () => setCost(changed, 200, owner),
          () => saved(setCost(changed, 300, second)),
        );
        expect(await cost(changed)).toEqual([300]);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`variant ${changed}`);

        // The failed save made the row and somebody else changed it: the row is not deleted.
        const kept = await failAfter(
          () => setCost(made, 50, owner),
          () => saved(setCost(made, 60, second)),
        );
        expect(await cost(made)).toEqual([60]);
        expect(kept).toHaveLength(1);

        // The same amount saved a second time (a second press) and answered with success: it
        // stays too, although no value differs.
        const twice = await failAfter(
          () => setCost(changed, 400, owner),
          () => saved(setCost(changed, 400, owner)),
        );
        expect(await cost(changed)).toEqual([400]);
        expect(twice).toHaveLength(1);
      });

      it("a card price", async () => {
        const pricing = getContainer().resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const variant = variants[0]!;
        const setCard = (card_amount: number, headers: Headers) =>
          api.post(
            `/admin/variants/${variant}/pricing`,
            { card_amount, call_for_price: false },
            { headers, ...ok },
          );
        const card = async () =>
          (await pricing.listVariantPriceInfos({ variant_id: variant })).map((i) =>
            Number(i.card_amount),
          );
        await saved(setCard(5100, owner));

        expect(await failAfter(() => setCard(5200, owner))).toEqual([]);
        expect(await card()).toEqual([5100]);

        // Price saves of one variant now wait for each other (the variant's price lock, issue
        // 2377), so the newer write comes from outside the routes (as an import writes).
        const lines = await failAfter(
          () => setCard(5200, owner),
          async () => {
            const [row] = await pricing.listVariantPriceInfos({ variant_id: variant });
            await pricing.updateVariantPriceInfos({ id: row!.id, card_amount: 5300 });
          },
        );
        expect(await card()).toEqual([5300]);
        expect(lines).toHaveLength(1);
      });

      it("a staff role and the account switch", async () => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const staff = (await staffUser(container, "writer")).user.id;
        const post = (path: string, body: object, headers: Headers) =>
          api.post(`/admin/users/${staff}/${path}`, body, { headers, ...ok });
        const access = async () => {
          const { role, disabled } = await rbac.getAccess(staff);
          return { role, disabled };
        };

        // Nobody in between: undone, as before.
        expect(await failAfter(() => post("role", { role: "manager" }, owner))).toEqual([]);
        expect(await access()).toEqual({ role: "writer", disabled: false });

        // Another Owner gave a different role in between: it stays.
        const role = await failAfter(
          () => post("role", { role: "manager" }, owner),
          () => saved(post("role", { role: "accounts" }, second)),
        );
        expect(await access()).toEqual({ role: "accounts", disabled: false });
        expect(role).toHaveLength(1);

        // The Developer role switches the account off. Another Owner changed the role in
        // between: the undo leaves all of it, and never switches the account on again.
        const developer = await failAfter(
          () => post("role", { role: "developer" }, owner),
          () => saved(post("role", { role: "writer" }, second)),
        );
        expect(await access()).toEqual({ role: "writer", disabled: true });
        expect(developer).toHaveLength(1);

        // Switched on by the failed save, and switched off again by another Owner in between:
        // the undo does not write the switch a second time (the log line shows it).
        const on = await failAfter(
          () => post("enable", {}, owner),
          () => saved(post("disable", {}, second)),
        );
        expect(await access()).toEqual({ role: "writer", disabled: true });
        expect(on).toHaveLength(1);
      });

      it("the same staff change saved twice: the second, successful one stays", async () => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw(sql: string, bindings: unknown[]): Promise<{ rows: { open: boolean }[] }>;
        };
        const post = (id: string, path: string, body: object, headers: Headers) =>
          api.post(`/admin/users/${id}/${path}`, body, { headers, ...ok });
        const access = async (id: string) => {
          const { role, disabled } = await rbac.getAccess(id);
          return { role, disabled };
        };
        /** A manager who has sent one invite that is still open. */
        const inviter = async (email: string) => {
          const id = (await staffUser(container, "manager")).user.id;
          const invite = await api.post(
            "/admin/staff/invites",
            { email, role: "writer" },
            { headers: owner, ...ok },
          );
          expect(invite.status).toBeLessThan(300);
          await pg.raw("update staff_invite_role set invited_by = ? where email = ?", [id, email]);
          return id;
        };
        const invitesOpen = async (id: string) =>
          (
            await pg.raw(
              `select i.deleted_at is null as open from invite i
                 join staff_invite_role s on s.invite_id = i.id where s.invited_by = ?`,
              [id],
            )
          ).rows.map((r) => r.open);
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

        // Switched off twice, in the same second and more than a second apart: the account
        // stays off and the leaver's invite stays closed.
        for (const gap of [0, 1200]) {
          const leaver = await inviter(`leaver${gap}@example.test`);
          while (Date.now() % 1000 > 120) await wait(10);
          const lines = await failAfter(
            () => post(leaver, "disable", {}, owner),
            async () => {
              await wait(gap);
              await saved(post(leaver, "disable", {}, second));
            },
          );
          expect(await access(leaver)).toEqual({ role: "manager", disabled: true });
          expect(await invitesOpen(leaver)).toEqual([false]);
          expect(lines).toHaveLength(1);
        }

        // Nobody in between: the account is on again and the invite open again, as before.
        const stays = await inviter("stays@example.test");
        expect(await failAfter(() => post(stays, "disable", {}, owner))).toEqual([]);
        expect(await access(stays)).toEqual({ role: "manager", disabled: false });
        expect(await invitesOpen(stays)).toEqual([true]);

        // The same lower role given twice: it stays.
        const demoted = (await staffUser(container, "manager")).user.id;
        const role = await failAfter(
          () => post(demoted, "role", { role: "writer" }, owner),
          () => saved(post(demoted, "role", { role: "writer" }, second)),
        );
        expect(await access(demoted)).toEqual({ role: "writer", disabled: false });
        expect(role).toHaveLength(1);
        // The log line names the action, who pressed and the account, by id.
        expect(role[0]).toMatch(/rollback of role\.change by user_\w+ for user=user_\w+ skipped/);

        // A failed "switch on" with a password reset in between ends as off, the safe side.
        const off = (await staffUser(container, "writer")).user.id;
        await saved(post(off, "disable", {}, owner));
        const on = await failAfter(
          () => post(off, "enable", {}, owner),
          async () => {
            await wait(1100); // a later second than the switch: the reset writes a new time
            await rbac.revokeSessions(off);
          },
        );
        expect(await access(off)).toEqual({ role: "writer", disabled: true });
        expect(on).toHaveLength(1);
        expect(on[0]).toMatch(/rollback of user\.enable by user_\w+ .* switched off/);

        // A failed switch-off of an account that was off already, and another Owner switched it
        // on in between: that successful switch-on stays.
        const again = await failAfter(
          () => post(off, "disable", {}, owner),
          () => saved(post(off, "enable", {}, second)),
        );
        expect(await access(off)).toEqual({ role: "writer", disabled: false });
        expect(again).toHaveLength(1);
        expect(again[0]).toMatch(/rollback of user\.disable .* skipped/);

        // A failed switch-off of a Developer account, and the Owner gave it support access in
        // between: the access still runs.
        const developer = (await staffUser(container, "developer")).user.id;
        const support = await failAfter(
          () => post(developer, "disable", {}, owner),
          () =>
            saved(
              post(
                developer,
                "support-access",
                { duration: "1h", reason: "Looking at a payment problem with the Owner" },
                second,
              ),
            ),
        );
        expect(await access(developer)).toEqual({ role: "developer", disabled: false });
        expect((await rbac.getAccess(developer)).support_ends_at).toBeTruthy();
        expect(support).toHaveLength(1);
      });
    });
  },
});
