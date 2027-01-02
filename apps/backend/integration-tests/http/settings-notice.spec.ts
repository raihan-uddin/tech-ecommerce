import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import { sendSettingsNotices } from "../../src/jobs/settings-notice";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import staffUserDeleted from "../../src/subscribers/staff-user-deleted";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const later = (min: number) => new Date(Date.now() + min * 60_000);

medusaIntegrationTestRunner({
  env: { STOREFRONT_URL: "https://www.shop.example.test" }, // the admin link is built from it
  testSuite: ({ api, getContainer }) => {
    describe("the Owners hear about changed settings", () => {
      let brevo: ReturnType<typeof mockBrevo>;
      let settings: ShopSettingsModuleService;
      let headers: Record<string, string>;
      let OWNERS: string[];

      const save = async (key: string, value: object) => {
        const res = await api.post(
          `/admin/settings/${key}`,
          { value },
          { headers, validateStatus: () => true },
        );
        expect([key, res.status, res.data.message]).toEqual([key, 200, undefined]);
      };
      const business = async (change: object) =>
        save("business", { ...((await settings.getSetting("business")) as object), ...change });
      /** `min` minutes go by: what happened so far is that much older. */
      const pass = async (min: number) => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          transaction(
            fn: (trx: { raw(sql: string): Promise<unknown> }) => Promise<void>,
          ): Promise<void>;
        };
        await pg.transaction(async (trx) => {
          const ago = `- interval '${min} minutes'`;
          await trx.raw("set local session_replication_role = replica"); // the log is append-only
          await trx.raw(`update audit_entry set created_at = created_at ${ago}`);
          await trx.raw(
            `update notification set created_at = created_at ${ago},
               idempotency_key = id || random(), -- it has the time in it
               data = case when jsonb_exists(data, 'until') then jsonb_set(data, '{until}',
                 to_jsonb(to_char(((data->>'until')::timestamptz ${ago}) at time zone 'UTC',
                                  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) else data end`,
          );
          await trx.raw(
            `update notification set data = jsonb_set(data, '{coming,at}',
                 to_jsonb(((data->'coming'->>'at')::timestamptz ${ago})::text))
               where jsonb_exists(data, 'coming')`,
          );
        });
      };
      const run = async (min: number) => {
        await pass(min);
        return sendSettingsNotices(getContainer());
      };
      const to = () => brevo.sent.map((m) => m.to).sort();

      beforeEach(async () => {
        brevo = mockBrevo();
        const container = getContainer();
        await seedRoles(container);
        await seedStore(container, client!);
        await seedSettings(container, client!);
        settings = container.resolve(SHOP_SETTINGS_MODULE);
        await configureEmail(container, "live");
        const owners = [await staffUser(container, "owner"), await staffUser(container, "owner")];
        OWNERS = owners.map((o) => o.user.email).sort();
        headers = owners.find((o) => o.user.email === OWNERS[0])!.headers;
        await staffUser(container, "manager");
        await save("order_alerts", { emails: ["alerts@example.test", "kept@example.test"] });
        await run(6); // told already
        await pass(31);
        brevo.sent.length = 0;
      });
      afterEach(() => jest.restoreAllMocks());

      it("one email to each Owner about several saves, in both languages", async () => {
        const old = (await settings.getSetting("business")) as { hotline: string };
        await business({ hotline: "01711111111" });
        await business({ hotline: "01722222222", whatsapp: "01733333333" });
        await save("couriers", {
          tracking_url_templates: { pathao: "https://pathao.example.test/{tracking_number}" },
        });
        const body = { en: "Secret words {order_no}", bn: "" };
        await save("notifications", {
          templates: { order_placed: { sms: { enabled: false, body } } },
        });
        // A save that is not about these parts is not told.
        await business({ holiday_note: { en: "Closed on Friday", bn: "" } });

        expect(await run(6)).toBe(2);
        expect(to()).toEqual(OWNERS);
        const { subject, text, html } = brevo.sent[0]!;
        expect(subject).toBe("Shop settings were changed · শপের সেটিংস বদলানো হয়েছে");
        for (const part of [
          `Changed by: ${OWNERS[0]}`,
          `Hotline: ${old.hotline} → 01722222222`,
          `হটলাইন: ${old.hotline} → 01722222222`,
          "Tracking link of Pathao: empty → pathao. example. test (https: //pathao. example. test/{tracking_number})",
          "Messages to customers and staff: Order placed",
          "গ্রাহক ও স্টাফদের মেসেজ: অর্ডার গ্রহণ",
          "https://admin.shop.example.test/app/settings/activity-log",
        ]) {
          expect(text).toContain(part);
        }
        expect(text).not.toMatch(/Secret words|01711111111|Closed on Friday/);
        expect(html).not.toContain("<script");
        expect(await run(1)).toBe(0);
        expect(await run(60)).toBe(0);
      });

      it("waits for a pause, at most 15 minutes, and 30 minutes after the last one", async () => {
        await business({ hotline: "01711111111" });
        expect(await run(4)).toBe(0);
        await business({ hotline: "01722222222" });
        expect(await run(4)).toBe(0); // 8 minutes after the first save, 4 after the last
        await business({ hotline: "01733333333" });
        expect(await run(4)).toBe(0);
        await business({ hotline: "01744444444" });
        expect(await run(4)).toBe(2);
        expect(brevo.sent[0]!.text).toContain("→ 01744444444");
        await business({ hotline: "01755555555" });
        expect(await run(20)).toBe(0);
        expect(await run(11)).toBe(2);
        expect(brevo.sent[2]!.text).toContain("Hotline: 01744444444 → 01755555555");
      });

      it("the order alert list: how many to the Owners; a removed address only hears that it ends", async () => {
        await save("order_alerts", { emails: ["KEPT@example.test", "new@example.test"] });
        expect(await run(4)).toBe(0);
        expect(await run(2)).toBe(3);
        expect(to()).toEqual(["alerts@example.test", ...OWNERS]);
        const owner = brevo.sent.find((m) => m.to === OWNERS[0])!;
        expect(owner.text).toContain("Order alert addresses: 1 added, 1 removed");
        expect(owner.text).not.toMatch(/alerts@|kept@|new@/i);
        const removed = brevo.sent.find((m) => m.to === "alerts@example.test")!;
        expect(removed.text).toContain("taken off the list");
        expect(removed.text).not.toMatch(/kept@|new@|-owner@|admin\./i);
        // Once a day at most.
        await save("order_alerts", { emails: ["kept@example.test", "alerts@example.test"] });
        await save("order_alerts", { emails: ["kept@example.test"] });
        expect(await run(31)).toBe(3); // the Owners, and new@example.test
        expect(to().filter((a) => a === "alerts@example.test")).toHaveLength(1);
        // Only capitals.
        await save("order_alerts", { emails: ["Kept@example.test"] });
        expect(await run(31)).toBe(2);
        expect(brevo.sent.at(-1)!.text).toContain(
          "Order alert addresses: changed, but no address was added or removed",
        );
      });

      it("messages that are saved again as they were are not named", async () => {
        const sms = { enabled: true, body: { en: "Order {order_no}", bn: "অর্ডার {order_no}" } };
        const templates = { order_placed: { sms }, order_shipped: { sms } };
        await save("notifications", { templates });
        expect(await run(6)).toBe(2);
        await pass(31);
        brevo.sent.length = 0;
        await save("notifications", { templates });
        await save("notifications", { templates, review_request_days: 5 });
        await save("business", (await settings.getSetting("business")) as object);
        expect(await run(6)).toBe(0);
        await save("notifications", {
          templates: { ...templates, order_shipped: { sms: { ...sms, enabled: false } } },
          review_request_days: 5,
        });
        expect(await run(6)).toBe(2);
        expect(brevo.sent[0]!.text).toMatch(/^Messages to customers and staff: Order shipped$/m);
      });

      it("an address that was taken off is told however often the list is saved after it", async () => {
        await save("order_alerts", { emails: ["kept@example.test"] });
        for (let i = 0; i < 101; i++) {
          await save("order_alerts", {
            emails: ["kept@example.test", ...(i % 2 ? [] : ["other@example.test"])],
          });
        }
        await save("order_alerts", { emails: ["kept@example.test"] });
        expect(await run(6)).toBe(3);
        expect(to()).toEqual(["alerts@example.test", ...OWNERS]);
        expect(brevo.sent.find((m) => m.to === OWNERS[0])!.text).toContain("0 added, 1 removed");
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const { rows } = await pg.raw(
          "select distinct resource_type from notification where template = 'staff-order-alerts-stopped'",
        );
        expect(rows).toEqual([{ resource_type: "audit_entry" }]);
      });

      it("names the values that were there before one was set back", async () => {
        const { hotline } = (await settings.getSetting("business")) as { hotline: string };
        await business({ hotline: "01711111111" });
        await business({ hotline: "01722222222" });
        await business({ hotline });
        await run(6);
        expect(brevo.sent[0]!.text).toContain(
          `Hotline: ${hotline}: changed and set back (saved 3 times). In between: 01722222222; 01711111111`,
        );
      });

      it("one long link does not hide the other changes", async () => {
        const { address } = (await settings.getSetting("business")) as { address: object };
        const maps_url = `https://maps.example.com/${"a".repeat(400)}?q=secret-part`;
        await business({ hotline: "01711111111", address: { ...address, maps_url } });
        await run(6);
        const { text, html } = brevo.sent[0]!;
        expect(html).toMatch(/<td style="overflow-wrap:anywhere;[^"]*">[^<]*maps\. example/);
        expect(html).toMatch(/<td>[^<]*→ 01711111111/);
        expect(text).toContain("→ 01711111111");
        expect(text).toMatch(/Google Maps link: .* → maps\. example\. com \(https: /);
        expect(text).toContain("the end of the link is not shown here: see the settings");
        expect(text).not.toContain("secret-part");
      });

      it("what happened while email was off, or in test mode, is told when it is on again", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const connector = (deleted: string) =>
          pg.raw(`update integration_connector set deleted_at = ${deleted} where slug = 'email'`);
        await connector("now()");
        await business({ hotline: "01711111111" });
        expect(await run(6)).toBe(0);
        await pass(25 * 60);
        await connector("null");
        await configureEmail(getContainer(), "sandbox");
        await business({ whatsapp: "01733333333" });
        await save("order_alerts", { emails: ["kept@example.test"] });
        expect(await run(6)).toBe(0);
        await pass(25 * 60);
        await configureEmail(getContainer(), "live");
        expect(await run(6)).toBe(3);
        expect(to()).toEqual(["alerts@example.test", ...OWNERS]);
        const { text } = brevo.sent.find((m) => m.to === OWNERS[0])!;
        expect(text).toContain("→ 01711111111");
        expect(text).toContain("→ 01733333333");
        expect(await run(31)).toBe(0);
        expect(await run(25 * 60)).toBe(0);
      });

      const connector = async (slug: string, values: object) => {
        const res = await api.post(
          `/admin/integrations/${slug}`,
          { values },
          { headers, validateStatus: () => true },
        );
        expect([slug, res.status, res.data.message]).toEqual([slug, 200, undefined]);
      };

      it("a payment gateway: its name and the kind of change, never a key", async () => {
        const keys = { username: "shop-user", password: "pass-1234567890", app_key: "key-abcdef" };
        await connector("bkash", { ...keys, app_secret: "secret-9876543210", mode: "sandbox" });
        await connector("bkash", { enabled: "on" });
        await connector("steadfast", { mode: "off", api_key: "key-of-a-courier" });
        expect(await run(6)).toBe(2);
        const { text, html } = brevo.sent[0]!;
        expect(text).toContain(
          "Integration: bKash (tokenised checkout): account details changed, keys changed, put in test mode, switched on",
        );
        expect(text + html).not.toMatch(/shop-user|1234567890|abcdef|9876543210|Steadfast/);
        await pass(31);
        brevo.sent.length = 0;
        await connector("bkash", { enabled: "off" });
        const res = await api.delete("/admin/integrations/bkash/secrets/app_key", { headers });
        expect(res.status).toBe(200);
        expect(await run(6)).toBe(2);
        expect(brevo.sent[0]!.text).toContain("switched off, keys changed");
      });

      it("a change to the email service is told before it is saved, with what was not told yet", async () => {
        await business({ hotline: "01711111111" });
        await pass(2);
        await business({ whatsapp: "01733333333" }); // a moment before
        await connector("email", { from_name: "" }); // a required box: no email from now on
        expect(to()).toEqual(OWNERS);
        const { text } = brevo.sent[0]!;
        expect(text).toContain(
          "Integration: Transactional email (Brevo): switched off, account details changed (this email was sent just before the change)",
        );
        expect(text).toContain("→ 01711111111");
        expect(text).toContain("→ 01733333333");
        expect(text).toContain(
          "After the change to the email service, the shop's emails may no longer arrive. Look for later changes in the activity log.",
        );
        expect(text).toContain(
          "ইমেইল সার্ভিসের এই বদলের পরে শপের ইমেইল আর নাও আসতে পারে। পরে আর কিছু বদলেছে কি না, অ্যাক্টিভিটি লগে দেখুন।",
        );
        expect(text).toContain(`Changed by: ${OWNERS[0]}`);
        expect(await run(60)).toBe(0);
        await connector("email", { from_name: "Shop" });
        expect(await run(6)).toBe(2);
        expect(brevo.sent.at(-1)!.text).toContain("account details changed, switched on");
        expect(brevo.sent.at(-1)!.text).not.toContain("01711111111"); // told already
      });

      it("a new key is told over the old connection, whoever changed something else before it", async () => {
        const key = (n: number) => ({ api_key: `test-key-${n}-000000000000` });
        await connector("email", { from_name: "Other" }); // also told before, with the old name
        expect(brevo.sent.map((m) => m.from)).toEqual(["Test Shop", "Test Shop"]);
        await connector("email", { from_email: "a@example.test" }); // the same kind, the same person
        await connector("email", key(1));
        expect(brevo.sent).toHaveLength(4);
        await connector("email", { ...key(2), from_name: "Again" }); // the same kind, the same person
        expect(brevo.sent).toHaveLength(4);
        const other = await staffUser(getContainer(), "owner");
        const mine = headers;
        headers = other.headers;
        await connector("email", key(3));
        headers = mine;
        const texts = brevo.sent.slice(4).map((m) => m.text);
        expect(texts).toHaveLength(3); // three Owners now
        expect(texts[0]).toContain(other.user.email);
        expect(texts[0]).toContain("keys changed");
        expect(texts[0]).not.toMatch(/test-key/);
      });

      it("another setting between two changes of one kind is told before the second, one time", async () => {
        const emails = async (values: object) => {
          const before = brevo.sent.length;
          await connector("email", values);
          return brevo.sent.slice(before).map((m) => m.text);
        };
        expect(await emails({ from_name: "One" })).toHaveLength(2);
        await business({ hotline: "01711111111" });
        const more = await emails({ from_email: "a@example.test" });
        expect(more).toHaveLength(2);
        expect(more[0]).toContain("→ 01711111111");
        expect(more[0]).toContain("account details changed (this email was sent just before");
        // Told already, and after that however often both are changed.
        expect(await emails({ from_name: "Two" })).toEqual([]);
        for (const n of [2, 3, 4]) {
          await business({ hotline: `0171111111${n}` });
          expect(await emails({ from_email: `a${n}@example.test` })).toEqual([]);
        }
        // Another kind of change still has its own, with all of it.
        const keys = await emails({ api_key: "test-key-9-000000000000" });
        expect(keys).toHaveLength(2);
        expect(keys[0]).toContain("→ 01711111114");
        expect(await run(31)).toBe(2); // and the job after the saves
      });

      it("a setting that the first email had makes no second one", async () => {
        await business({ hotline: "01711111111" });
        await connector("email", { from_name: "One" });
        expect(brevo.sent[0]!.text).toContain("→ 01711111111");
        await connector("email", { from_name: "Two" });
        expect(brevo.sent).toHaveLength(2);
      });

      it("a save never waits for the email service", async () => {
        brevo.down = true;
        await connector("email", { mode: "sandbox" });
        const { data } = await api.get("/admin/integrations/email", { headers });
        const mode = data.integration.fields.find((f: { key: string }) => f.key === "mode");
        expect(mode.value).toBe("sandbox");
      });

      it("somebody whose Owner access ends gets a short email, unless they are an Owner again", async () => {
        const container = getContainer();
        const other = (await container.resolve(Modules.USER).listUsers({ email: OWNERS[1]! }))[0]!;
        const post = async (path: string, body: object = {}) =>
          expect(
            (await api.post(`/admin/users/${other.id}/${path}`, body, { headers })).status,
          ).toBe(200);
        await post("disable");
        await post("enable");
        expect(await run(6)).toBe(0);
        await post("role", { role: "manager" });
        expect(await run(6)).toBe(1);
        expect(to()).toEqual([OWNERS[1]]);
        expect(brevo.sent[0]!.text).toContain("no longer has the Owner role");
        expect(brevo.sent[0]!.text).not.toContain(OWNERS[0]);
        await post("disable"); // no Owner any more
        await post("enable");
        await post("role", { role: "owner" });
        expect(await run(25 * 60)).toBe(0);
        await post("disable");
        expect(await run(1)).toBe(1);
        expect(brevo.sent[1]!.text).toContain("You can no longer sign in");
        expect(await run(25 * 60)).toBe(0);
      });

      it("an Owner whose account is deleted hears it too", async () => {
        const container = getContainer();
        const other = (await container.resolve(Modules.USER).listUsers({ email: OWNERS[1]! }))[0]!;
        await configureEmail(container, "sandbox");
        expect((await api.delete(`/admin/users/${other.id}`, { headers })).status).toBe(200);
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        for (let i = 0; i < 50; i++) {
          const { rows } = await pg.raw(
            "select 1 from audit_entry where action = 'user.owner_deleted'",
          );
          if (rows.length) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await run(25 * 60)).toBe(0); // in test mode nobody is told
        await configureEmail(container, "live");
        expect(await run(1)).toBe(2); // the other Owner hears about the test mode
        expect(to()).toEqual(OWNERS);
        expect(brevo.sent.find((m) => m.to === OWNERS[1])!.text).toContain(
          "You can no longer sign in",
        );
        brevo.sent.length = 0;
        await run(25 * 60);
        expect(to()).toEqual([OWNERS[0]]); // about the email service; the other one is not told twice
      });

      it("the email after a change to the email service says that it may be known already", async () => {
        const again = "You may already have an email about the change to the email service.";
        await connector("email", { api_key: "test-key-4-000000000000" });
        expect(brevo.sent[0]!.text).not.toContain(again);
        await business({ hotline: "01711111111" });
        brevo.sent.length = 0;
        expect(await run(31)).toBe(2);
        expect(brevo.sent[0]!.text).toContain(again);
        expect(brevo.sent[0]!.text).toContain("→ 01711111111");
        brevo.sent.length = 0;
        await connector("bkash", { mode: "sandbox" });
        expect(await run(31)).toBe(2);
        expect(brevo.sent[0]!.text).not.toContain(again);
      });

      it("another sender name or reply-to that the email service would refuse is not saved", async () => {
        const post = async (values: object) => {
          const res = await api.post(
            "/admin/integrations/email",
            { values },
            { headers, validateStatus: () => true },
          );
          return [res.status, res.status === 200 ? "" : res.data.message];
        };
        expect(await post({ from_name: "x".repeat(71) })).toEqual([
          400,
          "from_name: ✖ The sender name can have at most 70 characters.",
        ]);
        // Two wrong boxes, one of them with two errors: one sentence, which has its বাংলা.
        const [, both] = await post({
          from_name: `${"x".repeat(71)}\u200B`,
          reply_to: `${"a".repeat(65)}@example.test`,
        });
        expect(both).toBe("from_name: ✖ The sender name can have at most 70 characters.");
        expect(brevo.sent).toEqual([]);
        // Saved before the limit: it comes back as it is, and the other boxes are saved.
        const old = "x".repeat(100);
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `update integration_connector set settings = jsonb_set(settings, '{from_name}', to_jsonb(?::text))
            where slug = 'email'`,
          [old],
        );
        expect(await post({ from_name: old, reply_to: "help@example.test" })).toEqual([200, ""]);
        expect(brevo.sent[0]!.from).toBe(old);
      });

      it("a deleted Owner whose address is an Owner's again hears it, once, also when the event comes twice", async () => {
        const container = getContainer();
        const users = container.resolve(Modules.USER);
        const other = (await users.listUsers({ email: OWNERS[1]! }))[0]!;
        await users.softDeleteUsers([other.id]);
        const event = { name: "user.deleted", data: { id: other.id }, metadata: {} } as never;
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        // The first time it stops after the entry, before the role is gone.
        const stop = jest
          .spyOn(rbac, "setUserDisabled")
          .mockRejectedValueOnce(new Error("stopped"));
        const told = () => staffUserDeleted({ event, container, pluginOptions: {} } as never);
        await expect(told()).rejects.toThrow("stopped");
        await told();
        await told();
        stop.mockRestore();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = { action: "user.owner_deleted", entity_id: other.id };
        expect(await audit.listAuditEntries(entries)).toHaveLength(1);
        expect(await rbac.listUserRoles({ user_id: other.id })).toEqual([]);

        const again = await users.createUsers({ email: OWNERS[1]! });
        await rbac.setUserRole(again.id, "owner");
        expect(await run(6)).toBe(1);
        expect(to()).toEqual([OWNERS[1]]);
        expect(brevo.sent[0]!.text).toContain("You can no longer sign in");
        expect(await run(25 * 60)).toBe(0);
      });

      it("an email that was sent in test mode does not count as told", async () => {
        await business({ hotline: "01711111111" });
        brevo.down = true;
        expect(await run(6)).toBe(2);
        brevo.down = false;
        await configureEmail(getContainer(), "sandbox");
        await retryFailedEmails(getContainer(), later(11));
        expect(to()).toEqual(OWNERS); // the email service takes them, and delivers nothing
        brevo.sent.length = 0;
        await configureEmail(getContainer(), "live");
        expect(await run(31)).toBe(2);
        expect(brevo.sent[0]!.text).toContain("→ 01711111111");
      });

      it("with the email service down the save is done; the email goes out later, if still true", async () => {
        brevo.down = true;
        await save("order_alerts", { emails: ["kept@example.test"] });
        await run(6);
        expect(brevo.sent).toEqual([]);
        await save("order_alerts", { emails: ["kept@example.test", "alerts@example.test"] });
        brevo.down = false;
        await retryFailedEmails(getContainer(), later(11));
        expect(to()).toEqual(OWNERS); // the removed address is back on the list
      });
    });
  },
});
