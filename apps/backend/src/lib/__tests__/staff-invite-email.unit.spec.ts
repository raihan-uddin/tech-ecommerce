import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { renderStaffInvite } from "../email/templates";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import { adminInviteUrl, sendStaffInviteEmail } from "../staff/invite-email";
import { config as subscriberConfig } from "../../subscribers/staff-invite-email";

const sent: { to: { email: string }[]; subject: string; text: string; tags?: string[] }[] = [];
jest.mock("../email/brevo", () => ({
  sendBrevoEmail: jest.fn(async (_cfg: unknown, msg: (typeof sent)[number]) => {
    sent.push(msg);
  }),
}));
jest.mock("../email/order-emails", () => ({
  storeInfo: jest.fn(async () => ({ name: "Shop", url: "https://shop.example" })),
}));

const TOKEN = "invite-token-fixture-0001";
const store = { name: "Shop", url: "https://shop.example" } as Parameters<
  typeof renderStaffInvite
>[0]["store"];

function container(over: { connector?: boolean; accepted?: boolean } = {}) {
  const logs: string[] = [];
  const c = {
    resolve(key: string) {
      if (key === ContainerRegistrationKeys.LOGGER) {
        return { warn: (m: string) => logs.push(m), error: (m: string) => logs.push(m) };
      }
      if (key === Modules.USER) {
        return {
          retrieveInvite: async () => ({
            email: "new@shop.example",
            token: TOKEN,
            expires_at: "2026-12-19T05:30:00.000Z",
            accepted: over.accepted ?? false,
          }),
        };
      }
      if (key === INTEGRATIONS_MODULE) {
        return { getConfig: async () => (over.connector === false ? null : { values: {} }) };
      }
      if (key === STAFF_INVITE_MODULE) {
        return { listStaffInviteRoles: async () => [{ role_key: "manager" }] };
      }
      if (key === STAFF_RBAC_MODULE) {
        return { listRoles: async () => [{ key: "manager", name: { en: "Manager", bn: "" } }] };
      }
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as MedusaContainer;
  return { c, logs };
}

describe("staff invite email", () => {
  beforeEach(() => sent.splice(0));

  it("links to the admin host's invite page with the token", () => {
    expect(adminInviteUrl({ STOREFRONT_URL: "https://www.shop.example" }, TOKEN)).toBe(
      `https://admin.shop.example/app/invite?token=${TOKEN}`,
    );
    expect(adminInviteUrl({ STOREFRONT_URL: "http://localhost:8000" }, TOKEN)).toBe(
      `http://localhost:9000/app/invite?token=${TOKEN}`,
    );
    expect(adminInviteUrl({}, TOKEN)).toBeNull();
  });

  it("says the role, the link and the deadline, in Dhaka time", () => {
    const m = renderStaffInvite({
      store,
      accept_url: `https://admin.shop.example/app/invite?token=${TOKEN}`,
      role: "Manager",
      expires_at: new Date("2026-12-19T05:30:00.000Z"),
    });
    expect(m.subject).toBe("You're invited to the Shop admin");
    expect(m.text).toContain("as Manager");
    expect(m.text).toContain(`token=${TOKEN}`);
    expect(m.text).toContain("19 December");
    expect(m.text).toContain("11:30");
  });

  it("sends the invite once to the invited email, tagged, and never logs the token", async () => {
    const { c, logs } = container();
    await expect(
      sendStaffInviteEmail(c, "invite_1", { STOREFRONT_URL: "https://shop.example" }),
    ).resolves.toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([{ email: "new@shop.example" }]);
    expect(sent[0]!.tags).toEqual(["staff-invite"]);
    expect(sent[0]!.text).toContain("as Manager");
    expect(logs.join(" ")).not.toContain(TOKEN);
  });

  it("sends nothing without the email connector or for an accepted invite", async () => {
    const off = container({ connector: false });
    await expect(
      sendStaffInviteEmail(off.c, "invite_1", { STOREFRONT_URL: "https://shop.example" }),
    ).resolves.toBe("no_connector");
    expect(off.logs.join(" ")).not.toContain(TOKEN);
    const done = container({ accepted: true });
    await expect(
      sendStaffInviteEmail(done.c, "invite_1", { STOREFRONT_URL: "https://shop.example" }),
    ).resolves.toBe("skipped");
    expect(sent).toHaveLength(0);
  });

  it("listens to new and resent invites", () => {
    expect(subscriberConfig.event).toEqual(["invite.created", "invite.resent"]);
  });
});
