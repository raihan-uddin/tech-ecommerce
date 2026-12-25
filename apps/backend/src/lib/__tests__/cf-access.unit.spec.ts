import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { CONNECTORS } from "../../modules/integrations/catalog";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import { MANAGED_KEY, planSync, syncAccessGroup, type AccessGroup } from "../staff/cf-access";
import { config as subscriberConfig } from "../../subscribers/staff-access-sync";
import { config as jobConfig } from "../../jobs/staff-access-sync";

jest.mock("../audit/record", () => ({ recordAudit: jest.fn(async () => undefined) }));

const TOKEN = "cf-token-fixture-000000000000000000";
const cfg = {
  account_id: "0123456789abcdef0123456789abcdef",
  group_id: "11111111-2222-3333-4444-555555555555",
  api_token: TOKEN,
};
const email = (e: string) => ({ email: { email: e } });

describe("Cloudflare Access staff sync plan", () => {
  const group: AccessGroup = {
    name: "Shop staff",
    include: [email("owner@cf-login.example"), email("old@shop.example"), { everyone: {} }],
  };

  it("adds new staff, removes only emails it added, keeps manual emails and other rules", () => {
    const plan = planSync(group, ["New@Shop.example", "kept@shop.example"], ["old@shop.example"]);
    expect(plan.added).toEqual(["kept@shop.example", "new@shop.example"]);
    expect(plan.removed).toEqual(["old@shop.example"]);
    expect(plan.include).toEqual([
      email("owner@cf-login.example"),
      { everyone: {} },
      email("kept@shop.example"),
      email("new@shop.example"),
    ]);
    expect(plan.managed).toEqual(["kept@shop.example", "new@shop.example"]);
  });

  it("never removes an email someone added by hand, even when it is no staff account", () => {
    const plan = planSync(group, [], []);
    expect(plan.removed).toEqual([]);
    expect(plan.include).toEqual(group.include);
  });

  it("forgets a managed email someone already took out by hand", () => {
    const plan = planSync(
      { name: "g", include: [email("a@x.example")] },
      ["a@x.example"],
      ["gone@x.example"],
    );
    expect(plan.removed).toEqual([]);
    expect(plan.managed).toEqual([]);
  });
});

type Call = { method: string; url: string; auth: string; body: string };

