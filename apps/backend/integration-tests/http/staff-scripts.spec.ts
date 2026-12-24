import { randomUUID } from "node:crypto";
import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { BREVO_API } from "../../src/lib/email/brevo";
import { activeOwnerIds } from "../../src/lib/rbac/owners";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import disableStaff from "../../src/scripts/disable-staff";
import grantOwner from "../../src/scripts/grant-owner";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Issues 1979 and 2041. Brevo is mocked: no email leaves the test. Other fetch calls pass through.
const realFetch = global.fetch;
const BREVO = {
  provider: "brevo",
  mode: "live",
  api_key: "test-api-key-0000000000000000-ABCD",
  from_email: "shop@example.test",
  from_name: "Test Shop",
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("staff accounts from the server: grant-owner (issue 1979) and disable-staff (issue 2041)", () => {
      let container: MedusaContainer;
      let sent: { to: string; text: string }[];
      let brevoFailsFor: string | null;

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        await seedRoles(container);
        sent = [];
        brevoFailsFor = null;
        global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          if (!String(input).startsWith(BREVO_API)) return realFetch(input, init);
          const body = JSON.parse(String(init?.body));
          const to = body.to[0].email as string;
          if (to === brevoFailsFor) return new Response("{}", { status: 500 });
          sent.push({ to, text: body.textContent });
          return new Response(JSON.stringify({ messageId: "m" }), { status: 201 });
        }) as typeof fetch;
      });
      afterEach(() => {
        global.fetch = realFetch;
        jest.restoreAllMocks();
      });

      const emailConnector = (values: object | null) =>
        jest
          .spyOn(container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE), "getConfig")
          .mockResolvedValue(values && ({ slug: "email", values } as never));

      /** Runs a script; what it said, one line each. */
      async function said(script: typeof grantOwner, args: string[]) {
        const lines: string[] = [];
        const logger = container.resolve<Logger>(ContainerRegistrationKeys.LOGGER);
        const spies = (["info", "warn"] as const).map((level) =>
          jest
            .spyOn(logger, level)
            .mockImplementation(((m: string) => void lines.push(m)) as never),
        );
        try {
          await script({ container, args });
        } finally {
          spies.forEach((s) => s.mockRestore());
        }
        return lines.join("\n");
      }
      const run = (...args: string[]) => said(grantOwner, args);
      const switchOff = (...args: string[]) => said(disableStaff, args);

      const logged = (action: string) =>
        container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });
      const roleChanges = () => logged("role.change");

      it("without apply it only says what it would do", async () => {
        emailConnector(BREVO);
        const owner = await staffUser(container, "owner");
        const helper = await staffUser(container);

        const said = await run(helper.user.email);
        expect(said).toContain(owner.user.email);
        expect(said).toContain("Nothing written");
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        expect(await roleChanges()).toHaveLength(0);
        expect(sent).toEqual([]);
      });

      it("apply: Owner, logged as the server's change, and the other active Owners are told", async () => {
        emailConnector(BREVO);
        const owner = await staffUser(container, "owner");
        const second = await staffUser(container, "owner");
        const off = await staffUser(container, "owner");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserDisabled(off.user.id, true);
        const helper = await staffUser(container);
        brevoFailsFor = second.user.email;

        const said = await run(helper.user.email, "apply");
        expect((await activeOwnerIds(container)).sort()).toEqual(
          [owner.user.id, second.user.id, helper.user.id].sort(),
        );
        const [entry, ...more] = await roleChanges();
        expect(more).toEqual([]);
        expect(entry).toMatchObject({
          source: "system",
          actor_user_id: null,
          actor_role: null,
          entity_id: helper.user.id,
          before: { role: null },
          after: { role: "owner" },
        });
        expect(sent.map((m) => m.to)).toEqual([owner.user.email]);
        expect(sent[0]!.text).toContain(helper.user.email);
        expect(said).toContain(`Told by email: ${owner.user.email}`);
        expect(said).toContain(`NOT told by email: ${second.user.email}`);
        expect(said).not.toContain(off.user.email);

        // The new Owner can do the next step of the runbook: switch the first one off and on.
        for (const step of ["disable", "enable"]) {
          const res = await api.post(
            `/admin/users/${owner.user.id}/${step}`,
            {},
            { headers: helper.headers, validateStatus: () => true },
          );
          expect([step, res.status, res.data.message]).toEqual([step, 200, undefined]);
        }
      });

      it.each([
        ["not set up", null, "not set up"],
        ["in test mode", { ...BREVO, mode: "sandbox" }, "test mode"],
      ])(
        "email connector %s: the role is given and the script says so",
        async (_n, values, why) => {
          emailConnector(values);
          const owner = await staffUser(container, "owner");
          const helper = await staffUser(container);

          const said = await run(helper.user.email, "apply");
          expect(said).toContain(`NOT told by email: ${owner.user.email}`);
          expect(said).toContain(why);
          expect(sent).toEqual([]);
          expect(await activeOwnerIds(container)).toContain(helper.user.id);
        },
      );

      it("the activity log cannot be written: the role is taken back and nobody is told", async () => {
        emailConnector(BREVO);
        const owner = await staffUser(container, "owner");
        const helper = await staffUser(container);
        const spy = jest
          .spyOn(container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE), "createAuditEntries")
          .mockRejectedValue(new Error("audit store down") as never);

        // The workflow engine rejects with a copy of the error, not an Error itself.
        await expect(run(helper.user.email, "apply")).rejects.toMatchObject({
          message: expect.stringContaining("audit store down"),
        });
        expect(spy).toHaveBeenCalled();
        spy.mockRestore();
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        expect(await roleChanges()).toHaveLength(0);
        expect(sent).toEqual([]);
      });

      it("the dry run says whether the account can sign in, and with a second step", async () => {
        const auth = container.resolve(Modules.AUTH);
        const helper = await staffUser(container);
        const { email, id } = helper.user;
        expect(await run(email)).toContain("Can sign in: NO");

        // A login somebody left behind with this address: it signs in nobody here.
        const { authIdentity } = await auth.register("emailpass", {
          body: { email, password: ["grant", randomUUID()].join("-") },
        } as never);
        expect(await run(email)).toContain("Can sign in: NO");

        await auth.updateAuthIdentities({ id: authIdentity!.id, app_metadata: { user_id: id } });
        expect(await run(email)).toContain("Can sign in: yes, two-factor sign-in off");
        const factors = jest
          .spyOn(auth, "listAuthMfa")
          .mockResolvedValue([{ id: "authmfa_1" }] as never);
        expect(await run(email)).toContain("two-factor sign-in on");
        expect(factors).toHaveBeenCalledWith({
          auth_identity_id: authIdentity!.id,
          status: "enabled",
        });
      });

      it("refuses, says why and writes nothing", async () => {
        const owner = await staffUser(container, "owner");
        const off = await staffUser(container);
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserDisabled(off.user.id, true);
        const helper = await staffUser(container);
        const email = helper.user.email;

        await expect(run("nobody@example.test", "apply")).rejects.toThrow("no staff account");
        await expect(run(email.toUpperCase(), "apply")).rejects.toThrow("no staff account");
        await expect(run(off.user.email, "apply")).rejects.toThrow("switched off");
        await expect(run(owner.user.email, "apply")).rejects.toThrow("already an Owner");
        await expect(run()).rejects.toThrow("Usage");
        await expect(run(email, "aply")).rejects.toThrow("Usage");
        await expect(run(email, "apply", "more")).rejects.toThrow("Usage");
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        expect(await roleChanges()).toHaveLength(0);
      });

      it("disable-staff: without apply it only says what it would do", async () => {
        emailConnector(BREVO);
        const owner = await staffUser(container, "owner");
        const helper = await staffUser(container, "owner");

        const lines = await switchOff(helper.user.email);
        expect(lines).toContain(`Active Owners after this: ${owner.user.email}`);
        expect(lines).toContain("Nothing written");
        expect(await activeOwnerIds(container)).toHaveLength(2);
        expect(await logged("user.disable")).toHaveLength(0);
        expect(sent).toEqual([]);
      });

      it("disable-staff apply: signed out, logged as the server's change, and the other active Owners are told", async () => {
        emailConnector(BREVO);
        const owner = await staffUser(container, "owner");
        const helper = await staffUser(container, "owner");
        const staffList = () =>
          api.get("/admin/staff", { headers: helper.headers, validateStatus: () => true });
        expect((await staffList()).status).toBe(200);
        const invite = await api.post(
          "/admin/staff/invites",
          { email: "waiting@example.test", role: "manager" },
          { headers: helper.headers },
        );
        expect(invite.status).toBeLessThan(300);

        const lines = await switchOff(helper.user.email, "apply");
        expect((await staffList()).status).toBe(403);
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        const entries = [
          ...(await logged("user.disable")),
          ...(await logged("staff.invite.revoke")),
        ];
        expect(entries).toHaveLength(2);
        for (const entry of entries) {
          expect(entry).toMatchObject({ source: "system", actor_user_id: null, actor_role: null });
        }
        expect(entries[0]!.entity_id).toBe(helper.user.id);
        const told = sent.filter((m) => m.text.includes("is switched off"));
        expect(told.map((m) => m.to)).toEqual([owner.user.email]);
        expect(told[0]!.text).toContain(helper.user.email);
        expect(lines).toContain(`Told by email: ${owner.user.email}`);

        // Switched on again in the admin, the old session still does not work.
        const on = await api.post(
          `/admin/users/${helper.user.id}/enable`,
          {},
          { headers: owner.headers },
        );
        expect(on.status).toBe(200);
        expect((await staffList()).status).toBe(401);
        const [enabled] = await logged("user.enable");
        expect(enabled).toMatchObject({ source: "medusa", actor_user_id: owner.user.id });
      });

      it("disable-staff apply: the Cloudflare settings cannot be read, the account is off and the Owners are told", async () => {
        const owner = await staffUser(container, "owner");
        const helper = await staffUser(container, "owner");
        jest
          .spyOn(container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE), "getConfig")
          .mockImplementation((async (slug: string) => {
            if (slug === "cloudflare_access") throw new Error("cannot be read");
            return { slug, values: BREVO };
          }) as never);

        const lines = await switchOff(helper.user.email, "apply");
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        expect(lines).toContain("The Cloudflare Access staff group was not updated");
        expect(lines).toContain(`Told by email: ${owner.user.email}`);
        expect(sent.map((m) => m.to)).toEqual([owner.user.email]);
      });

      it("disable-staff refuses, says why and writes nothing", async () => {
        const owner = await staffUser(container, "owner");
        const off = await staffUser(container, "manager");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserDisabled(off.user.id, true);

        for (const mode of [[], ["apply"]]) {
          await expect(switchOff(owner.user.email, ...mode)).rejects.toThrow(
            "needs an active Owner",
          );
          await expect(switchOff("nobody@example.test", ...mode)).rejects.toThrow(
            "no staff account",
          );
          await expect(switchOff(off.user.email, ...mode)).rejects.toThrow("switched off already");
        }
        await expect(switchOff()).rejects.toThrow("Usage");
        await expect(switchOff(owner.user.email, "aply")).rejects.toThrow("Usage");
        expect(await activeOwnerIds(container)).toEqual([owner.user.id]);
        expect(await logged("user.disable")).toHaveLength(0);
      });
    });
  },
});
