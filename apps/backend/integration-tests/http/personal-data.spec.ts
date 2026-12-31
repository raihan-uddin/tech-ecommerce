import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { removeCustomerAccountWorkflow } from "@medusajs/medusa/core-flows";
import { turnKey } from "../../src/lib/cart-owner";
import { emailHash } from "../../src/lib/email-opt-out";
import {
  CHECKOUT_RUNNING,
  EMAIL_BEING_SENT,
  ERASE_TOO_SLOW,
  ERASED_EMAIL,
  PAID_WITHOUT_ORDER,
  PAYMENT_IN_PROGRESS,
} from "../../src/lib/personal-data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { listPrivateFiles, retryPrivateFiles } from "../../src/lib/private-files";
import { forgetSystemStatus } from "../../src/lib/system-status";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { EMAIL_CHANGE_MODULE } from "../../src/modules/email-change";
import type EmailChangeModuleService from "../../src/modules/email-change/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { REVIEWS_MODULE } from "../../src/modules/reviews";
import type ReviewsModuleService from "../../src/modules/reviews/service";
import { WISHLIST_MODULE } from "../../src/modules/wishlist";
import type WishlistModuleService from "../../src/modules/wishlist/service";
import listSharedPersonalData from "../../src/scripts/shared-personal-data";
import { placeOrder } from "../helpers/checkout";
import { confirmEmail } from "../helpers/email-confirmation";
import { eraseCustomer } from "../helpers/erase";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const ok = { validateStatus: () => true };
const PHONE = "01712345001";
const EMAIL = "rahim@example.test";
const PASSWORD = ["personal", "data", "371"].join("-");

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Security review M2: the privacy page promises deletion on request. Staff side, Owner only.
    describe("customer personal data: export and erase (Owner)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      /** A signed-in customer with an address, an order, a review, a question and alerts. */
      async function customerWithData() {
        const container = getContainer();
        const first = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = first.seeded.publishableKey;
        const { data: reg } = await api.post("/auth/customer/phonepass/register", {
          phone: PHONE,
          password: PASSWORD,
        });
        const regHeaders = { authorization: `Bearer ${reg.token}`, "x-publishable-api-key": pk };
        const { data: created } = await api.post(
          "/store/customers",
          { email: EMAIL, first_name: "Rahim", last_name: "Uddin" },
          { headers: regHeaders },
        );
        const customerId = created.customer.id as string;
        await confirmEmail(container, { id: customerId }); // issue 1588: exported and erased too
        const login = async () =>
          api.post("/auth/customer/phonepass", { identifier: PHONE, password: PASSWORD }, ok);
        const auth = `Bearer ${(await login()).data.token as string}`;
        const headers = { authorization: auth, "x-publishable-api-key": pk };
        await api.post(
          "/store/customers/me/addresses",
          {
            first_name: "Rahim",
            last_name: "Uddin",
            address_1: "House 9, Road 4",
            city: "Dhaka",
            country_code: "bd",
            phone: PHONE,
          },
          { headers },
        );
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: auth,
        });
        const { data: line } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.product_id", "items.variant_id", "total"],
          filters: { id: placed.order.id },
        });
        const order = line[0] as unknown as {
          total: number;
          items: { product_id: string; variant_id: string }[];
        };
        const { product_id, variant_id } = order.items[0]!;

        const reviews = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
        await reviews.createProductReviews({
          product_id,
          customer_id: customerId,
          author_name: "Rahim U.",
          rating: 5,
          text: "Clear picture at night.",
        });
        await reviews.createProductQuestions({
          product_id,
          customer_id: customerId,
          author_name: "Rahim U.",
          question: "Does it record audio?",
        });
        // Issue 326: a question staff deleted, and a block on the account.
        const removed = await reviews.createProductQuestions({
          product_id,
          customer_id: customerId,
          author_name: "Rahim U.",
          question: "Deleted by staff?",
        });
        await reviews.softDeleteProductQuestions([removed.id]);
        await reviews.createReviewBlocks({ customer_id: customerId });
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        // One alert from the account, one from the same person as a guest (no account).
        await demand.createStockAlerts([
          { variant_id, product_id, customer_id: customerId, email: EMAIL },
          { variant_id: `${variant_id}x`, product_id, email: EMAIL, phone: PHONE },
        ]);
        await demand.createPriceAlerts({
          variant_id,
          product_id,
          email: EMAIL,
          target_amount: 100,
        });
        await demand.createProductRequests({
          product_text: "Dahua NVR 32ch",
          name: "Rahim Uddin",
          phone: PHONE,
          note: "Call after 5pm",
        });
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const [ticketFile] = await container.resolve(Modules.FILE).createFiles([
          {
            filename: `contact-ticket-${randomUUID()}.png`,
            mimeType: "image/png",
            content: png.toString("base64"),
            access: "private",
          },
        ]);
        await demand.createContactTickets({
          ticket_number: await demand.nextTicketNumber(),
          name: "Rahim Uddin",
          phone: PHONE,
          email: EMAIL,
          topic: "order",
          message: "Where is my order?",
          attachment_key: ticketFile!.id,
          attachment_name: "invoice.png",
          attachment_mime: "image/png",
        });
        // A builder lead (issue 610): a guest form, matched by the phone; another person's stays.
        await demand.createBuilderLeads([
          {
            lead_number: await demand.nextLeadNumber(),
            kind: "site_survey",
            name: "Rahim Uddin",
            phone: PHONE,
            area: "Mirpur 10",
            preferred_date: "2027-01-05",
            note: "Gate code 42",
            package: {
              status: "ok",
              lines: [],
              totals: { items: 0, installation: null, total: 0 },
            },
          },
          {
            lead_number: await demand.nextLeadNumber(),
            kind: "engineer",
            name: "Someone Else",
            phone: "01899999999",
            area: "Uttara",
          },
        ]);
        await container.resolve<WishlistModuleService>(WISHLIST_MODULE).createWishlistItems({
          customer_id: customerId,
          variant_id,
          product_id,
          added_amount: 1,
        });
        // A saved builder package and its quotation, with the PDF in the private bucket (#607).
        const [quoteFile] = await container.resolve(Modules.FILE).createFiles([
          {
            filename: `builder-quotation-${randomUUID()}.pdf`,
            mimeType: "application/pdf",
            content: Buffer.from("%PDF-1.4").toString("base64"),
            access: "private",
          },
        ]);
        const account = container.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        const saved = await account.createSavedPackages({
          customer_id: customerId,
          name: "Rahim's shop kit",
          request: { answers: { place: "shop", cameras: { indoor: 2, outdoor: 0 } } },
          total_at_save: 9000,
          lines_at_save: [] as unknown as Record<string, unknown>,
          status_at_save: "ok",
        });
        await account.createQuotations({
          number: "Q-2026-00001",
          customer_id: customerId,
          title: "Rahim's shop kit",
          saved_package_id: saved.id,
          lines: [] as unknown as Record<string, unknown>,
          subtotal: 9000,
          total: 9000,
          quoted_at: new Date(),
          expires_at: new Date(Date.now() + 86_400_000),
          pdf_file_id: quoteFile!.id,
        });
        // No more alert emails to this address (issue 1738).
        await container
          .resolve<EmailChangeModuleService>(EMAIL_CHANGE_MODULE)
          .createEmailOptOuts({ email_hash: emailHash(EMAIL), topic: "alerts" });
        // A pending email change (issue 789).
        await container
          .resolve<EmailChangeModuleService>(EMAIL_CHANGE_MODULE)
          .createEmailChangeTokens({
            customer_id: customerId,
            token_hash: "a".repeat(64),
            old_email: "rahim@example.test",
            new_email: "rahim.new@example.test",
            expires_at: new Date(Date.now() + 1_800_000),
          });
        // Someone else's data stays as it is.
        await demand.createStockAlerts({ variant_id, product_id, email: "other@example.test" });
        return {
          customerId,
          orderId: placed.order.id,
          total: order.total,
          pk,
          login,
          first,
          ticketFileId: ticketFile!.id,
          quoteFileId: quoteFile!.id,
        };
      }

      const audit = async (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });

      it("only the Owner may export or erase; the body must say ERASE", async () => {
        const container = getContainer();
        const { customerId } = await customerWithData();
        const manager = await staffUser(container, "manager");
        const support = await staffUser(container, "support_readonly");
        for (const who of [manager, support]) {
          const exp = await api.get(`/admin/customers/${customerId}/personal-data`, {
            headers: who.headers,
            ...ok,
          });
          expect(exp.status).toBe(403);
          const erase = await api.post(
            `/admin/customers/${customerId}/erase`,
            { confirm: "ERASE" },
            { headers: who.headers, ...ok },
          );
          expect(erase.status).toBe(403);
        }
        expect((await api.get(`/admin/customers/${customerId}/personal-data`, ok)).status).toBe(
          401,
        );

        const owner = await staffUser(container, "owner");
        for (const body of [{}, { confirm: "erase" }, { confirm: "ERASE", also: 1 }]) {
          const res = await api.post(`/admin/customers/${customerId}/erase`, body, {
            headers: owner.headers,
            ...ok,
          });
          expect([body, res.status]).toEqual([body, 400]);
        }
        const missing = await api.get("/admin/customers/cus_missing/personal-data", {
          headers: owner.headers,
          ...ok,
        });
        expect(missing.status).toBe(404);
        const [customer] = await container
          .resolve(Modules.CUSTOMER)
          .listCustomers({ id: customerId });
        expect(customer).toMatchObject({ email: EMAIL, phone: PHONE });
        expect(await audit("customer.erase")).toHaveLength(0);
        expect(await audit("customer.data_export")).toHaveLength(0);
      });

      it("export: one JSON file with everything held, and an audit entry without personal data", async () => {
        const container = getContainer();
        const { customerId, orderId } = await customerWithData();
        const owner = await staffUser(container, "owner");
        const res = await api.get(`/admin/customers/${customerId}/personal-data`, {
          headers: owner.headers,
        });
        expect(res.status).toBe(200);
        expect(res.headers["content-disposition"]).toContain(`customer-${customerId}.json`);
        const data = res.data;
        expect(data.customer).toMatchObject({
          id: customerId,
          email: EMAIL,
          phone: PHONE,
          first_name: "Rahim",
        });
        expect(data.logins).toEqual([
          expect.objectContaining({ provider: "phonepass", login: PHONE }),
        ]);
        expect(data.addresses).toEqual([
          expect.objectContaining({ address_1: "House 9, Road 4", phone: PHONE }),
        ]);
        expect(data.orders).toEqual([
          expect.objectContaining({
            id: orderId,
            shipping_address: expect.objectContaining({ phone: "01700000000" }),
          }),
        ]);
        expect(data.reviews).toEqual([expect.objectContaining({ author_name: "Rahim U." })]);
        expect(data.questions).toEqual([
          expect.objectContaining({ question: "Does it record audio?", deleted_at: null }),
          expect.objectContaining({
            question: "Deleted by staff?",
            deleted_at: expect.any(String),
          }),
        ]);
        expect(data.review_blocks).toEqual([{ created_at: expect.any(String) }]);
        expect(data.stock_alerts).toHaveLength(2);
        expect(data.price_alerts).toHaveLength(1);
        expect(data.product_requests).toEqual([
          expect.objectContaining({ name: "Rahim Uddin", note: "Call after 5pm" }),
        ]);
        expect(data.contact_tickets).toEqual([
          expect.objectContaining({
            message: "Where is my order?",
            attachment_name: "invoice.png",
            topic: "order",
          }),
        ]);
        expect(data.contact_tickets[0].ticket_number).toMatch(/^C-\d{4}-\d{5}$/);
        expect(JSON.stringify(data.contact_tickets)).not.toContain("contact-ticket-");
        expect(data.builder_leads).toEqual([
          expect.objectContaining({
            kind: "site_survey",
            name: "Rahim Uddin",
            phone: PHONE,
            area: "Mirpur 10",
            note: "Gate code 42",
          }),
        ]);
        expect(data.builder_leads[0].lead_number).toMatch(/^R-\d{4}-\d{5}$/);
        expect(JSON.stringify(data)).not.toContain("Someone Else");
        expect(data.wishlist).toEqual([expect.objectContaining({ added_amount: 1 })]);
        expect(data.saved_packages).toEqual([
          expect.objectContaining({ name: "Rahim's shop kit", total_at_save: 9000 }),
        ]);
        expect(data.quotations).toEqual([
          expect.objectContaining({ number: "Q-2026-00001", total: 9000 }),
        ]);
        expect(JSON.stringify(data.quotations)).not.toContain("builder-quotation-");
        expect(data.email_changes).toEqual([
          expect.objectContaining({ new_email: "rahim.new@example.test" }),
        ]);
        expect(JSON.stringify(data.email_changes)).not.toContain("a".repeat(64));
        expect(data.email_confirmation).toEqual([
          {
            email: EMAIL,
            confirmed_at: expect.any(String),
            source: "link",
            holder_email: null,
            token_email: null,
            token_expires_at: null,
          },
        ]);
        expect(data.email_opt_outs).toEqual([{ topic: "alerts", created_at: expect.any(String) }]);
        expect(JSON.stringify(data)).not.toContain("other@example.test");

        const [entry] = await audit("customer.data_export");
        expect(entry).toMatchObject({ entity_type: "customer", entity_id: customerId });
        expect(JSON.stringify(entry)).not.toMatch(/rahim|01712345001|House 9/i);
      });

      it("erase: refused while an order is open; then personal details are gone and orders and amounts stay", async () => {
        const container = getContainer();
        const { customerId, orderId, total, login, ticketFileId, quoteFileId } =
          await customerWithData();
        const owner = await staffUser(container, "owner");
        const erase = () => eraseCustomer(api, customerId, owner.headers);

        // The order is not delivered yet: erasing its address would stop the delivery.
        const refused = await erase();
        expect(refused.status).toBe(400);
        expect(refused.data.message).toMatch(/not delivered or cancelled/);
        expect(await audit("customer.erase")).toHaveLength(0);
        expect((await login()).status).toBe(200);

        const cancelled = await api.post(
          `/admin/orders/${orderId}/cancel`,
          {},
          {
            headers: owner.headers,
            ...ok,
          },
        );
        expect(cancelled.status).toBe(200);

        const done = await erase();
        expect(done.status).toBe(200);
        expect(done.data.erased).toMatchObject({
          customer: 1,
          customer_addresses: 1,
          orders: 1,
          reviews: 1,
          questions: 1,
          review_blocks: 1,
          stock_alerts: 2,
          price_alerts: 1,
          product_requests: 1,
          contact_tickets: 1,
          builder_leads: 1,
          wishlist: 1,
          saved_packages: 1,
          quotations: 1,
          email_change_tokens: 1,
          email_confirmations: 1,
          logins: 1,
        });

        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data: customers } = await query.graph({
          entity: "customer",
          fields: ["first_name", "last_name", "email", "phone", "metadata", "addresses.id"],
          filters: { id: customerId },
        });
        expect(customers[0]).toMatchObject({
          first_name: null,
          last_name: null,
          email: null,
          phone: null,
          addresses: [],
          metadata: { erased_at: expect.any(String) },
        });
        const { data: orders } = await query.graph({
          entity: "order",
          fields: ["id", "email", "total", "status", "shipping_address.*", "items.title"],
          filters: { id: orderId },
        });
        const order = orders[0] as unknown as {
          email: string | null;
          total: number;
          items: unknown[];
          shipping_address: Record<string, unknown>;
        };
        expect(order.email).toBeNull();
        expect(Number(order.total)).toBe(Number(total));
        expect(order.items).toHaveLength(1);
        expect(order.shipping_address).toMatchObject({
          first_name: null,
          last_name: null,
          phone: null,
          address_1: null,
          city: "Dhaka",
          country_code: "bd",
        });

        const reviews = container.resolve<ReviewsModuleService>(REVIEWS_MODULE);
        expect(await reviews.listProductReviews({ customer_id: customerId })).toEqual([
          expect.objectContaining({ author_name: null, text: "Clear picture at night." }),
        ]);
        // The question staff deleted is gone for good, and so is the block.
        expect(
          await reviews.listProductQuestions({ customer_id: customerId }, { withDeleted: true }),
        ).toEqual([
          expect.objectContaining({ author_name: null, question: "Does it record audio?" }),
        ]);
        expect(await reviews.listReviewBlocks({ customer_id: customerId })).toEqual([]);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const alerts = await demand.listStockAlerts({});
        expect(alerts.filter((a) => a.email === ERASED_EMAIL)).toHaveLength(2);
        for (const a of alerts.filter((x) => x.email === ERASED_EMAIL)) {
          expect(a).toMatchObject({ customer_id: null, phone: null, status: "cancelled" });
        }
        expect(alerts.find((a) => a.email === "other@example.test")?.status).toBe("active");
        expect(await demand.listPriceAlerts({})).toEqual([
          expect.objectContaining({ email: ERASED_EMAIL, status: "cancelled" }),
        ]);
        expect(await demand.listProductRequests({})).toEqual([
          expect.objectContaining({ name: "Erased", phone: "", note: null }),
        ]);
        expect(await demand.listContactTickets({})).toEqual([
          expect.objectContaining({
            name: "Erased",
            phone: null,
            email: null,
            message: "",
            staff_note: null,
            attachment_key: null,
          }),
        ]);
        await expect(
          getContainer().resolve(Modules.FILE).retrieveFile(ticketFileId),
        ).rejects.toThrow();
        const leads = await demand.listBuilderLeads({});
        expect(leads.find((l) => l.kind === "site_survey")).toMatchObject({
          name: "Erased",
          phone: "",
          area: "",
          note: null,
          staff_note: null,
        });
        expect(leads.find((l) => l.kind === "engineer")).toMatchObject({ name: "Someone Else" });
        const account = container.resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        expect(await account.listSavedPackages({}, { withDeleted: true })).toEqual([]);
        expect(await account.listQuotations({}, { withDeleted: true })).toEqual([]);
        await expect(
          getContainer().resolve(Modules.FILE).retrieveFile(quoteFileId),
        ).rejects.toThrow();

        // The wish not to be emailed outlives the account: a hash and a topic (issue 1738).
        const optOuts = container.resolve<EmailChangeModuleService>(EMAIL_CHANGE_MODULE);
        expect(await optOuts.listEmailOptOuts({})).toEqual([
          expect.objectContaining({ email_hash: emailHash(EMAIL), topic: "alerts" }),
        ]);

        // No sign-in any more; the audit entry names who erased whom, and no personal data.
        expect((await login()).status).toBe(401);
        const [entry] = await audit("customer.erase");
        expect(entry).toMatchObject({
          entity_type: "customer",
          entity_id: customerId,
          actor_user_id: owner.user.id,
        });
        expect(JSON.stringify(entry)).not.toMatch(/rahim|01712345001|House 9/i);

        // Again: nothing more to erase, and the export shows what is left.
        const again = await erase();
        expect(again.status).toBe(200);
        expect(again.data.erased).toMatchObject({ stock_alerts: 0, price_alerts: 0, logins: 0 });
        const left = await api.get(`/admin/customers/${customerId}/personal-data`, {
          headers: owner.headers,
        });
        expect(JSON.stringify(left.data)).not.toMatch(/rahim|01712345001|House 9|Call after/i);
      });

      type Rows = Record<string, unknown>[];
      const sql = async (query: string, bindings: unknown[] = []): Promise<Rows> =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(query, bindings as never)
        ).rows;

      /** What `giveUpDelivery` keeps on the order's closed payment (issue 1942). */
      const paidLess = (note?: string) => ({
        paid_less: { by: "user_1", to_collect: 5080, paid: 0, given_up: { amount: 80, note } },
      });
      const giveUp = (orderId: string, note: string) =>
        sql(`update payment_session set metadata = ? where ${OF_ORDER}`, [
          JSON.stringify(paidLess(note)),
          orderId,
        ]);
      const givenUp = (orderId: string) =>
        sql(`select metadata from payment_session where ${OF_ORDER}`, [orderId]);
      const OF_ORDER = `payment_collection_id in
        (select payment_collection_id from order_payment_collection where order_id = ?)`;

      /** `table.column` of every text or JSON column in the database that holds one of the values. */
      async function columnsWith(values: string[]) {
        const columns = await sql(
          `select c.table_name as t, c.column_name as c from information_schema.columns c
             join information_schema.tables t using (table_schema, table_name)
            where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
              and c.data_type in ('text', 'character varying', 'json', 'jsonb')`,
        );
        const like = values.map((v) => `%${v}%`);
        const found: string[] = [];
        for (const { t, c } of columns) {
          const [hit] = await sql(
            `select 1 from "${t as string}" where "${c as string}"::text ilike any(?) limit 1`,
            [like],
          );
          if (hit) found.push(`${t as string}.${c as string}`);
        }
        return found.sort();
      }

      /** A signed-in customer, and what a person's details are in the search below. */
      async function signUp(phone: string, email: string, first_name: string, pk: string) {
        const { data: reg } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: PASSWORD,
        });
        const { data } = await api.post(
          "/store/customers",
          { email, first_name },
          { headers: { authorization: `Bearer ${reg.token}`, "x-publishable-api-key": pk } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: PASSWORD,
        });
        const authorization = `Bearer ${login.data.token as string}`;
        return {
          id: data.customer.id as string,
          authorization,
          headers: { authorization, "x-publishable-api-key": pk },
        };
      }

      it("deleting from the menu is refused; a customer deleted before is still exported and erased, all orders", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const staff = { headers: owner.headers, ...ok };
        const option = { option: DELIVERY_DHAKA, provider: COD_PROVIDER };
        const { seeded } = await placeOrder(api, container, option);
        const who = await signUp(
          "01712345070",
          "gone@example.test",
          "Selina",
          seeded.publishableKey,
        );
        await api.post(
          "/store/customers/me/addresses",
          { first_name: "Selina", address_1: "Lane 90", city: "Dhaka", country_code: "bd" },
          { headers: who.headers },
        );
        const orders: string[] = [];
        for (const address_1 of ["Lane 91", "Lane 92"]) {
          const { order } = await placeOrder(api, container, {
            ...option,
            authorization: who.authorization,
            email: "gone@example.test",
            address: { first_name: "Selina", address_1, phone: "01712345070" },
          });
          orders.push(order.id);
        }

        const path = `/admin/customers/${who.id}`;
        const refused = await api.delete(path, staff);
        expect([refused.status, refused.data.message]).toEqual([
          403,
          expect.stringMatching(/use “Erase customer”.* \/ .*“গ্রাহকের তথ্য মুছুন”/),
        ]);
        const other = await api.delete(path, { headers: manager.headers, ...ok });
        expect([other.status, other.data.message]).toEqual([
          403,
          expect.stringMatching(/Tell the Owner\. \/ .*মালিককে জানান/),
        ]);
        expect((await api.get(path, staff)).status).toBe(200);

        // Deleted before that: the record is gone, the details on the orders are not.
        await removeCustomerAccountWorkflow(container).run({ input: { customerId: who.id } });
        expect((await api.get(path, staff)).status).toBe(404);
        const { data: shown } = await api.get(
          `/admin/orders/${orders[0]}?fields=customer_id,*customer`,
          staff,
        );
        expect(shown.order.customer_id).toBe(who.id);
        expect(shown.order.customer ?? null).toBeNull(); // so the order page shows the card
        const points = async () => (await api.get(`${path}/open-points`, staff)).data.open_points;
        const first = await points();
        expect(first).toMatchObject({ deleted: true, last_order_id: orders[1], erased: false });
        expect(first.open_orders).toHaveLength(2);
        // Another record of the same person leads to the page of the newest order.
        const again = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "again@example.test", phone: "01712345070" });
        const others = async () =>
          (await api.get(`/admin/customers/${again.id}/open-points`, staff)).data.open_points
            .other_records;
        expect(await others()).toEqual([
          { id: who.id, has_account: true, deleted: true, order_id: orders[1] },
        ]);
        const held = await api.get(`${path}/personal-data`, staff);
        expect(held.data.orders).toHaveLength(2);
        expect(held.data.addresses).toEqual([expect.objectContaining({ address_1: "Lane 90" })]);

        // The same checks as for any other customer.
        expect((await eraseCustomer(api, who.id, owner.headers)).status).toBe(400);
        for (const id of orders) {
          expect((await api.post(`/admin/orders/${id}/cancel`, {}, staff)).status).toBe(200);
        }
        expect((await eraseCustomer(api, who.id, manager.headers)).status).toBe(403);
        const done = await eraseCustomer(api, who.id, owner.headers);
        expect([done.status, done.data.erased?.orders]).toEqual([200, 2]);
        expect(await others()).toEqual([]);
        await container.resolve(Modules.CUSTOMER).deleteCustomers([again.id]);
        expect(await columnsWith(["Selina", "gone@example.test", "Lane 9", "01712345070"])).toEqual(
          [],
        );
        expect(await points()).toMatchObject({ deleted: true, erased: true });
        expect(await audit("customer.erase")).toHaveLength(1);
      });

      it("a customer who came back with a new account keeps their alerts and requests when the old record is erased", async () => {
        const container = getContainer();
        const staff = { headers: (await staffUser(container, "owner")).headers, ...ok };
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const same = { email: "back@example.test", phone: "01712345080" };
        const row = { variant_id: "variant_x", product_id: "prod_x", email: same.email };
        const rowsOf = async (customer_id: string) => {
          await demand.createStockAlerts({ ...row, customer_id, phone: same.phone });
          await demand.createPriceAlerts({ ...row, customer_id, target_amount: 100 });
          await demand.createProductRequests({ ...same, customer_id, name: "Bela" });
        };
        const before = await customers.createCustomers({ ...same, has_account: true });
        await rowsOf(before.id);
        await customers.softDeleteCustomers([before.id]);
        const now = await customers.createCustomers({ ...same, has_account: true });
        await demand.updateStockAlerts({
          selector: { customer_id: before.id },
          data: { status: "notified" },
        });
        await rowsOf(now.id);

        const { data } = await api.get(`/admin/customers/${before.id}/personal-data`, staff);
        expect([data.stock_alerts, data.price_alerts, data.product_requests]).toEqual([
          [expect.objectContaining({ status: "notified" })],
          [expect.anything()],
          [expect.anything()],
        ]);
        const erased = await eraseCustomer(api, before.id, staff.headers);
        expect([erased.status, erased.data.erased]).toEqual([
          200,
          expect.objectContaining({ stock_alerts: 1, price_alerts: 1, product_requests: 1 }),
        ]);
        const mine = { customer_id: now.id };
        const left = [
          await demand.listStockAlerts(mine),
          await demand.listPriceAlerts(mine),
          await demand.listProductRequests(mine),
        ];
        expect(left.map((l) => l.map((r) => r.email))).toEqual([
          [same.email],
          [same.email],
          [same.email],
        ]);
        expect(left[0]![0]).toMatchObject({ status: "active", phone: same.phone });
      });

      it("a guest's rows with an email or mobile that another customer has too stay, and are counted", async () => {
        const container = getContainer();
        const staff = { headers: (await staffUser(container, "owner")).headers, ...ok };
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const phone = "01712345081";
        const first = await customers.createCustomers({ email: "first@example.test", phone });
        const second = await customers.createCustomers({
          email: "second@example.test",
          phone: `+88${phone}`,
        });
        const ticket = async (email: string | null) =>
          demand.createContactTickets({
            ticket_number: await demand.nextTicketNumber(),
            name: "Home",
            phone,
            email,
            topic: "order",
            message: `From ${email ?? "the phone"}`,
          });
        await ticket(null);
        await ticket("first@example.test"); // the email is nobody else's
        await demand.createBuilderLeads({
          lead_number: await demand.nextLeadNumber(),
          kind: "engineer",
          name: "Home",
          phone,
          area: "Uttara",
        });
        await demand.createStockAlerts({
          variant_id: "variant_x",
          product_id: "prod_x",
          email: "first@example.test",
        });
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `insert into cart_address (id, phone, address_1) values ('caaddr_loose', ?, 'Lane 1')`,
          [phone],
        );
        const kept = async (id: string) =>
          (await api.get(`/admin/customers/${id}/open-points`, staff)).data.open_points.kept;
        const none = { tickets: 0, leads: 0, requests: 0, alerts: 0, emails: 0, addresses: 0 };
        expect(await kept(first.id)).toEqual({ ...none, tickets: 1, leads: 1, addresses: 1 });
        const { data } = await api.get(`/admin/customers/${first.id}/personal-data`, staff);
        expect([data.contact_tickets.length, data.builder_leads, data.stock_alerts.length]).toEqual(
          [1, [], 1],
        );

        // The developer's list of them has numbers and ids, and nothing personal.
        const written = jest.spyOn(process.stdout, "write").mockReturnValue(true);
        await listSharedPersonalData({ container, args: [first.id] } as never);
        const list = written.mock.calls.map(([line]) => String(line)).join("");
        written.mockRestore();
        expect(list).toMatch(/^addresses {2}caaddr_loose .*\nleads {2}\S+ .* engineer\ntickets /);
        expect(list).toContain(
          `3 entries stay after an erase of ${first.id}. Nothing was changed.`,
        );
        expect(list).not.toMatch(/0171234|example\.test|Home|Uttara|Lane|From/);

        expect((await eraseCustomer(api, first.id, staff.headers)).status).toBe(200);
        const messages = async () => (await demand.listContactTickets({})).map((t) => t.message);
        expect((await messages()).sort()).toEqual(["", "From the phone"]);
        expect((await demand.listBuilderLeads({}))[0]).toMatchObject({ phone, area: "Uttara" });
        expect((await demand.listStockAlerts({}))[0]).toMatchObject({ status: "cancelled" });

        // An erased customer does not count as another one: these are now the second one's only.
        expect(await kept(second.id)).toEqual(none);
        expect((await eraseCustomer(api, second.id, staff.headers)).status).toBe(200);
        expect(await messages()).toEqual(["", ""]);
        const { rows: left } = await pg.raw(`select 1 from cart_address where id = 'caaddr_loose'`);
        expect(left).toEqual([]);
        expect((await demand.listBuilderLeads({}))[0]).toMatchObject({ phone: "", area: "" });
      });

      it("a guest's row with an email and a mobile: the email says whose it is; a mobile counts in every spelling", async () => {
        const container = getContainer();
        const staff = { headers: (await staffUser(container, "owner")).headers, ...ok };
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const [a, b] = await customers.createCustomers([
          { email: "asma@example.test", phone: "01712345083" },
          { email: "badal@example.test", phone: "8801712345084" },
        ]);
        const ticket = async (message: string, email: string | null, phone: string) =>
          demand.createContactTickets({
            ticket_number: await demand.nextTicketNumber(),
            name: "Guest",
            email,
            phone,
            topic: "order",
            message,
          });
        await ticket("mail of B, phone of A", "Badal@example.test", "01712345083");
        await ticket("mail of A, phone of B", "asma@example.test", "01712345084");
        await ticket("mail of nobody, phone of A", "nobody@example.test", "01712345083");
        await ticket("phone of A 880", null, "8801712345083");
        await ticket("phone of A +880", null, "+8801712345083");
        await ticket("phone of B", null, "01712345084");
        const left = async () =>
          (await demand.listContactTickets({})).flatMap((t) => t.message || []).sort();
        const read = async (id: string) => {
          const base = `/admin/customers/${id}`;
          const points = await api.get(`${base}/open-points`, staff);
          const held = await api.get(`${base}/personal-data`, staff);
          return [
            points.data.open_points.kept.tickets,
            held.data.contact_tickets.map((t: { message: string }) => t.message).sort(),
          ];
        };
        const ofA = [
          "mail of A, phone of B",
          "mail of nobody, phone of A",
          "phone of A +880",
          "phone of A 880",
        ];
        const ofB = ["mail of B, phone of A", "phone of B"];
        expect(await read(a!.id)).toEqual([1, ofA]);
        expect(await read(b!.id)).toEqual([1, ofB]);

        expect((await eraseCustomer(api, a!.id, staff.headers)).status).toBe(200);
        expect(await left()).toEqual(ofB);
        expect(await read(b!.id)).toEqual([0, ofB]);
        expect((await eraseCustomer(api, b!.id, staff.headers)).status).toBe(200);
        expect(await left()).toEqual([]);
      });

      it("a mobile on somebody else's order or saved address is not the customer's alone", async () => {
        const container = getContainer();
        const staff = { headers: (await staffUser(container, "owner")).headers, ...ok };
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const guestOrder = async (email: string | null, phone: string) => {
          const { order } = await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email,
            address: { phone },
          });
          const [row] = await sql(`select customer_id from "order" where id = ?`, [order.id]);
          return { id: order.id as string, customer: row!.customer_id as string | null };
        };
        const wrote = async (phone: string) => {
          await demand.createContactTickets({
            ticket_number: await demand.nextTicketNumber(),
            name: "Guest",
            phone,
            topic: "order",
            message: `From ${phone}`,
          });
          await demand.createBuilderLeads({
            lead_number: await demand.nextLeadNumber(),
            kind: "engineer",
            name: "Guest",
            phone,
            area: "Uttara",
          });
          await pg.raw(`insert into cart_address (id, phone) values (?, ?)`, [
            `caaddr_${phone}`,
            phone,
          ]);
        };
        const stillThere = async (phone: string) => [
          (await demand.listContactTickets({ phone })).length,
          (await demand.listBuilderLeads({ phone })).length,
          (await sql(`select 1 from cart_address where id = ?`, [`caaddr_${phone}`])).length,
        ];
        const read = async (id: string) => {
          const base = `/admin/customers/${id}`;
          const { kept, other_records } = (await api.get(`${base}/open-points`, staff)).data
            .open_points;
          const held = (await api.get(`${base}/personal-data`, staff)).data;
          return {
            kept: [kept.tickets, kept.leads, kept.addresses],
            others: other_records.map((r: { id: string }) => r.id),
            exported: [held.contact_tickets.length, held.builder_leads.length],
          };
        };

        // A guest with an email has a customer record without the mobile; one without has no record.
        const withRecord = await guestOrder("guest@example.test", "01712345091");
        const without = await guestOrder(null, "01712345092");
        expect(withRecord.customer).toEqual(expect.any(String));
        expect(without.customer).toBeNull();
        const saved = await customers.createCustomers({ email: "saved@example.test" });
        const address = await customers.createCustomerAddresses({
          customer_id: saved.id,
          phone: "8801712345093",
        });
        for (const [phone, others] of [
          ["01712345091", [withRecord.customer]],
          ["01712345092", []],
          ["01712345093", [saved.id]],
        ] as const) {
          await wrote(phone);
          const { id } = await customers.createCustomers({
            email: `${phone}@example.test`,
            phone: `+88${phone}`,
          });
          expect(await read(id)).toEqual({ kept: [1, 1, 1], others, exported: [0, 0] });
          expect((await eraseCustomer(api, id, staff.headers)).status).toBe(200);
          expect(await stillThere(phone)).toEqual([1, 1, 1]);
        }

        // Once the guest's record is erased, their order has no mobile any more.
        const again = await customers.createCustomers({
          email: "again@example.test",
          phone: "01712345091",
        });
        const cancelled = await api.post(`/admin/orders/${withRecord.id}/cancel`, {}, staff);
        expect(cancelled.status).toBe(200);
        expect((await eraseCustomer(api, withRecord.customer!, staff.headers)).status).toBe(200);
        expect(await stillThere("01712345091")).toEqual([1, 1, 1]);
        expect(await read(again.id)).toEqual({ kept: [0, 0, 0], others: [], exported: [1, 1] });
        expect((await eraseCustomer(api, again.id, staff.headers)).status).toBe(200);
        expect(await stillThere("01712345091")).toEqual([0, 0, 0]);

        // An address that its owner deleted does not count.
        await pg.raw(`update customer_address set deleted_at = now() where id = ?`, [address.id]);
        const last = await customers.createCustomers({
          email: "last@example.test",
          phone: "01712345093",
        });
        expect(await read(last.id)).toEqual({ kept: [0, 0, 0], others: [], exported: [1, 1] });
        expect((await eraseCustomer(api, last.id, staff.headers)).status).toBe(200);
        expect(await stillThere("01712345093")).toEqual([0, 0, 0]);
      });

      it("an account and a guest record of one person: nothing is left when both are erased", async () => {
        const container = getContainer();
        const staff = { headers: (await staffUser(container, "owner")).headers, ...ok };
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        const same = { email: "both@example.test", phone: "01712345082" };
        const alert = { variant_id: "variant_x", product_id: "prod_x", email: same.email };
        const account = await customers.createCustomers({ ...same, has_account: true });
        const guest = await customers.createCustomers({ ...same, has_account: false });
        await demand.createContactTickets({
          ...same,
          ticket_number: await demand.nextTicketNumber(),
          name: "Tahmina",
          topic: "order",
          message: "Tahmina asks",
        });
        await demand.createBuilderLeads({
          lead_number: await demand.nextLeadNumber(),
          kind: "engineer",
          name: "Tahmina",
          phone: same.phone,
          area: "Uttara",
        });
        await demand.createProductRequests({ ...same, name: "Tahmina" });
        await demand.createStockAlerts(alert);
        await demand.createPriceAlerts({ ...alert, target_amount: 100 });
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `insert into notification (id, "to", channel, status, created_at)
           values ('noti_both', ?, 'email', 'success', now() - interval '1 day')`,
          [same.email],
        );
        await pg.raw(
          `insert into cart_address (id, phone, first_name) values ('caaddr_both', ?, 'Tahmina')`,
          [same.phone],
        );
        const all = { tickets: 1, leads: 1, requests: 1, alerts: 2, emails: 1, addresses: 1 };
        for (const [id, kept] of [
          [account.id, all],
          [guest.id, { tickets: 0, leads: 0, requests: 0, alerts: 0, emails: 0, addresses: 0 }],
        ] as const) {
          const points = await api.get(`/admin/customers/${id}/open-points`, staff);
          expect(points.data.open_points.kept).toEqual(kept);
          expect((await eraseCustomer(api, id, staff.headers)).status).toBe(200);
        }
        expect(await columnsWith(["Tahmina", same.email, same.phone, "Uttara"])).toEqual([]);
      });

      it("an order without a customer record: the Owner erases it, and only it (issue 2059)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const staff = { headers: owner.headers, ...ok };
        const guest = (first_name: string, address_1: string, city: string) =>
          placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email: null,
            note: `Ring ${first_name}'s bell`,
            address: { first_name, last_name: "Akter", address_1, city, phone: "01712345090" },
          });
        const { order } = await guest("Nasrin", "Lane 91", "Dhaka");
        const { order: other } = await guest("Kamal", "Lane 95", "Sylhet");
        const path = `/admin/orders/${order.id}`;
        await api.post(path, { shipping_address: { address_1: "Lane 92" } }, staff);
        await api.post(`${path}/notes`, { text: "Nasrin's gate is green" }, staff);
        await sql(
          `insert into notification (id, "to", channel, resource_type, resource_id, status, created_at)
           values ('noti_own', '+8801712345090', 'sms', 'order', ?, 'success', now() - interval '1 day'),
                  ('noti_staff', '01899999999', 'sms', 'order', ?, 'success', now() - interval '1 day'),
                  ('noti_other', '01712345090', 'sms', 'order', ?, 'success', now() - interval '1 day')`,
          [order.id, order.id, other.id],
        );
        const [line] = await sql(`select item_id from order_item where order_id = ?`, [order.id]);
        for (const kind of ["exchange", "claim"]) {
          const type = kind === "claim" ? ["type, ", "'replace', "] : ["", ""];
          await sql(
            `insert into order_${kind} (id, ${type[0]}order_id, order_version) values (?, ${type[1]}?, 1)`,
            [`${kind}_1`, order.id],
          );
          await sql(
            `insert into order_${kind}_item (id, ${kind}_id, item_id, quantity, raw_quantity, note)
             values (?, ?, ?, 1, '{"value":"1"}', 'Nasrin waits for it')`,
            [`${kind}_item_1`, `${kind}_1`, line!.item_id],
          );
        }
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        await demand.createContactTickets({
          ticket_number: await demand.nextTicketNumber(),
          name: "Somebody",
          phone: "01712345090",
          topic: "order",
          message: "Call me",
        });

        const count = async (table: string) => (await sql(`select count(*) from ${table}`))[0];
        const customers = await count("customer");
        const erase = async (
          id = order.id,
          more: object = {},
        ): Promise<Awaited<ReturnType<typeof api.post>>> => {
          for (let waited = 0; ; waited += 500) {
            const res = await api.post(
              `/admin/orders/${id}/erase`,
              { confirm: "ERASE", ...more },
              staff,
            );
            if (res.data?.message !== EMAIL_BEING_SENT || waited >= 90_000) return res;
            await new Promise((r) => setTimeout(r, 500));
          }
        };

        for (const role of ["manager", "support_readonly"] as const) {
          const headers = { headers: (await staffUser(container, role)).headers, ...ok };
          expect((await api.get(`${path}/open-points`, headers)).status).toBe(403);
          expect((await api.post(`${path}/erase`, { confirm: "ERASE" }, headers)).status).toBe(403);
        }
        for (const body of [{}, { confirm: "ERASE", request_id: "x" }]) {
          expect((await api.post(`${path}/erase`, body, staff)).status).toBe(400);
        }

        // Still open: refused, and the record made for it is gone again.
        const points = async () => (await api.get(`${path}/open-points`, staff)).data.open_points;
        expect(await points()).toMatchObject({
          open_orders: [order.display_id],
          other_orders: [
            { id: other.id, display_id: other.display_id, name: "Kamal Akter", city: "Sylhet" },
          ],
          other_records: [],
        });
        const early = await erase();
        expect([early.status, early.data.message]).toEqual([
          400,
          expect.stringMatching(/not delivered or cancelled/),
        ]);
        expect(await count("customer")).toEqual(customers);
        expect(await sql(`select customer_id from "order" where id = ?`, [order.id])).toEqual([
          { customer_id: null },
        ]);

        // Delivered, the cash not recorded yet: the Owner has to read that first.
        const { items } = (await api.get(`${path}?fields=items.id,items.quantity`, staff)).data
          .order;
        const lines = items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: i.quantity,
        }));
        const packed = await api.post(`${path}/fulfillments`, { items: lines }, staff);
        expect(packed.status).toBe(200);
        const [parcel] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [order.id],
        );
        expect(
          (
            await api.post(
              `${path}/fulfillments/${parcel!.id as string}/mark-as-delivered`,
              {},
              staff,
            )
          ).status,
        ).toBe(200);
        const unseen = await erase();
        expect([unseen.status, unseen.data.message]).toEqual([
          409,
          expect.stringMatching(/Read them and confirm first/),
        ]);
        const { fingerprint, unpaid } = await points();
        expect(unpaid).toEqual([{ order: order.display_id, amount: 5080 }]);

        await giveUp(order.id, "Nasrin refused the parcel");
        await giveUp(other.id, "Kamal refused the parcel");
        const theirs = ["nasrin", "lane 91", "lane 92"];
        expect(await columnsWith(theirs)).toEqual(
          expect.arrayContaining([
            "fulfillment_address.first_name",
            "order.metadata",
            "order_address.address_1",
            "order_change_action.details",
            "order_claim_item.note",
            "order_exchange_item.note",
            "payment_session.metadata",
          ]),
        );
        const emit = jest.spyOn(container.resolve(Modules.EVENT_BUS), "emit");
        // Sent twice together: one erases, the other finds the record that one made.
        const both = await Promise.all(
          [1, 2].map(() => erase(order.id, { open_points_seen: fingerprint })),
        );
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(both.find((r) => r.status === 409)!.data.message).toMatch(/already erased/);
        expect(Number((await count("customer"))!.count)).toBe(Number(customers!.count) + 1);
        const events = emit.mock.calls.flatMap(([e]) => e as { name: string } | { name: string }[]);
        emit.mockRestore();
        expect(events.filter((e) => e.name.includes("customer"))).toEqual([]);

        expect(await columnsWith(theirs)).toEqual([]);
        expect(await givenUp(order.id)).toEqual([{ metadata: paidLess() }]);
        expect(await givenUp(other.id)).toEqual([
          { metadata: paidLess("Kamal refused the parcel") },
        ]);
        const [row] = await sql(
          `select o.customer_id, c.customer_id as cart_customer, a.phone, a.city from "order" o
             join order_address a on a.id = o.shipping_address_id
             join order_cart oc on oc.order_id = o.id join cart c on c.id = oc.cart_id
            where o.id = ?`,
          [order.id],
        );
        const id = row!.customer_id as string;
        expect(row).toEqual({ customer_id: id, cart_customer: id, phone: null, city: "Dhaka" });
        const [record] = await container.resolve(Modules.CUSTOMER).listCustomers({ id });
        expect(record).toMatchObject({
          email: null,
          phone: null,
          has_account: false,
          metadata: { erased_at: expect.any(String) },
        });
        const page = await api.get(`${path}?fields=display_id,total`, staff);
        expect(page.data.order).toMatchObject({ display_id: order.display_id, total: 5080 });
        const [entry] = await audit("customer.erase");
        expect(entry).toMatchObject({
          entity_id: id,
          after: { order_id: order.id },
          actor_user_id: owner.user.id,
        });

        // By the order, never by the number: the other order and the message stay.
        expect(
          await sql(
            `select id, "to" from notification where id like 'noti_%' and channel = 'sms' order by id`,
          ),
        ).toEqual([
          { id: "noti_other", to: "01712345090" },
          { id: "noti_own", to: "erased" },
          { id: "noti_staff", to: "01899999999" },
        ]);
        const [kept] = await sql(
          `select o.customer_id, o.metadata->>'note' as note, a.first_name, a.phone, a.address_1
             from "order" o join order_address a on a.id = o.shipping_address_id where o.id = ?`,
          [other.id],
        );
        expect(kept).toMatchObject({
          customer_id: null,
          first_name: "Kamal",
          phone: "01712345090",
          address_1: "Lane 95",
        });
        expect(await sql(`select phone from contact_ticket`)).toEqual([{ phone: "01712345090" }]);

        // It has a record now, whose page has the card for what is left.
        for (const res of [await erase(), await api.get(`${path}/open-points`, staff)]) {
          expect([res.status, res.data.message]).toEqual([
            409,
            expect.stringMatching(/already erased/),
          ]);
        }
        expect(
          (await eraseCustomer(api, id, owner.headers, { open_points_seen: fingerprint })).status,
        ).toBe(200);
        expect((await erase("order_missing")).status).toBe(404);
      });

      // Also when the record was deleted before (issue 2010): that hides rows, but keeps their texts.
      it.each([
        ["a customer", false],
        ["a customer who was deleted before", true],
      ])(
        "erase of %s: no text column of the database holds their details afterwards",
        async (_, deleted) => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const staff = { headers: owner.headers };
          const { seeded } = await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
          });
          const zahid = await signUp(
            "01712345010",
            "zahid@example.test",
            "Zahidul",
            seeded.publishableKey,
          );
          const { order } = await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            authorization: zahid.authorization,
            email: "zahid.office@example.test",
            note: "Ring Zahidul's bell",
            address: { first_name: "Zahidul", address_1: "Lane 71", phone: "01712345011" },
          });
          const path = `/admin/orders/${order.id}`;
          // Staff correct the address twice and the email once, and write on the order.
          for (const shipping_address of [
            { address_1: "Lane 72", phone: "01712345012" },
            { address_1: "Lane 73", last_name: "Hoque" },
          ]) {
            expect((await api.post(path, { shipping_address }, staff)).status).toBe(200);
          }
          await api.post(path, { email: "zahid.new@example.test" }, staff);
          await api.post(path, { metadata: { gate: "Ask for Zahidul" } }, staff);
          await api.post(`${path}/notes`, { text: "Zahidul's brother: 01712345013" }, staff);
          await api.post(
            `${path}/cod-call`,
            { outcome: "confirmed", note: "Spoke to Zahidul" },
            staff,
          );
          await api.post(
            "/store/customers/me/addresses",
            { first_name: "Zahidul", address_1: "Lane 76", city: "Dhaka", country_code: "bd" },
            { headers: zahid.headers },
          );
          // A second cart that never became an order. Its address was typed three times: a new street,
          // then a new mobile.
          const { data: open } = await api.post(
            "/store/carts",
            { region_id: seeded.regionId, email: "zahid@example.test" },
            { headers: zahid.headers },
          );
          for (const [address_1, phone] of [
            ["Lane 74", "01712345014"],
            ["Lane 75", "01712345014"],
            ["Lane 75", "01712345015"],
          ]) {
            await api.post(
              `/store/carts/${open.cart.id as string}`,
              {
                metadata: { note: "Zahidul again" },
                shipping_address: { first_name: "Zahidul", address_1, phone, country_code: "bd" },
              },
              { headers: zahid.headers },
            );
          }
          const cancelled = await api.post(
            `/store/orders/${order.id}/cancel`,
            { reason: "Zahidul is moving" },
            { headers: zahid.headers },
          );
          expect(cancelled.status).toBe(200);

          const theirs = ["zahid", "hoque", "lane 7", "0171234501", "171234501"];
          const kept = async () => ({
            orders: await sql(
              `select id, display_id, status, currency_code, canceled_at from "order" where id = ?`,
              [order.id],
            ),
            summary: await sql(`select totals from order_summary where order_id = ?`, [order.id]),
            items: await sql(
              `select li.title, li.variant_id, li.unit_price, i.quantity from order_item i
               join order_line_item li on li.id = i.item_id where i.order_id = ?`,
              [order.id],
            ),
            sessions: await sql(
              `select s.provider_id, s.amount, s.status, s.data from payment_session s
               join order_payment_collection o using (payment_collection_id)
              where o.order_id = ?`,
              [order.id],
            ),
          });
          await giveUp(order.id, "Zahidul refused the parcel");
          const before = await kept();
          // The search finds them where they are now, so an empty answer below means something.
          expect(await columnsWith(theirs)).toEqual(
            expect.arrayContaining([
              "account_holder.email",
              "customer_address.address_1",
              "order.metadata",
              "order_address.address_1",
              "order_change_action.details",
              "payment_session.context",
              "payment_session.metadata",
            ]),
          );

          if (deleted) {
            await removeCustomerAccountWorkflow(container).run({ input: { customerId: zahid.id } });
          }
          const done = await eraseCustomer(api, zahid.id, owner.headers);
          expect(done.status).toBe(200);
          expect(await columnsWith(theirs)).toEqual([]);
          expect(await kept()).toEqual(before);
          expect(await givenUp(order.id)).toEqual([{ metadata: paidLess() }]);
          const [row] = await sql(`select metadata from "order" where id = ?`, [order.id]);
          expect(row!.metadata).toEqual({
            locale: "en",
            customer_cancel: { at: expect.any(String), by: "customer", outcome: "cancelled" },
            cod_call: [
              {
                outcome: "confirmed",
                staff_id: owner.user.id,
                staff_email: owner.user.email,
                at: expect.any(String),
              },
            ],
          });
          // The admin still opens the order, with its history.
          const page = await api.get(`${path}/changes`, { ...staff, ...ok });
          expect(page.status).toBe(200);
        },
      );

      it("erase: another customer with the same address, mobile and checkout email keeps everything", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const staff = { headers: owner.headers };
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = seeded.publishableKey;
        const people = [
          await signUp("01712345020", "one@example.test", "Nadia", pk),
          await signUp("01712345021", "two@example.test", "Nadia", pk),
        ];
        const orders: string[] = [];
        for (const who of people) {
          const { order } = await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            authorization: who.authorization,
            email: "family@example.test",
            note: "Second floor",
            address: { address_1: "Lane 80", phone: "01712345022" },
          });
          await api.post(
            `/admin/orders/${order.id}`,
            { shipping_address: { address_1: "Lane 81" } },
            staff,
          );
          await api.post(`/admin/orders/${order.id}/notes`, { text: "Same family" }, staff);
          orders.push(order.id);
        }
        const [mine, theirs] = orders as [string, string];
        const [one, two] = people as [(typeof people)[0], (typeof people)[0]];
        const everything = async () => {
          const out: Record<string, Rows> = {};
          for (const [name, query, id] of [
            ["customer", `select * from customer where id = ?`, two.id],
            ["order", `select * from "order" where id = ?`, theirs],
            ["history", `select * from order_change_action where order_id = ? order by id`, theirs],
            ["cart", `select * from cart where customer_id = ? order by id`, two.id],
            ["emails", `select * from notification where resource_id = ? order by id`, theirs],
            [
              "addresses",
              `select a.* from order_address a where a.id in (
                 select shipping_address_id from "order" where id = :id
                 union select details->'old'->>'id' from order_change_action where order_id = :id)
               order by a.id`,
              null,
            ],
            [
              "sessions",
              `select s.* from payment_session s
                 join order_payment_collection o using (payment_collection_id) where o.order_id = ?`,
              theirs,
            ],
            [
              "holder",
              `select h.* from account_holder h
                 join customer_account_holder c on c.account_holder_id = h.id
                where c.customer_id = ?`,
              two.id,
            ],
            [
              "logins",
              `select * from auth_identity where app_metadata->>'customer_id' = ?`,
              two.id,
            ],
          ] as const) {
            out[name] = await sql(query, (id === null ? { id: theirs } : [id]) as unknown[]);
          }
          return out;
        };
        expect((await api.post(`/admin/orders/${mine}/cancel`, {}, staff)).status).toBe(200);
        const before = await everything();
        expect(before.addresses).toHaveLength(2);
        for (const rows of Object.values(before)) expect(rows.length).toBeGreaterThan(0);
        const done = await eraseCustomer(api, one.id, owner.headers);
        expect(done.status).toBe(200);
        expect(await everything()).toEqual(before);
        const me = await api.get("/store/customers/me", { headers: two.headers, ...ok });
        expect(me.status).toBe(200);
      });

      it("erase: an order that was moved to the customer is erased with its checkout; its first customer's erase leaves it alone", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: "moved@example.test",
          note: "Ask for Nasrin",
          address: { first_name: "Nasrin", address_1: "Lane 90", phone: "01712345090" },
        });
        const now = await signUp(
          "01712345191",
          "now@example.test",
          "Farzana",
          seeded.publishableKey,
        );
        const [{ first }] = (await sql(`select customer_id as first from "order" where id = ?`, [
          order.id,
        ])) as [{ first: string }];
        expect(first).not.toBe(now.id);
        await sql(`update "order" set customer_id = ? where id = ?`, [now.id, order.id]);
        expect(
          (await api.post(`/admin/orders/${order.id}/cancel`, {}, { headers: owner.headers }))
            .status,
        ).toBe(200);
        const theirs = ["nasrin", "lane 90", "0171234509", "moved@example.test"];
        const checkout = ["cart.email", "cart_address.address_1"];
        const orderOwn = ["order.email", "order_address.address_1"];

        // The first customer has no order any more: the order and its checkout are not theirs.
        expect((await eraseCustomer(api, first, owner.headers)).status).toBe(200);
        expect(await columnsWith(theirs)).toEqual(
          expect.arrayContaining([...checkout, ...orderOwn]),
        );

        expect((await eraseCustomer(api, now.id, owner.headers)).status).toBe(200);
        expect(await columnsWith(theirs)).toEqual([]);
        const [cart] = await sql(
          `select c.completed_at, c.deleted_at from cart c
             join order_cart oc on oc.cart_id = c.id where oc.order_id = ?`,
          [order.id],
        );
        expect(cart!.completed_at).not.toBeNull();
        expect(cart!.deleted_at).toBeNull();
      });

      it("erase: a session from before is signed out at once and adds nothing to the record", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const who = await signUp("01712345030", "old@example.test", "Selim", seeded.publishableKey);
        const as = { headers: who.headers, ...ok };
        const { data: open } = await api.post(
          "/store/carts",
          { region_id: seeded.regionId },
          { headers: who.headers },
        );
        expect(open.cart.customer_id).toBe(who.id);
        expect((await api.get("/store/customers/me", as)).status).toBe(200); // now remembered
        const done = await api.post(
          `/admin/customers/${who.id}/erase`,
          { confirm: "ERASE" },
          { headers: owner.headers, ...ok },
        );
        expect(done.status).toBe(200);

        const address = { first_name: "Selim", address_1: "Lane 90", country_code: "bd" };
        expect((await api.get("/store/customers/me", as)).status).toBe(401);
        expect((await api.post("/store/customers/me", { first_name: "Selim" }, as)).status).toBe(
          401,
        );
        expect((await api.post("/store/customers/me/addresses", address, as)).status).toBe(401);
        expect((await api.get("/store/orders", as)).status).toBe(401);
        expect((await api.post("/auth/token/refresh", {}, as)).status).toBe(401);
        // The cart of the account is over; a new cart and order are a guest's.
        const cart = await api.post(
          `/store/carts/${open.cart.id as string}`,
          { email: "old@example.test" },
          as,
        );
        expect(cart.status).toBe(404);
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: who.authorization,
        });
        const [placed] = await sql(`select customer_id from "order" where id = ?`, [order.id]);
        expect(placed!.customer_id).not.toBe(who.id);
        expect(
          await sql(`select id from customer_address where customer_id = ?`, [who.id]),
        ).toEqual([]);
      });

      it("erase: an order placed while the erase waits is seen, and nothing is erased", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const who = await signUp(
          "01712345040",
          "late@example.test",
          "Parvin",
          seeded.publishableKey,
        );
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const lock = await pg.transaction();
        let erase: Promise<{ status: number; data: { message?: string } }>;
        try {
          await lock.raw(`select 1 from customer where id = ? for update`, [who.id]);
          erase = api.post(
            `/admin/customers/${who.id}/erase`,
            { confirm: "ERASE" },
            { headers: owner.headers, ...ok },
          );
          await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            authorization: who.authorization,
          });
        } finally {
          await lock.commit();
        }
        const refused = await erase;
        expect(refused.status).toBe(400);
        expect(refused.data.message).toMatch(/not delivered or cancelled/);
        expect(await audit("customer.erase")).toHaveLength(0);
        expect((await api.get("/store/customers/me", { headers: who.headers, ...ok })).status).toBe(
          200,
        );
      });

      it("erase: waits while an email to the customer is being sent", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "mail@example.test", phone: "01712345050" });
        const ask = () =>
          api.post(
            `/admin/customers/${customer.id}/erase`,
            { confirm: "ERASE" },
            { headers: owner.headers, ...ok },
          );
        const row = async (status: string, seconds: number, data: object | null) => {
          await sql(`delete from notification where id = 'noti_test'`);
          await sql(
            `insert into notification (id, "to", channel, status, data, created_at)
             values ('noti_test', 'mail@example.test', 'email', ?, ?, now() - ? * interval '1 second')`,
            [status, data && JSON.stringify(data), seconds],
          );
        };
        const since = (seconds: number) => ({
          _sending: new Date(Date.now() - seconds * 1000).toISOString(),
        });
        // Its first try, and a later try of an older one.
        const running: [string, number, object | null][] = [
          ["pending", 5, null],
          ["failure", 7200, since(5)],
        ];
        for (const [status, seconds, data] of running) {
          await row(status, seconds, data);
          const res = await ask();
          expect([res.status, res.data.message]).toEqual([400, EMAIL_BEING_SENT]);
        }
        const [kept] = await sql(`select email from customer where id = ?`, [customer.id]);
        expect(kept!.email).toBe("mail@example.test");
        expect(await audit("customer.erase")).toHaveLength(0);
        // A mark that was cleared, and sends that ended or were cut off long ago, stop nothing.
        await row("failure", 5, { _sending: null });
        expect((await ask()).status).toBe(200);
        const others: [string, number, object | null][] = [
          ["pending", 120, null],
          ["failure", 7200, since(120)],
          ["success", 5, { order_id: "order_x" }],
        ];
        for (const [status, seconds, data] of others) {
          const next = await container
            .resolve(Modules.CUSTOMER)
            .createCustomers({ email: "mail@example.test" });
          await row(status, seconds, data);
          const res = await eraseCustomer(api, next.id, owner.headers);
          expect([status, res.status]).toEqual([status, 200]);
          expect(await sql(`select "to" from notification where id = 'noti_test'`)).toEqual([
            { to: "erased" },
          ]);
        }
      });

      /** A signed-in customer with a cart that only has to be completed (cash on delivery). */
      async function readyToOrder(phone: string, email: string) {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { seeded, order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const who = await signUp(phone, email, "Parvin", seeded.publishableKey);
        const as = { headers: who.headers, ...ok };
        const [line] = await sql(
          `select li.variant_id from order_item oi join order_line_item li on li.id = oi.item_id
            where oi.order_id = ?`,
          [order.id],
        );
        const { data } = await api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            shipping_address: {
              first_name: "Parvin",
              address_1: "Lane 9",
              city: "Dhaka",
              country_code: "bd",
              phone,
            },
            items: [{ variant_id: line!.variant_id, quantity: 1 }],
          },
          as,
        );
        const cartId = data.cart.id as string;
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          as,
        );
        const { data: pay } = await api.post("/store/payment-collections", { cart_id: cartId }, as);
        const collection = pay.payment_collection.id as string;
        await api.post(
          `/store/payment-collections/${collection}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          as,
        );
        return {
          who,
          owner,
          cartId,
          collection,
          erase: () =>
            api.post(
              `/admin/customers/${who.id}/erase`,
              { confirm: "ERASE" },
              { headers: owner.headers, ...ok },
            ),
          complete: () => api.post(`/store/carts/${cartId}/complete`, {}, as),
          pay: () =>
            api.post(
              `/store/payment-collections/${collection}/payment-sessions`,
              { provider_id: COD_PROVIDER },
              as,
            ),
          sessions: () =>
            sql(`select id from payment_session where payment_collection_id = ?`, [collection]),
          untouched: async () => {
            const [row] = await sql(
              `select u.email, c.deleted_at, a.first_name from customer u
                 join cart c on c.id = ? join cart_address a on a.id = c.shipping_address_id
                where u.id = ?`,
              [cartId, who.id],
            );
            expect(row).toEqual({ email, deleted_at: null, first_name: "Parvin" });
            expect(await audit("customer.erase")).toHaveLength(0);
          },
        };
      }

      it("erase: waits while an online payment is under way, or was taken without an order", async () => {
        const t = await readyToOrder("01712345060", "paying@example.test");
        const pays = (status: string, minutes: number) =>
          sql(
            `update payment_session set provider_id = 'pp_bkash_default', status = ?,
                    created_at = now() - ? * interval '1 minute'
              where payment_collection_id = ? returning id`,
            [status, minutes, t.collection],
          );
        const refused: [string, number, string][] = [
          ["pending", 5, PAYMENT_IN_PROGRESS],
          ["requires_more", 24 * 60 - 1, PAYMENT_IN_PROGRESS],
          ["captured", 5, PAID_WITHOUT_ORDER],
          ["authorized", 3000, PAID_WITHOUT_ORDER],
        ];
        for (const [status, minutes, why] of refused) {
          expect(await pays(status, minutes)).toHaveLength(1);
          const res = await t.erase();
          expect([status, res.status, res.data.message]).toEqual([status, 400, why]);
          await t.untouched();
        }
        // Also on a cart that was ordered another way since.
        await pays("pending", 5);
        await sql(`update cart set completed_at = now() where id = ? returning id`, [t.cartId]);
        const ordered = await t.erase();
        expect([ordered.status, ordered.data.message]).toEqual([400, PAYMENT_IN_PROGRESS]);
        await sql(`update cart set completed_at = null where id = ? returning id`, [t.cartId]);
        // Nobody finished this one.
        await pays("pending", 24 * 60 + 1);
        expect((await t.erase()).status).toBe(200);
      });

      it("erase and checkout take turns on the customer's cart", async () => {
        const t = await readyToOrder("01712345062", "turns@example.test");
        const container = getContainer();
        const locking = container.resolve(Modules.LOCKING);
        // A checkout holds the cart.
        await locking.acquire(t.cartId, { ownerId: "a-checkout", expire: 60 });
        const busy = await t.erase();
        expect([busy.status, busy.data.message]).toEqual([400, CHECKOUT_RUNNING]);
        await t.untouched();
        await locking.release(t.cartId, { ownerId: "a-checkout" });

        // The erase holds it and waits for the customer's row: the checkout waits, then finds no cart.
        const row = await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).transaction();
        let erased: ReturnType<typeof t.erase>;
        let checkout: ReturnType<typeof t.complete>;
        try {
          await row.raw(`select 1 from customer where id = ? for update`, [t.who.id]);
          erased = t.erase();
          let free = true;
          for (let i = 0; free && i < 100; i++) {
            await new Promise((r) => setTimeout(r, 50));
            free = await locking.acquire(t.cartId, { ownerId: "probe" }).then(
              () => locking.release(t.cartId, { ownerId: "probe" }),
              () => false,
            );
          }
          expect(free).toBe(false);
          checkout = t.complete();
          await new Promise((r) => setTimeout(r, 500));
        } finally {
          await row.commit();
        }
        expect((await erased).status).toBe(200);
        expect((await checkout).status).toBe(404);
        expect(await sql(`select id from "order" where customer_id = ?`, [t.who.id])).toEqual([]);
      });

      it("erase: a payment that is being started when it begins is waited for, then the erase is refused", async () => {
        const t = await readyToOrder("01712345067", "starting@example.test");
        const payments = getContainer().resolve(Modules.PAYMENT);
        const create = payments.createPaymentSession.bind(payments);
        let begun = () => {};
        let go = () => {};
        const started = new Promise<void>((r) => (begun = r));
        const gate = new Promise<void>((r) => (go = r));
        const slow = jest
          .spyOn(payments, "createPaymentSession")
          .mockImplementation(async (...args) => {
            begun();
            await gate;
            return create(...args);
          });
        try {
          const paying = t.pay();
          await started;
          const res = await t.erase();
          expect([res.status, res.data.message]).toEqual([400, CHECKOUT_RUNNING]);
          await t.untouched();
          go();
          expect((await paying).status).toBe(200);
        } finally {
          go();
          slow.mockRestore();
        }
        expect((await t.erase()).status).toBe(200);
      });

      it("erase: a payment start that waits for it, or comes after it, finds no cart and opens nothing", async () => {
        const t = await readyToOrder("01712345068", "waiting@example.test");
        const container = getContainer();
        const locking = container.resolve(Modules.LOCKING);
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const before = await t.sessions();
        const row = await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).transaction();
        let erased: ReturnType<typeof t.erase>;
        let paying: ReturnType<typeof t.pay>;
        try {
          await row.raw(`select 1 from customer where id = ? for update`, [t.who.id]);
          erased = t.erase();
          let free = true;
          for (let i = 0; free && i < 100; i++) {
            await new Promise((r) => setTimeout(r, 50));
            free = await locking.acquire(turnKey(t.cartId), { ownerId: "probe" }).then(
              () => locking.release(turnKey(t.cartId), { ownerId: "probe" }),
              () => false,
            );
          }
          expect(free).toBe(false);
          paying = t.pay();
          await new Promise((r) => setTimeout(r, 500));
        } finally {
          await row.commit();
        }
        expect((await erased).status).toBe(200);
        // In the words the storefront knows (src/lib/cart.ts cartGone, issue 2060).
        const gone = [404, `Cart with id: ${t.cartId} not found`];
        for (const res of [await paying, await t.pay()]) {
          expect([res.status, res.data.message]).toEqual(gone);
        }
        // A read that fails says nothing about the cart.
        const graph = query.graph.bind(query) as (...args: unknown[]) => Promise<never>;
        for (const entity of ["cart_payment_collection", "cart"]) {
          const broken = jest
            .spyOn(query, "graph")
            .mockImplementation(async (config: { entity: string }, ...rest: unknown[]) => {
              if (config.entity === entity) throw new Error("the database is away");
              return graph(config, ...rest);
            });
          expect([entity, (await t.pay()).status]).toEqual([entity, 500]);
          expect(broken).toHaveBeenCalled();
          broken.mockRestore();
        }
        expect(await t.sessions()).toEqual(before);
      });

      it("erase: a cart lock that is lost after the commit does not stop the rest", async () => {
        const t = await readyToOrder("01712345065", "lost@example.test");
        const container = getContainer();
        const ticket = await sql(
          `insert into contact_ticket (id, ticket_number, name, email, phone, message, locale, attachment_key)
           values ('tick_lost', 'C-2026-99999', 'Parvin', 'lost@example.test', '01712345065', 'Hello', 'en', 'private-1-contact-ticket-lost.png')
           returning id`,
        );
        expect(ticket).toHaveLength(1);
        const locking = container.resolve(Modules.LOCKING);
        const execute = locking.execute.bind(locking);
        const lost = jest.spyOn(locking, "execute").mockImplementation(async (keys, job, args) => {
          await execute(keys, job, args);
          if (keys === t.cartId) throw new Error("lock lost");
          return undefined as never;
        });
        const deleted = jest
          .spyOn(container.resolve(Modules.FILE), "deleteFiles")
          .mockResolvedValue(undefined);
        try {
          const res = await t.erase();
          expect([res.status, res.data.erased.carts]).toEqual([200, 1]);
          expect(lost).toHaveBeenCalled();
          expect(deleted).toHaveBeenCalledWith("private-1-contact-ticket-lost.png");
        } finally {
          lost.mockRestore();
          deleted.mockRestore();
        }
        expect(await audit("customer.erase")).toHaveLength(1);
      });

      it("erase: a private file that cannot be deleted is tried again until it is gone", async () => {
        const t = await readyToOrder("01712345066", "files@example.test");
        const container = getContainer();
        const key = (n: number) => `private-1-contact-ticket-${n}.png`;
        // The second ticket was deleted by staff: its file goes too.
        await sql(
          `insert into contact_ticket (id, ticket_number, name, email, message, attachment_key, deleted_at)
           values ('tick_f1', 'C-2026-99991', 'Parvin', 'files@example.test', 'Hello', ?, null),
                  ('tick_f2', 'C-2026-99992', 'Parvin', 'files@example.test', 'Hello', ?, now())
           returning id`,
          [key(1), key(2)],
        );
        const waiting = async () =>
          (await sql(`select file_key from private_file_deletion order by file_key`)).map(
            (r) => r.file_key,
          );
        const deleteFiles = jest
          .spyOn(container.resolve(Modules.FILE), "deleteFiles")
          .mockRejectedValue(new Error("storage is down"));
        try {
          expect((await t.erase()).status).toBe(200);
          expect(await waiting()).toEqual([key(1), key(2)]);
          // The Owner does not wait for a second one.
          expect(deleteFiles).toHaveBeenCalledTimes(1);
          const status = async () => {
            forgetSystemStatus();
            return (await api.get("/admin/system-status", { headers: t.owner.headers })).data
              .private_files;
          };
          expect(await status()).toBe(0);
          await sql(
            `update private_file_deletion set created_at = now() - interval '2 days' returning id`,
          );
          expect(await status()).toBe(2);

          // One keeps failing: it goes behind the other, and stays.
          deleteFiles.mockImplementation(async (k) => {
            if (k === key(1)) throw new Error("storage is down");
          });
          expect(await retryPrivateFiles(container)).toEqual({ deleted: 1, failed: 1 });
          expect(await waiting()).toEqual([key(1)]);
          deleteFiles.mockResolvedValue(undefined);
          expect(await retryPrivateFiles(container)).toEqual({ deleted: 1, failed: 0 });
          expect(await waiting()).toEqual([]);

          // An outage ends the run early; a file of another kind is never deleted.
          deleteFiles.mockClear();
          deleteFiles.mockRejectedValue(new Error("storage is down"));
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
          await listPrivateFiles(pg, [3, 4, 5, 6, 7, 8, 8].map(key));
          expect(await retryPrivateFiles(container)).toEqual({ deleted: 0, failed: 5 });
          expect(deleteFiles).toHaveBeenCalledTimes(5);
          deleteFiles.mockClear();
          deleteFiles.mockResolvedValue(undefined);
          await listPrivateFiles(pg, ["products/camera.jpg"]);
          expect(await retryPrivateFiles(container)).toEqual({ deleted: 6, failed: 1 });
          expect(deleteFiles).not.toHaveBeenCalledWith("products/camera.jpg");
          expect(await waiting()).toEqual(["products/camera.jpg"]);
        } finally {
          deleteFiles.mockRestore();
        }
      });

      it("erase: the time limit undoes everything and says so", async () => {
        const t = await readyToOrder("01712345063", "slow@example.test");
        // Somebody holds one of the last rows the erase changes.
        const row = await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .transaction();
        try {
          await row.raw(
            `select 1 from auth_identity where app_metadata->>'customer_id' = ? for update`,
            [t.who.id],
          );
          const res = await t.erase();
          expect([res.status, res.data.message]).toEqual([400, ERASE_TOO_SLOW]);
        } finally {
          await row.commit();
        }
        await t.untouched();
      });

      it("erase: a second one clears an order that came in after the first", async () => {
        const t = await readyToOrder("01712345064", "again@example.test");
        expect((await eraseCustomer(api, t.who.id, t.owner.headers)).status).toBe(200);
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: "again@example.test",
          address: { first_name: "Parvin" },
        });
        await sql(`update "order" set customer_id = ? where id = ?`, [t.who.id, order.id]);
        expect((await t.erase()).data.message).toMatch(/not delivered or cancelled/);
        await sql(`update "order" set status = 'canceled', canceled_at = now() where id = ?`, [
          order.id,
        ]);
        expect((await eraseCustomer(api, t.who.id, t.owner.headers)).status).toBe(200);
        const [after] = await sql(
          `select o.email, a.first_name, a.phone from "order" o
             join order_address a on a.id = o.shipping_address_id where o.id = ?`,
          [order.id],
        );
        expect(after).toEqual({ email: null, first_name: null, phone: null });
      });

      it("a customer saved as +880… is matched to leads and tickets stored as 01… (issue 1585)", async () => {
        const container = getContainer();
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "legacy@example.test", phone: "+880 1712-345002" });
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        await demand.createBuilderLeads({
          lead_number: await demand.nextLeadNumber(),
          kind: "engineer",
          name: "Karim",
          phone: "01712345002",
          area: "Uttara",
        });
        await demand.createContactTickets({
          ticket_number: await demand.nextTicketNumber(),
          name: "Karim",
          phone: "01712345002",
          message: "Call me",
        });
        const owner = await staffUser(container, "owner");
        const { data } = await api.get(`/admin/customers/${customer.id}/personal-data`, {
          headers: owner.headers,
        });
        expect(data.builder_leads).toEqual([expect.objectContaining({ name: "Karim" })]);
        expect(data.contact_tickets).toEqual([expect.objectContaining({ message: "Call me" })]);

        const erased = await api.post(
          `/admin/customers/${customer.id}/erase`,
          { confirm: "ERASE" },
          { headers: owner.headers, ...ok },
        );
        expect(erased.status).toBe(200);
        expect(erased.data.erased).toMatchObject({ builder_leads: 1, contact_tickets: 1 });
      });

      it("a customer with an empty phone and email is not matched to rows already erased (issue 1614)", async () => {
        const container = getContainer();
        const customers = container.resolve(Modules.CUSTOMER);
        const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
        // Another person, with a lead, a product request and a contact ticket; erased first.
        const other = await customers.createCustomers({
          email: "other@example.test",
          phone: "01712345003",
        });
        await demand.createBuilderLeads({
          lead_number: await demand.nextLeadNumber(),
          kind: "engineer",
          name: "Salma",
          phone: "01712345003",
          area: "Banani",
        });
        await demand.createProductRequests({
          product_text: "8 MP dome camera",
          name: "Salma",
          phone: "01712345003",
        });
        await demand.createContactTickets({
          ticket_number: await demand.nextTicketNumber(),
          name: "Salma",
          phone: "01712345003",
          message: "Call me",
        });
        const owner = await staffUser(container, "owner");
        const erase = (id: string) => eraseCustomer(api, id, owner.headers);
        expect((await erase(other.id)).data.erased).toMatchObject({
          builder_leads: 1,
          product_requests: 1,
          contact_tickets: 1,
        });
        // Rows that hold "" for other reasons must not match either.
        await demand.createContactTickets({
          ticket_number: await demand.nextTicketNumber(),
          name: "Nobody",
          phone: "",
          email: "",
          message: "No contact given",
        });
        await demand.createProductRequests({
          product_text: "PoE switch",
          name: "Nobody",
          phone: "",
          email: "",
        });

        // The phone a whitespace-only admin edit used to save, and an empty email.
        const blank = await customers.createCustomers({
          first_name: "Blank",
          email: "",
          phone: "",
        });
        const { data } = await api.get(`/admin/customers/${blank.id}/personal-data`, {
          headers: owner.headers,
        });
        expect(data).toMatchObject({
          builder_leads: [],
          product_requests: [],
          contact_tickets: [],
          stock_alerts: [],
          price_alerts: [],
        });

        const erased = await erase(blank.id);
        expect(erased.status).toBe(200);
        expect(erased.data.erased).toMatchObject({
          builder_leads: 0,
          product_requests: 0,
          contact_tickets: 0,
          stock_alerts: 0,
          price_alerts: 0,
          notifications: 0,
        });
      });
    });
  },
});
