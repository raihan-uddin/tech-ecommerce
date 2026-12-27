import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { eraseOldContactTickets } from "../../src/jobs/erase-old-contact-tickets";
import { MAX_CONTACT_ATTACHMENT_BYTES } from "../../src/lib/contact-attachment";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";
import { fileNeed } from "../../src/lib/rbac/route-table";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const TICKET = /^C-\d{4}-\d{5}$/;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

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

      it("stores a ticket, emails the order-alert recipients and answers 201 with the ticket number", async () => {
        await configureEmail(getContainer());
        const res = await send(valid);
        expect(res.status).toBe(201);
        expect(res.data.ok).toBe(true);
        expect(res.data.ticket_number).toMatch(TICKET);
        expect(Object.keys(res.data).sort()).toEqual(["ok", "ticket_number"]);
        // One email per recipient, each with its own retries (issue 1831).
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([...alertEmails].sort());
        expect(brevo.sent[0]!.subject).toBe(`Website message ${res.data.ticket_number}`);
        expect(brevo.sent[0]!.text).toContain("Name: Rahim Uddin");
        expect(brevo.sent[0]!.text).toContain(`Ticket: ${res.data.ticket_number}`);
        expect(brevo.sent[0]!.text).toContain("Mobile: 01712345678");
        expect(brevo.sent[0]!.text).toContain("Do you stock 4MP dome cameras?");
        const [rows] = await getContainer()
          .resolve<DemandModuleService>(DEMAND_MODULE)
          .listAndCountContactTickets({ ticket_number: res.data.ticket_number }, { take: 1 });
        expect(rows[0]).toMatchObject({
          name: "Rahim Uddin",
          phone: "01712345678",
          message: "Do you stock 4MP dome cameras?",
          status: "open",
          locale: "bn",
        });
      });

      it("escapes HTML in the message and keeps the name out of the subject", async () => {
        await configureEmail(getContainer());
        await send({
          ...valid,
          name: "Evil\r\nBcc: x@y.z",
          message: "<script>alert(1)</script> hello",
        });
        expect(brevo.sent[0]!.subject).not.toMatch(/[\r\n]|Evil/);
        expect(brevo.sent[0]!.html).not.toContain("<script>");
        expect(brevo.sent[0]!.html).toContain("&#60;script&#62;");
      });

      it("still stores the ticket when no email connector or recipient is set", async () => {
        const noConnector = await send(valid);
        expect(noConnector.status).toBe(201);
        expect(noConnector.data.ticket_number).toMatch(TICKET);
        expect(brevo.sent).toHaveLength(0);

        await configureEmail(getContainer());
        alertEmails = [];
        const noRecipient = await send({ ...valid, phone: "01812345678" });
        expect(noRecipient.status).toBe(201);
        expect(noRecipient.data.ticket_number).toMatch(TICKET);
        expect(brevo.sent).toHaveLength(0);
      });

      it("a filled honeypot gets the normal answer and stores nothing", async () => {
        await configureEmail(getContainer());
        const demand = getContainer().resolve<DemandModuleService>(DEMAND_MODULE);
        const [, before] = await demand.listAndCountContactTickets({}, { take: 1 });
        const res = await send({ ...valid, website: "http://spam.example" });
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        expect(brevo.sent).toHaveLength(0);
        const [, after] = await demand.listAndCountContactTickets({}, { take: 1 });
        expect(after).toBe(before);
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

      it("keeps the ticket when Brevo refuses; the answer has no message text", async () => {
        await configureEmail(getContainer());
        brevo.down = true;
        const res = await send(valid);
        expect(res.status).toBe(201);
        expect(res.data.ticket_number).toMatch(TICKET);
        expect(JSON.stringify(res.data)).not.toContain("4MP");
      });

      it("rate limit: 3 messages per reply address per hour, then 429", async () => {
        await configureEmail(getContainer());
        const statuses: number[] = [];
        for (let i = 0; i < 4; i++) statuses.push((await send(valid)).status);
        expect(statuses).toEqual([201, 201, 201, 429]);
        expect(brevo.sent).toHaveLength(3 * alertEmails.length);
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

      it("rejects the wrong type and a file over 5 MB, and stores a PNG privately", async () => {
        await configureEmail(getContainer());
        await seedRoles(getContainer());
        const svg = await send({
          ...valid,
          phone: "01611111111",
          attachment: {
            filename: "note.svg",
            content_base64: Buffer.from("<svg><script>x</script></svg>").toString("base64"),
          },
        });
        expect(svg.status).toBe(400);
        expect(svg.data.code).toBe("file_type");
        expect(svg.data.message).toMatch(/SVG and HTML/);

        const big = Buffer.alloc(MAX_CONTACT_ATTACHMENT_BYTES + 1);
        png.copy(big);
        const over = await send({
          ...valid,
          phone: "01611111112",
          attachment: { filename: "big.png", content_base64: big.toString("base64") },
        });
        expect(over.status).toBe(400);
        expect(over.data.code).toBe("file_too_large");
        expect(over.data.message).toMatch(/5 MB/);

        const res = await send({
          ...valid,
          phone: "01611111113",
          topic: "order",
          attachment: { filename: "shot.png", content_base64: png.toString("base64") },
        });
        expect(res.status).toBe(201);
        expect(JSON.stringify(res.data)).not.toContain("contact-ticket-");

        const demand = getContainer().resolve<DemandModuleService>(DEMAND_MODULE);
        const [rows] = await demand.listAndCountContactTickets(
          { ticket_number: res.data.ticket_number },
          { take: 1 },
        );
        const row = rows[0]!;
        expect(row.attachment_key).toContain("contact-ticket-");
        expect(String(row.attachment_key)).not.toMatch(/^https?:/i);
        // The key the real writer stored gets the ticket keys, not the export key (issue 1523).
        expect(fileNeed(row.attachment_key!)).toEqual({ all: ["demand.view", "customers.view"] });
        expect(row.topic).toBe("order");

        const accounts = await staffUser(getContainer(), "accounts");
        const writer = await staffUser(getContainer(), "writer");
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const sales = await staffUser(getContainer(), "sales_showroom");
        const seo = await staffUser(getContainer(), "content_seo");
        for (const who of [accounts, writer]) {
          expect(
            (await api.get("/admin/demand/tickets", { headers: who.headers, ...ok })).status,
          ).toBe(403);
        }
        const hidden = await api.get("/admin/demand/tickets", {
          headers: warehouse.headers,
          ...ok,
        });
        expect(hidden.status).toBe(200);
        const hiddenJson = JSON.stringify(hidden.data);
        expect(hiddenJson).toContain(res.data.ticket_number);
        expect(hiddenJson).not.toContain("Rahim");
        expect(hiddenJson).not.toContain("01611111113");
        expect(hiddenJson).not.toContain("4MP");
        expect(hiddenJson).not.toContain("contact-ticket-");
        expect(hiddenJson).toContain('"has_attachment":true');

        expect(
          (
            await api.get(`/admin/demand/tickets/${row.id}/file`, {
              headers: warehouse.headers,
              ...ok,
            })
          ).status,
        ).toBe(403);
        expect(
          (await api.get(`/admin/demand/tickets/${row.id}/file`, { headers: seo.headers, ...ok }))
            .status,
        ).toBe(403);
        const file = await api.get(`/admin/demand/tickets/${row.id}/file`, {
          headers: sales.headers,
          maxRedirects: 0,
          responseType: "arraybuffer",
          validateStatus: () => true,
        });
        // Streamed through the backend as a download: no storage URL, never cached.
        expect(file.status).toBe(200);
        expect(file.headers.location).toBeUndefined();
        expect(Buffer.from(file.data).equals(png)).toBe(true);
        expect(file.headers["content-type"]).toMatch(/^image\/png/);
        expect(file.headers["content-disposition"]).toBe('attachment; filename="shot.png"');
        expect(file.headers["cache-control"]).toBe("no-store");
        expect(file.headers["referrer-policy"]).toBe("no-referrer");
        expect(file.headers["x-content-type-options"]).toBe("nosniff");
        const [download] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "demand.ticket.file_download", entity_id: row.id });
        expect(download).toMatchObject({
          actor_role: "sales_showroom",
          entity_type: "contact_ticket",
          entity_id: row.id,
        });
        expect(JSON.stringify(download)).not.toMatch(/Rahim|01611111113|4MP|contact-ticket-|shot/);

        expect(
          (
            await api.post(
              `/admin/demand/tickets/${row.id}`,
              { status: "in_progress", note: "Left a note for the desk" },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(403);
        const saved = await api.post(
          `/admin/demand/tickets/${row.id}`,
          { status: "in_progress", note: "Left a note for the desk" },
          { headers: sales.headers, ...ok },
        );
        expect(saved.status).toBe(200);
        expect(saved.data.ticket).toMatchObject({
          status: "in_progress",
          staff_note: "Left a note for the desk",
          name: "Rahim Uddin",
        });
        expect(JSON.stringify(saved.data)).not.toContain("contact-ticket-");

        const [entry] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "demand.ticket.update", entity_id: row.id });
        expect(entry).toMatchObject({
          actor_role: "sales_showroom",
          entity_type: "contact_ticket",
          before: { status: "open", staff_note: null },
          after: { status: "in_progress", staff_note: "Left a note for the desk" },
        });
        expect(JSON.stringify(entry)).not.toMatch(/Rahim|01611111113|4MP|contact-ticket-/);

        expect(
          (
            await api.post(
              "/admin/demand/tickets/ctkt_missing",
              { status: "closed" },
              { headers: sales.headers, ...ok },
            )
          ).status,
        ).toBe(404);

        // The private file can be removed with the ticket's key. A public media URL is not used.
        const stored = await getContainer().resolve(Modules.FILE).retrieveFile(row.attachment_key!);
        expect(stored.url).toBeTruthy();
        expect(stored.url).not.toMatch(/media\./);
      });

      it("allows 5 messages with a file per IP per hour, on top of the 40 cap", async () => {
        const svg = {
          filename: "a.svg",
          content_base64: Buffer.from("<svg></svg>").toString("base64"),
        };
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) {
          const phone = `0161111120${i}`; // per-address limits stay out of the way
          statuses.push((await send({ ...valid, phone, attachment: svg })).status);
        }
        expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
        // A message without a file still goes through.
        expect((await send({ ...valid, phone: "01611111119" })).status).toBe(201);
      });

      it("erases tickets closed more than 24 months ago, with their file (retention)", async () => {
        const container = getContainer();
        const sent = await send({
          ...valid,
          phone: "01611111114",
          attachment: { filename: "old.png", content_base64: png.toString("base64") },
        });
        expect(sent.status).toBe(201);
        const kept = await send({ ...valid, phone: "01611111115" });
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const byNumber = async (n: string) =>
          (await demand.listContactTickets({ ticket_number: n }, { take: 1 }))[0]!;
        const old = await byNumber(sent.data.ticket_number);
        const recent = await byNumber(kept.data.ticket_number);
        const key = old.attachment_key!;
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const longAgo = new Date(Date.now() - 25 * 31 * 86_400_000).toISOString();
        await pg.raw(`update contact_ticket set status = 'closed', updated_at = ? where id = ?`, [
          longAgo,
          old.id,
        ]);
        // Old but still open: kept.
        await pg.raw(`update contact_ticket set updated_at = ? where id = ?`, [longAgo, recent.id]);

        expect(await eraseOldContactTickets(container)).toBe(1);
        const erased = await byNumber(sent.data.ticket_number);
        expect(erased).toMatchObject({
          ticket_number: sent.data.ticket_number,
          status: "closed",
          name: "Erased",
          phone: null,
          email: null,
          message: "",
          staff_note: null,
          attachment_key: null,
          attachment_name: null,
          attachment_mime: null,
        });
        await expect(container.resolve(Modules.FILE).getAsBuffer(key)).rejects.toBeTruthy();
        expect((await byNumber(kept.data.ticket_number)).name).toBe("Rahim Uddin");
        // Safe to repeat.
        expect(await eraseOldContactTickets(container)).toBe(0);
      });
    });
  },
});
