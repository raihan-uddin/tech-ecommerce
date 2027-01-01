import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import { adminAppUrl } from "../staff/admin-url";
import { adminInviteUrl } from "../staff/invite-email";
import { sendStaffPasswordReset } from "../staff/password-reset-email";
import { config as subscriberConfig } from "../../subscribers/staff-password-reset-email";

const sent: { to: { email: string }[]; subject: string; text: string; tags?: string[] }[] = [];
jest.mock("../email/brevo", () => ({
  sendBrevoEmail: jest.fn(async (_cfg: unknown, msg: (typeof sent)[number]) => {
    sent.push(msg);
  }),
}));
jest.mock("../email/order-emails", () => ({
  storeInfo: jest.fn(async () => ({ name: "Shop", url: "https://shop.example" })),
}));

const TOKEN = "reset-token-fixture-0001";
const env = { STOREFRONT_URL: "https://shop.example" };

function container(over: { user?: boolean; disabled?: boolean; connector?: boolean } = {}) {
  const logs: string[] = [];
  const c = {
    resolve(key: string) {
      if (key === ContainerRegistrationKeys.LOGGER) {
        return { warn: (m: string) => logs.push(m), error: (m: string) => logs.push(m) };
      }
      if (key === ContainerRegistrationKeys.PG_CONNECTION) {
        const rows =
          over.user === false
            ? []
            : [{ id: "user_1", email: "Staff@Shop.example", own_login: true }];
        return { raw: async () => ({ rows }) };
      }
      if (key === STAFF_RBAC_MODULE) {
        return {
          listStaffSecurities: async () =>
            over.disabled ? [{ user_id: "user_1", disabled: true }] : [],
        };
      }
      if (key === INTEGRATIONS_MODULE) {
        return { getConfig: async () => (over.connector === false ? null : { values: {} }) };
      }
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as MedusaContainer;
  return { c, logs };
}

const event = { entity_id: "Staff@Shop.example", actor_type: "user", token: TOKEN };

describe("staff password reset email", () => {
  beforeEach(() => sent.splice(0));

  it("links to the admin's reset page; the invite link is unchanged", () => {
    expect(adminAppUrl(env, "/reset-password", TOKEN)).toBe(
      `https://admin.shop.example/app/reset-password?token=${TOKEN}`,
    );
    expect(adminInviteUrl(env, TOKEN)).toBe(`https://admin.shop.example/app/invite?token=${TOKEN}`);
  });

  it("emails an existing, switched-on staff account once, and never logs the token", async () => {
    const { c, logs } = container();
    await expect(sendStaffPasswordReset(c, event, env)).resolves.toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([{ email: "Staff@Shop.example" }]);
    expect(sent[0]!.tags).toEqual(["staff-password-reset"]);
    expect(sent[0]!.text).toContain(`/app/reset-password?token=${TOKEN}`);
    expect(sent[0]!.text).toContain("15 minutes");
    expect(logs.join(" ")).not.toContain(TOKEN);
  });

  it("sends nothing to customers, unknown or switched-off accounts, or without the connector", async () => {
    await expect(
      sendStaffPasswordReset(container().c, { ...event, actor_type: "customer" }, env),
    ).resolves.toBe("skipped");
    await expect(sendStaffPasswordReset(container({ user: false }).c, event, env)).resolves.toBe(
      "skipped",
    );
    await expect(sendStaffPasswordReset(container({ disabled: true }).c, event, env)).resolves.toBe(
      "skipped",
    );
    const off = container({ connector: false });
    await expect(sendStaffPasswordReset(off.c, event, env)).resolves.toBe("no_connector");
    expect(off.logs.join(" ")).not.toContain(TOKEN);
    expect(sent).toHaveLength(0);
  });

  it("listens to core's password reset event", () => {
    expect(subscriberConfig.event).toBe("auth.password_reset");
  });
});
