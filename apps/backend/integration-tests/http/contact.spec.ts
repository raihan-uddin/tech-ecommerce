import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("contact form: POST /store/contact (#248)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      let realSettings: unknown;
      let alertEmails: string[];

      const send = (body: object) => api.post("/store/contact", body, { headers: store, ...ok });
      const valid = {
        name: "Rahim Uddin",
        phone: "01712-345678",
        message: "Do you stock 4MP dome cameras?",
        locale: "bn",
      };

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        alertEmails = ["staff@example.test", "owner@example.test"];
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        realSettings ??= container.resolve("shop_settings");
        // Stand-in for the shop_settings module (contract: getSetting(key) → value | null).
        container.register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "order_alerts" ? { emails: alertEmails } : null,
          }),
        );
      });

      afterEach(() => {
        jest.restoreAllMocks();
        getContainer().register("shop_settings", asValue(realSettings));
      });

      it("emails the order-alert recipients and answers 201 {ok: true}", async () => {
        await configureEmail(getContainer());
        const res = await send(valid);
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        // One Brevo call with every recipient; the mock records the first as `to`.
        expect(brevo.sent).toHaveLength(1);
        expect(brevo.sent[0]!.subject).toBe("Website message from Rahim Uddin");
        expect(brevo.sent[0]!.text).toContain("Mobile: 01712345678");
        expect(brevo.sent[0]!.text).toContain("Do you stock 4MP dome cameras?");
      });

      it("escapes HTML in the message and keeps the subject on one line", async () => {
        await configureEmail(getContainer());
        await send({
          ...valid,
          name: "Evil\r\nBcc: x@y.z",
          message: "<script>alert(1)</script> hello",
        });
        expect(brevo.sent[0]!.subject).not.toMatch(/[\r\n]/);
        expect(brevo.sent[0]!.html).not.toContain("<script>");
        expect(brevo.sent[0]!.html).toContain("&#60;script&#62;");
      });

      it("answers 503 and sends nothing when no email connector is configured, or no recipient is set", async () => {
        const noConnector = await send(valid);
        expect(noConnector.status).toBe(503);
        expect(brevo.sent).toHaveLength(0);

        await configureEmail(getContainer());
        alertEmails = [];
        expect((await send({ ...valid, phone: "01812345678" })).status).toBe(503);
        expect(brevo.sent).toHaveLength(0);
      });

      it("a filled honeypot gets the normal answer and sends nothing", async () => {
        await configureEmail(getContainer());
        const res = await send({ ...valid, website: "http://spam.example" });
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        expect(brevo.sent).toHaveLength(0);
      });

      it("validates and caps the input", async () => {
        const bad = (patch: object) =>
          send({ ...valid, ...patch }).then((r: { status: number }) => r.status);
        expect(await bad({ name: "" })).toBe(400);
        expect(await bad({ name: "x".repeat(121) })).toBe(400);
        expect(await bad({ message: "hi" })).toBe(400);
        expect(await bad({ message: "x".repeat(2001) })).toBe(400);
        expect(await bad({ phone: "12345" })).toBe(400);
        expect(await bad({ email: "nope", phone: undefined })).toBe(400);
        expect(await bad({ phone: undefined })).toBe(400); // no way to reply
        expect(await bad({ extra: "field" })).toBe(400); // strict
        expect(brevo.sent).toHaveLength(0);
      });

      it("503 when Brevo refuses, so the page can say to call; no message text in the answer", async () => {
        await configureEmail(getContainer());
        brevo.down = true;
        const res = await send(valid);
        expect(res.status).toBe(503);
        expect(JSON.stringify(res.data)).not.toContain("4MP");
      });

      it("rate limit: 3 messages per reply address per hour, then 429", async () => {
        await configureEmail(getContainer());
        const statuses: number[] = [];
        for (let i = 0; i < 4; i++) statuses.push((await send(valid)).status);
        expect(statuses).toEqual([201, 201, 201, 429]);
        expect(brevo.sent).toHaveLength(3);
      });

      it("rate limit: 10 valid messages per IP per hour, then 429", async () => {
        await configureEmail(getContainer());
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
          statuses.push((await send({ ...valid, phone: `0171234${String(5000 + i)}` })).status);
        }
        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
        expect(statuses[10]).toBe(429);
      });

      it("a per-IP cap applies before validation, so junk bodies are counted too", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 41; i++) statuses.push((await send({ junk: i })).status);
        expect(statuses.slice(0, 40).every((s) => s === 400)).toBe(true);
        expect(statuses[40]).toBe(429);
      });
    });
  },
});