function setup(over: { configured?: boolean; status?: number; include?: unknown[] } = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const infos: string[] = [];
  const saved: unknown[] = [];
  const fetchFn = jest.fn(async (url: string | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    calls.push({
      method: init?.method ?? "GET",
      url: String(url),
      auth: headers.authorization,
      body: String(init?.body ?? ""),
    });
    const status = over.status ?? 200;
    return {
      ok: status < 300,
      status,
      json: async () =>
        status < 300
          ? {
              success: true,
              result: { name: "Shop staff", include: over.include ?? [email("owner@cf.example")] },
            }
          : { success: false, errors: [{ message: TOKEN }] },
    };
  }) as unknown as typeof fetch;
  const container = {
    resolve(key: string) {
      if (key === ContainerRegistrationKeys.LOGGER) {
        return { error: (m: string) => logs.push(m), info: (m: string) => infos.push(m) };
      }
      if (key === INTEGRATIONS_MODULE) {
        return { getConfig: async () => (over.configured === false ? null : { values: cfg }) };
      }
      if (key === Modules.USER) {
        return {
          listUsers: async () => [
            { id: "u1", email: "owner@shop.example" },
            { id: "u2", email: "off@shop.example" },
          ],
          listInvites: async () => [
            { email: "invited@shop.example", expires_at: "2099-01-01T00:00:00Z", accepted: false },
            { email: "expired@shop.example", expires_at: "2000-01-01T00:00:00Z", accepted: false },
            { email: "taken@shop.example", expires_at: "2099-01-01T00:00:00Z", accepted: true },
          ],
        };
      }
      if (key === STAFF_RBAC_MODULE) {
        return { listStaffSecurities: async () => [{ user_id: "u2", disabled: true }] };
      }
      if (key === SHOP_SETTINGS_MODULE) {
        return {
          getSetting: async (k: string) => (k === MANAGED_KEY ? { emails: [] } : null),
          listShopSettings: async () => [],
          createShopSettings: async (row: unknown) => saved.push(row),
          updateShopSettings: async (row: unknown) => saved.push(row),
        };
      }
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as MedusaContainer;
  return { container, fetchFn, calls, logs, infos, saved };
}

describe("Cloudflare Access staff sync run", () => {
  it("does nothing until the connector is saved", async () => {
    const t = setup({ configured: false });
    await expect(syncAccessGroup(t.container, { fetchFn: t.fetchFn })).resolves.toBe(
      "not_configured",
    );
    expect(t.calls).toHaveLength(0);
  });

  it("lets in active staff and waiting invites, not switched-off, expired or accepted ones", async () => {
    const t = setup();
    await expect(syncAccessGroup(t.container, { fetchFn: t.fetchFn })).resolves.toBe("updated");
    expect(t.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(t.calls[0]!.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${cfg.account_id}/access/groups/${cfg.group_id}`,
    );
    expect(t.calls[0]!.auth).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(t.calls[1]!.body);
    expect(body).toEqual({
      name: "Shop staff",
      include: [
        email("owner@cf.example"),
        email("invited@shop.example"),
        email("owner@shop.example"),
      ],
    });
    expect(t.calls.every((c) => !c.url.includes(TOKEN))).toBe(true);
    expect(t.saved).toEqual([
      { key: MANAGED_KEY, value: { emails: ["invited@shop.example", "owner@shop.example"] } },
    ]);
  });

  it("keeps working when the admin runs without Access (ADMIN_ACCESS=off), and says so", async () => {
    process.env.ADMIN_ACCESS = "off";
    try {
      const t = setup();
      await expect(syncAccessGroup(t.container, { fetchFn: t.fetchFn })).resolves.toBe("updated");
      expect(t.infos.join(" ")).toMatch(/ADMIN_ACCESS=off/);
    } finally {
      delete process.env.ADMIN_ACCESS;
    }
    const t = setup();
    await syncAccessGroup(t.container, { fetchFn: t.fetchFn });
    expect(t.infos).toEqual([]);
  });

  it("reports a refusal without logging the token, and changes nothing", async () => {
    const t = setup({ status: 403 });
    await expect(syncAccessGroup(t.container, { fetchFn: t.fetchFn })).resolves.toBe("failed");
    expect(t.calls.map((c) => c.method)).toEqual(["GET"]);
    expect(t.logs.join(" ")).toContain("403");
    expect(t.logs.join(" ")).not.toContain(TOKEN);
    expect(t.saved).toEqual([]);
  });

  it("a follow-up run that cannot read the settings is logged, not left unhandled (issue 2084)", async () => {
    const t = setup();
    const resolve = t.container.resolve.bind(t.container);
    let reads = 0;
    t.container.resolve = ((key: string) =>
      key === INTEGRATIONS_MODULE
        ? {
            getConfig: async () => {
              if (reads++) throw new Error("select ... owner@shop.example - Connection terminated");
              return { values: cfg };
            },
          }
        : resolve(key)) as never;
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      // Two staff changes close together: the second asks for one more run after the first.
      const runs = [1, 2].map(() => syncAccessGroup(t.container, { fetchFn: t.fetchFn }));
      await expect(Promise.all(runs)).resolves.toEqual(["updated", "updated"]);
      await new Promise((done) => setTimeout(done, 20));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    expect(reads).toBe(2);
    expect(unhandled).not.toHaveBeenCalled();
    expect(t.logs).toEqual(["cloudflare access sync: the follow-up run failed (Error)"]);
  });

  it("listens to invite and user changes, runs nightly, and keeps the token secret", () => {
    expect(subscriberConfig.event).toEqual([
      "invite.created",
      "invite.resent",
      "invite.deleted",
      "invite.accepted",
      "user.created",
      "user.updated",
      "user.deleted",
    ]);
    expect(jobConfig).toEqual({ name: "staff-access-sync", schedule: "15 22 * * *" });
    const fields = CONNECTORS.cloudflare_access!.fields;
    expect(fields.filter((f) => f.secret).map((f) => f.key)).toEqual(["api_token"]);
    expect(fields.find((f) => f.key === "account_id")!.schema.safeParse("nope").success).toBe(
      false,
    );
  });
});
