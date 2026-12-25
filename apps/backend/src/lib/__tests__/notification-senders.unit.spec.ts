import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { POST } from "../../api/auth/customer/phonepass/reset-password/route";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import { sendStaffInviteEmail } from "../staff/invite-email";
import { sendStaffPasswordReset } from "../staff/password-reset-email";

const sent: { to: { email: string }[]; subject: string; html: string; text: string }[] = [];
jest.mock("../email/brevo", () => ({
  sendBrevoEmail: jest.fn(async (_cfg: unknown, msg: (typeof sent)[number]) => {
    sent.push(msg);
  }),
}));
jest.mock("../email/order-emails", () => ({
  storeInfo: jest.fn(async () => ({ name: "The Shop", url: "https://shop.example" })),
}));
jest.mock("../phonepass", () => ({
  findAccount: jest.fn(async () => ({ phone: "01700000000", customerId: "cus_1" })),
}));
jest.mock("../bangla-site", () => ({
  linkLocale: jest.fn(async (_scope: unknown, locale: string) => locale),
}));

const TOKEN = "reset-token-fixture-0001";
const INVITE = "invite-token-fixture-0001";

function box(
  over: {
    notifications?: unknown;
    connector?: boolean;
    customer?: { email?: string | null; first_name?: string | null; last_name?: string | null };
  } = {},
) {
  const logs: string[] = [];
  const minted: unknown[] = [];
  const c = {
    hasRegistration: (key: string) => over.notifications !== undefined && key === "shop_settings",
    resolve(key: string) {
      if (key === ContainerRegistrationKeys.LOGGER) {
        return {
          info: (m: string) => logs.push(m),
          warn: (m: string) => logs.push(m),
          error: (m: string) => logs.push(m),
        };
      }
      if (key === "shop_settings") return { getSetting: async () => over.notifications };
      if (key === INTEGRATIONS_MODULE) {
        return { getConfig: async () => (over.connector === false ? null : { values: {} }) };
      }
      if (key === ContainerRegistrationKeys.PG_CONNECTION) {
        return {
          raw: async () => ({
            rows: [{ id: "user_1", email: "staff@shop.example", own_login: true }],
          }),
        };
      }
      if (key === Modules.USER) {
        return {
          retrieveInvite: async () => ({
            email: "new@shop.example",
            token: INVITE,
            expires_at: "2026-12-19T05:30:00.000Z",
            accepted: false,
          }),
        };
      }
      if (key === STAFF_INVITE_MODULE) {
        return { listStaffInviteRoles: async () => [{ role_key: "manager" }] };
      }
      if (key === STAFF_RBAC_MODULE) {
        return {
          listRoles: async () => [{ key: "manager", name: { en: "Manager", bn: "" } }],
          listStaffSecurities: async () => [],
        };
      }
      if (key === Modules.CUSTOMER) {
        return {
          retrieveCustomer: async () =>
            over.customer ?? {
              email: "buyer@example.test",
              first_name: "<b>Karim",
              last_name: "Ahmed",
            },
        };
      }
      if (key === Modules.AUTH) {
        return {
          createPasswordResetToken: async (input: unknown) => {
            minted.push(input);
            return { jti: "jti-1" };
          },
        };
      }
      if (key === ContainerRegistrationKeys.CONFIG_MODULE) {
        return {
          projectConfig: { http: { jwtSecret: "unit-test-secret-unit-test", jwtOptions: {} } },
        };
      }
      throw new Error(`unexpected ${key}`);
    },
  };
  return { c: c as unknown as MedusaContainer, logs, minted };
}

const emailOff = {
  enabled: false,
  subject: { en: "", bn: "" },
  body: { en: "", bn: "" },
};

describe("direct notification senders (issue 368)", () => {
  const prev = process.env.STOREFRONT_URL;
  beforeEach(() => {
    sent.splice(0);
    process.env.STOREFRONT_URL = "https://shop.example";
  });
  afterAll(() => {
    process.env.STOREFRONT_URL = prev;
  });

  it("sends no staff invite and no staff reset when email is off", async () => {
    const invite = box({
      notifications: { templates: { staff_invite: { email: emailOff } } },
    });
    await expect(
      sendStaffInviteEmail(invite.c, "invite_1", { STOREFRONT_URL: "https://shop.example" }),
    ).resolves.toBe("skipped");
    const reset = box({
      notifications: { templates: { staff_password_reset: { email: emailOff } } },
    });
    await expect(
      sendStaffPasswordReset(
        reset.c,
        { entity_id: "staff@shop.example", actor_type: "user", token: TOKEN },
        { STOREFRONT_URL: "https://shop.example" },
      ),
    ).resolves.toBe("skipped");
    expect(sent).toHaveLength(0);
    expect(`${invite.logs} ${reset.logs}`).not.toContain(TOKEN);
    expect(`${invite.logs} ${reset.logs}`).not.toContain(INVITE);
  });

  it("does not mint a customer reset token when every channel is off", async () => {
    const { c, minted } = box({
      notifications: { templates: { password_reset: { email: emailOff } } },
    });
    const res = { sendStatus: jest.fn() };
    await POST(
      { scope: c, validatedBody: { identifier: "01700000000", locale: "en" } } as never,
      res as never,
    );
    expect(res.sendStatus).toHaveBeenCalledWith(201);
    expect(minted).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("escapes a custom reset and still mints a token when only SMS is on", async () => {
    const custom = box({
      notifications: {
        templates: {
          password_reset: {
            email: {
              enabled: true,
              subject: { en: "Reset {customer_name}", bn: "" },
              body: { en: "Hello {customer_name}, open {reset_url}", bn: "" },
            },
          },
        },
      },
    });
    await POST(
      { scope: custom.c, validatedBody: { identifier: "01700000000", locale: "en" } } as never,
      { sendStatus: jest.fn() } as never,
    );
    expect(custom.minted).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Reset <b>Karim Ahmed");
    expect(sent[0]!.html).toContain("Hello &#60;b&#62;Karim Ahmed");
    expect(sent[0]!.html).not.toContain("<b>");
    expect(sent[0]!.text).toContain("Hello <b>Karim Ahmed");

    sent.splice(0);
    const sms = box({
      connector: false,
      notifications: {
        templates: {
          password_reset: {
            email: emailOff,
            sms: { enabled: true, body: { en: "Reset {reset_url}", bn: "" } },
          },
        },
      },
    });
    await POST(
      { scope: sms.c, validatedBody: { identifier: "01700000000", locale: "en" } } as never,
      { sendStatus: jest.fn() } as never,
    );
    expect(sms.minted).toHaveLength(1);
    expect(sent).toHaveLength(0);
    expect(sms.logs.join("\n")).toContain(
      "[notifications] sms password_reset: no provider, not sent",
    );
    expect(sms.logs.join("\n")).not.toContain("01700000000");
    expect(sms.logs.join("\n")).not.toContain("eyJ");
  });

  it("sends today's reset email when no template is saved", async () => {
    const { c, minted } = box();
    await POST(
      { scope: c, validatedBody: { identifier: "01700000000", locale: "bn" } } as never,
      { sendStatus: jest.fn() } as never,
    );
    expect(minted).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("/bn/account/reset-password?token=");
    expect(sent[0]!.text).toContain("30");
    expect(sent[0]!.html).toContain("<!doctype html>");
  });
});
