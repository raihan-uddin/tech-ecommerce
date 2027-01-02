import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

// Core's invite resend and cancel: without staff.manage, only the invites the role may send
// (lib/staff/invite-write-guard.ts). staff.manage is unchanged.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("invite resend and cancel", () => {
      let tried: number;

      beforeEach(async () => {
        tried = 0;
        resetRateLimits();
        await seedRoles(getContainer());
      });

      /** Each made or resent invite stores an unsent email row; wait for it before the reset. */
      const emailTried = async () => {
        tried++;
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        for (let i = 0; i < 200; i++) {
          const { rows } = await pg.raw(
            "select count(*)::int as n from notification where template = 'staff-invite'",
          );
          if (rows[0].n >= tried) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("The unsent invite email was not counted");
      };

      const made = async (headers: object, email: string, role: string, location_id?: string) => {
        const res = await api.post(
          "/admin/staff/invites",
          { email, role, location_id },
          { headers, ...ok },
        );
        expect([email, res.status]).toEqual([email, 201]);
        await emailTried();
        return res.data.invite.id as string;
      };
      const resend = async (id: string, headers: object) => {
        const res = await api.post(`/admin/invites/${id}/resend`, {}, { headers, ...ok });
        if (res.status === 200) await emailTried();
        return res.status;
      };
      const cancel = async (id: string, headers: object) =>
        (await api.delete(`/admin/invites/${id}`, { headers, ...ok })).status;
      // Core's invite update does not take an expiry: set it in the test database.
      const expire = (id: string) =>
        getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update invite set expires_at = now() - interval '1 minute' where id = ?", [id]);

      it("a Manager resends and cancels only the invites a Manager may send", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const [own, other] = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations([{ name: "Uttara Showroom" }, { name: "Mirpur Showroom" }]);
        await rbac.setUserRole(manager.user.id, "manager", own!.id);

        const higher = await made(owner.headers, "mgr@shop.test", "manager");
        const accounts = await made(owner.headers, "acc@shop.test", "accounts");
        const elsewhere = await made(owner.headers, "there@shop.test", "sales_showroom", other!.id);
        const expired = await made(owner.headers, "old@shop.test", "sales_showroom", own!.id);
        await expire(expired);
        const [plain] = await container
          .resolve(Modules.USER)
          .createInvites([{ email: "plain@shop.test" }]);

        for (const id of [higher, accounts, elsewhere, plain!.id]) {
          expect([id, await resend(id, manager.headers)]).toEqual([id, 403]);
          expect([id, await cancel(id, manager.headers)]).toEqual([id, 403]);
        }
        // Expired: not sent again.
        expect(await resend(expired, manager.headers)).toBe(403);

        // A Sales invite at the Manager's own location: resend, then cancel.
        const sales = await made(manager.headers, "sales@shop.test", "sales_showroom", own!.id);
        expect(await resend(sales, manager.headers)).toBe(200);
        expect(await cancel(sales, manager.headers)).toBe(200);

        // Nothing refused above was changed.
        const left = await container
          .resolve(Modules.USER)
          .listInvites({ id: [higher, accounts, elsewhere, plain!.id, expired] });
        expect(left).toHaveLength(5);
        const stillExpired = left.find((i) => i.id === expired)!;
        expect(new Date(stillExpired.expires_at).getTime()).toBeLessThan(Date.now());
      });

      it("the Owner resends and cancels any invite, expired or made through core", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const higher = await made(owner.headers, "mgr@shop.test", "manager");
        await expire(higher);
        const [plain] = await container
          .resolve(Modules.USER)
          .createInvites([{ email: "plain@shop.test" }]);
        expect(await resend(higher, owner.headers)).toBe(200);
        expect(await resend(plain!.id, owner.headers)).toBe(200);
        expect(await cancel(higher, owner.headers)).toBe(200);
        expect(await cancel(plain!.id, owner.headers)).toBe(200);
      });
    });
  },
});
