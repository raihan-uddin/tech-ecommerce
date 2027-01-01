import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { REVIEWS_MODULE } from "../../src/modules/reviews";
import type ReviewsModuleService from "../../src/modules/reviews/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("product reviews and questions (issue 903)", () => {
      let store: Record<string, string>;
      let reviews: ReviewsModuleService;
      let productId: string;
      let variantId: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        reviews = container.resolve(REVIEWS_MODULE);
        owner = await staffUser(container, "owner");
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet camera 5MP",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "BULLET-5MP",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 4200 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
      });

      /** A signed-in customer with a name, an email and a phone. */
      async function signUp(phone: string, first_name: string, last_name: string) {
        const word = ["review", "test", "903"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test`, first_name, last_name },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        return { ...store, authorization: `Bearer ${login.data.token as string}` };
      }

      /** The customer orders the product; with `deliver`, staff pack, ship and deliver it. */
      async function buy(headers: Record<string, string>, deliver = true) {
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: headers.authorization!,
          variantId,
        });
        if (!deliver) return order;
        const admin = { headers: owner.headers, ...ok };
        const { data } = await api.get(`/admin/orders/${order.id}`, admin);
        const items = data.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        await api.post(`/admin/orders/${order.id}/fulfillments`, { items }, admin);
        const packed = await getContainer()
          .resolve("query")
          .graph({ entity: "order", fields: ["fulfillments.id"], filters: { id: order.id } });
        const fulfillmentId = (packed.data[0] as { fulfillments: { id: string }[] })
          .fulfillments[0]!.id;
        const shipped = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items,
            labels: [{ tracking_number: "T10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          admin,
        );
        expect(shipped.status).toBe(200);
        const delivered = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
          {},
          admin,
        );
        expect(delivered.status).toBe(200);
        return order;
      }

      /**
       * Runs `sql` in a transaction that stays open until every request of `send` waits for a row
       * of it, then commits; answers the requests. So their order is not left to chance.
       */
      async function whileHeld(
        sql: string,
        bindings: unknown[],
        send: () => Promise<{ status: number }>[],
      ) {
        type Raw = (sql: string, bindings?: unknown[]) => Promise<{ rows: unknown[] }>;
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: Raw;
          transaction: <T>(run: (trx: { raw: Raw }) => Promise<T>) => Promise<T>;
        };
        let sent: Promise<{ status: number }>[] = [];
        await pg.transaction(async (trx) => {
          await trx.raw(sql, bindings);
          sent = send();
          for (let i = 0; ; i++) {
            const { rows } = await pg.raw(
              `select 1 from pg_stat_activity where datname = current_database()
                 and wait_event_type = 'Lock' and query like '%product_review%'`,
            );
            if (rows.length === sent.length) break;
            if (i > 100) throw new Error(`${rows.length} of ${sent.length} requests wait`);
            await new Promise((r) => setTimeout(r, 50));
          }
        });
        return Promise.all(sent);
      }

      const reviewsUrl = () => `/store/products/${productId}/reviews`;
      const questionsUrl = () => `/store/products/${productId}/questions`;
      const good = { rating: 5, title: "Sharp picture", text: "Clear at night, easy to set up." };

      it("store: only a customer whose order of the product was delivered can review it", async () => {
        // No account.
        expect((await api.post(reviewsUrl(), good, { headers: store, ...ok })).status).toBe(401);
        expect((await api.get(`${reviewsUrl()}/mine`, { headers: store, ...ok })).status).toBe(401);

        // An account that never bought it.
        const rahim = await signUp("01711000101", "Rahim", "Uddin");
        const denied = await api.post(reviewsUrl(), good, { headers: rahim, ...ok });
        expect(denied.status).toBe(403);
        expect((await api.get(`${reviewsUrl()}/mine`, { headers: rahim })).data).toEqual({
          can_review: false,
          review: null,
        });

        // Ordered, not delivered yet.
        await buy(rahim, false);
        expect((await api.post(reviewsUrl(), good, { headers: rahim, ...ok })).status).toBe(403);
        expect(await reviews.listProductReviews({})).toHaveLength(0);

        // Delivered.
        await buy(rahim);
        const created = await api.post(reviewsUrl(), good, { headers: rahim, ...ok });
        expect(created.status).toBe(201);
        expect(created.data.review).toMatchObject({
          rating: 5,
          title: "Sharp picture",
          author: "Rahim U.",
          status: "pending",
          verified_purchase: true,
        });
        // Another account's order does not count for this one.
        const karim = await signUp("01711000102", "Karim", "Ahmed");
        expect((await api.post(reviewsUrl(), good, { headers: karim, ...ok })).status).toBe(403);
      });

      it("store: a review shows only after approval, with the public name and no contact details", async () => {
        const rahim = await signUp("01711000103", "Rahim", "Uddin");
        await buy(rahim);
        await api.post(reviewsUrl(), good, { headers: rahim });

        // Pending: not on the page, not in the numbers; the writer sees their own.
        const hidden = await api.get(reviewsUrl(), { headers: store });
        expect(hidden.data).toMatchObject({
          reviews: [],
          count: 0,
          summary: { average: null, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
        });
        const mine = await api.get(`${reviewsUrl()}/mine`, { headers: rahim });
        expect(mine.data).toMatchObject({ can_review: true, review: { status: "pending" } });

        const [row] = await reviews.listProductReviews({});
        await api.post(
          `/admin/reviews/${row!.id}`,
          { status: "approved", reply: "Thank you!" },
          { headers: owner.headers },
        );
        const shown = await api.get(reviewsUrl(), { headers: store });
        expect(shown.data.count).toBe(1);
        expect(shown.data.summary).toEqual({
          average: 5,
          count: 1,
          distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 },
        });
        expect(shown.data.reviews[0]).toMatchObject({
          rating: 5,
          title: "Sharp picture",
          text: "Clear at night, easy to set up.",
          author: "Rahim U.",
          verified_purchase: true,
          reply: { text: "Thank you!" },
        });
        // Nothing that identifies the customer leaves the route.
        const json = JSON.stringify(shown.data);
        expect(json).not.toContain(row!.customer_id);
        expect(json).not.toMatch(/Uddin|01711000103|example\.test|customer_id|status/);
      });

      it("store: one review per customer and product; an edit goes back to pending and drops the reply", async () => {
        const rahim = await signUp("01711000104", "Rahim", "Uddin");
        await buy(rahim);
        await api.post(reviewsUrl(), good, { headers: rahim });
        const [row] = await reviews.listProductReviews({});
        await api.post(
          `/admin/reviews/${row!.id}`,
          { status: "approved", reply: "Thanks" },
          { headers: owner.headers },
        );

        const edited = await api.post(
          reviewsUrl(),
          { rating: 2, text: "Stopped working after a week." },
          { headers: rahim, ...ok },
        );
        expect(edited.status).toBe(200);
        const rows = await reviews.listProductReviews({});
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          id: row!.id,
          rating: 2,
          title: null,
          text: "Stopped working after a week.",
          status: "pending",
          reply: null,
          replied_at: null,
        });
        expect((await api.get(reviewsUrl(), { headers: store })).data.count).toBe(0);
      });

      it("store: an edit and an approval of one review run one after another (issue 427)", async () => {
        const rahim = await signUp("01711000114", "Rahim", "Uddin");
        await buy(rahim);
        await api.post(reviewsUrl(), good, { headers: rahim });
        const [row] = await reviews.listProductReviews({});
        // The staff change is saved first: the edit, sent meanwhile, waits for the row.
        for (const [status, text] of [
          ["approved", "Second text."],
          ["hidden", "Third text."],
        ] as const) {
          const [edit] = await whileHeld(
            `update product_review set status = ?, reply = 'Thanks', replied_at = now(),
               updated_at = now() where id = ?`,
            [status, row!.id],
            () => [api.post(reviewsUrl(), { rating: 4, text }, { headers: rahim, ...ok })],
          );
          expect(edit!.status).toBe(200);
          const [after] = await reviews.listProductReviews({});
          expect(after).toMatchObject({
            id: row!.id,
            text,
            status: "pending",
            reply: null,
            replied_at: null,
          });
        }
      });

      it("store: review text is validated and stored as plain text", async () => {
        const rahim = await signUp("01711000105", "Rahim", "Uddin");
        await buy(rahim);
        const post = (body: object) => api.post(reviewsUrl(), body, { headers: rahim, ...ok });
        for (const bad of [
          { ...good, rating: 6 },
          { ...good, rating: 0 },
          { ...good, rating: 4.5 },
          { ...good, text: "short" },
          { ...good, text: "x".repeat(2001) },
          { ...good, title: "t".repeat(101) },
          { ...good, status: "approved" },
          { ...good, author_name: "Shop Owner" },
          { rating: 5 },
        ]) {
          expect((await post(bad)).status).toBe(400);
        }
        expect(await reviews.listProductReviews({})).toHaveLength(0);

        // Markup and links are kept as typed (the page prints them as text); control
        // characters and runs of blank lines are removed.
        const text = "<script>alert(1)</script>\u0000 see https://spam.example\n\n\n\n<b>bold</b>";
        expect((await post({ rating: 3, text })).status).toBe(201);
        const [row] = await reviews.listProductReviews({});
        expect(row!.text).toBe("<script>alert(1)</script> see https://spam.example\n\n<b>bold</b>");

        expect((await api.get(`${reviewsUrl()}?limit=51`, { headers: store, ...ok })).status).toBe(
          400,
        );
      });

      it("store: a first name that is an email or a phone is never shown; staff still see it (issue 1736 follow-up)", async () => {
        const names = ["buyer@example.test", "01711000120", "+880 1711 000121", "০১৭১১০০০১২২"];
        for (const [i, first] of names.entries()) {
          const buyer = await signUp(`0171100012${i}`, first, "Uddin");
          await buy(buyer);
          // Never a reason to refuse what they wrote.
          expect((await api.post(reviewsUrl(), good, { headers: buyer, ...ok })).status).toBe(201);
          const ask = { question: `Does it work outdoors, number ${i}?` };
          expect((await api.post(questionsUrl(), ask, { headers: buyer, ...ok })).status).toBe(201);
          const mine = await api.get(`${reviewsUrl()}/mine`, { headers: buyer });
          expect(mine.data.review.author).toBeNull();
        }
        const as = { headers: owner.headers };
        const waiting = {
          reviews: (await api.get("/admin/reviews", as)).data.reviews,
          questions: (await api.get("/admin/questions", as)).data.questions,
        };
        const saved = [
          "buyer@example.test U.",
          "01711000120 U.",
          "+880 U.",
          "০১৭১১০০০১২২ U.",
        ].sort();
        const authors = (rows: { author_name: string | null }[]) =>
          rows.map((r) => r.author_name).sort();
        expect(authors(waiting.reviews)).toEqual(saved);
        expect(authors(waiting.questions)).toEqual(saved);
        for (const r of waiting.reviews) {
          await api.post(`/admin/reviews/${r.id}`, { status: "approved" }, as);
        }
        for (const q of waiting.questions) {
          await api.post(
            `/admin/questions/${q.id}`,
            { status: "published", answer: "Yes.", show_in_faq: true },
            as,
          );
        }
        for (const url of [reviewsUrl(), questionsUrl(), `${questionsUrl()}?faq=1`]) {
          const { data } = await api.get(url, { headers: store });
          const rows = (data.reviews ?? data.questions) as { author: unknown }[];
          expect(rows.map((r) => r.author)).toEqual([null, null, null, null]);
          // What was typed, and "+880" (what is saved of the third): never a few digits alone,
          // which a time or an id can hold too.
          for (const typed of [...names, "@", "+880"]) {
            expect(JSON.stringify(data)).not.toContain(typed);
          }
        }
        // The rows keep what was saved.
        expect(authors(await reviews.listProductReviews({}))).toEqual(saved);
      });

      it("store: reviews are paged, newest first, and the summary counts every approved one", async () => {
        const ratings = [5, 4, 4, 1];
        for (const [i, rating] of ratings.entries()) {
          await reviews.createProductReviews({
            product_id: productId,
            customer_id: `cus_test_${i}`,
            author_name: `Buyer ${i}`,
            rating,
            text: `Review number ${i} of the camera`,
            status: i === 3 ? "rejected" : "approved",
            created_at: new Date(Date.UTC(2026, 10, 1 + i)),
          } as never);
        }
        const page1 = await api.get(`${reviewsUrl()}?limit=2`, { headers: store });
        expect(page1.data).toMatchObject({ count: 3, limit: 2, offset: 0 });
        expect(page1.data.reviews.map((r: { author: string }) => r.author)).toEqual([
          "Buyer 2",
          "Buyer 1",
        ]);
        expect(page1.data.summary).toEqual({
          average: 4.3,
          count: 3,
          distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
        });
        const page2 = await api.get(`${reviewsUrl()}?limit=2&offset=2`, { headers: store });
        expect(page2.data.reviews.map((r: { author: string }) => r.author)).toEqual(["Buyer 0"]);
        // A product that is not published (or does not exist) lists nothing: 404 (#371 L6).
        const other = await api.get("/store/products/prod_other/reviews", {
          headers: store,
          ...ok,
        });
        expect(other.status).toBe(404);
      });

      it("store: a signed-in customer asks; the question shows once staff answered it", async () => {
        const ask = { question: "Does it work with a Dahua NVR?" };
        expect((await api.post(questionsUrl(), ask, { headers: store, ...ok })).status).toBe(401);

        const salma = await signUp("01711000106", "Salma", "Khatun");
        const post = (body: object, url = questionsUrl()) =>
          api.post(url, body, { headers: salma, ...ok });
        for (const bad of [
          { question: "Too short" },
          { question: "q".repeat(501) },
          { question: ask.question, answer: "Yes" },
          {},
        ]) {
          expect((await post(bad)).status).toBe(400);
        }
        expect((await post(ask, "/store/products/prod_missing/questions")).status).toBe(404);
        // Nothing is listed for a product that is not published (#371 review, L6).
        for (const list of ["reviews", "questions"]) {
          const res = await api.get(`/store/products/prod_missing/${list}`, {
            headers: store,
            ...ok,
          });
          expect(res.status).toBe(404);
        }

        const created = await post(ask);
        expect(created.status).toBe(201);
        expect(created.data).toEqual({ ok: true });
        const [row] = await reviews.listProductQuestions({});
        expect(row).toMatchObject({
          product_id: productId,
          author_name: "Salma K.",
          status: "pending",
          answer: null,
        });
        const list = () => api.get(questionsUrl(), { headers: store });
        expect((await list()).data).toMatchObject({ questions: [], count: 0 });

        const admin = (body: object) =>
          api.post(`/admin/questions/${row!.id}`, body, { headers: owner.headers, ...ok });
        // Publishing needs an answer.
        expect((await admin({ status: "published" })).status).toBe(400);
        expect((await list()).data.count).toBe(0);

        expect((await admin({ status: "published", answer: "Yes, over ONVIF." })).status).toBe(200);
        const shown = await list();
        expect(shown.data.count).toBe(1);
        expect(shown.data.questions[0]).toMatchObject({
          question: ask.question,
          author: "Salma K.",
          answer: "Yes, over ONVIF.",
        });
        expect(shown.data.questions[0].answered_at).toBeTruthy();
        const json = JSON.stringify(shown.data);
        expect(json).not.toContain(row!.customer_id);
        expect(json).not.toMatch(/Khatun|01711000106|example\.test|customer_id|status/);

        // Rejected later: off the page again.
        expect((await admin({ status: "rejected" })).status).toBe(200);
        expect((await list()).data.count).toBe(0);
      });

      it("theme switches (issues 1428, 1429): off answers 404 for shoppers, keeps the rows; staff still moderate", async () => {
        const salma = await signUp("01711000109", "Salma", "Khatun");
        const ask = { question: "Does it work with a Dahua NVR?" };
        expect((await api.post(questionsUrl(), ask, { headers: salma, ...ok })).status).toBe(201);
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        // The published theme's switches. Replaced, not updated: an update merges JSON.
        const setFlags = async (flags: Record<string, boolean>) => {
          const [row] = await settings.listShopSettings({ key: "theme" });
          if (row) await settings.deleteShopSettings(row.id);
          await settings.createShopSettings({ key: "theme", value: { flags } });
        };
        const shopper = { headers: salma, ...ok };
        const status = async () => ({
          reviews: (await api.get(reviewsUrl(), { headers: store, ...ok })).status,
          mine: (await api.get(`${reviewsUrl()}/mine`, shopper)).status,
          review: (await api.post(reviewsUrl(), good, shopper)).status,
          questions: (await api.get(questionsUrl(), { headers: store, ...ok })).status,
          question: (await api.post(questionsUrl(), ask, shopper)).status,
        });

        await setFlags({ reviews: false });
        expect(await status()).toEqual({
          reviews: 404,
          mine: 404,
          review: 404,
          questions: 200,
          question: 201,
        });

        await setFlags({ qna: false });
        expect(await status()).toMatchObject({
          reviews: 200,
          mine: 200,
          questions: 404,
          question: 404,
        });
        // Kept, and staff still see and answer them.
        expect(await reviews.listProductQuestions({})).toHaveLength(2);
        expect((await api.get("/admin/questions", { headers: owner.headers, ...ok })).status).toBe(
          200,
        );

        // A theme saved before the switches existed: both on.
        await setFlags({});
        expect(await status()).toMatchObject({ reviews: 200, questions: 200 });
      });

      it("store: questions and reviews are rate limited per account", async () => {
        const salma = await signUp("01711000107", "Salma", "Khatun");
        const ask = (n: number) =>
          api.post(
            questionsUrl(),
            { question: `Question number ${n} about this camera?` },
            { headers: salma, ...ok },
          );
        for (let n = 1; n <= 5; n++) expect((await ask(n)).status).toBe(201);
        expect((await ask(6)).status).toBe(429);
        expect(await reviews.listProductQuestions({})).toHaveLength(5);
        // Another account is not held back by it.
        const other = await signUp("01711000108", "Nadia", "Islam");
        const fine = await api.post(
          questionsUrl(),
          { question: "Is the power adapter in the box?" },
          { headers: other, ...ok },
        );
        expect(fine.status).toBe(201);
      });

      it("admin: lists and moderation need reviews.moderate; changes are audited", async () => {
        const container = getContainer();
        const review = await reviews.createProductReviews({
          product_id: productId,
          customer_id: "cus_test_a",
          author_name: "Rahim U.",
          rating: 4,
          title: "Good",
          text: "Does what the box says.",
        });
        const question = await reviews.createProductQuestions({
          product_id: productId,
          customer_id: "cus_test_b",
          author_name: "Salma K.",
          question: "How long is the cable?",
        });

        // Warehouse has no reviews.moderate: every route answers 403 and nothing changes.
        const warehouse = await staffUser(container, "warehouse_stock");
        const no = { headers: warehouse.headers, ...ok };
        expect((await api.get("/admin/reviews", no)).status).toBe(403);
        expect((await api.get("/admin/questions", no)).status).toBe(403);
        expect(
          (await api.post(`/admin/reviews/${review.id}`, { status: "approved" }, no)).status,
        ).toBe(403);
        expect(
          (await api.post(`/admin/questions/${question.id}`, { status: "rejected" }, no)).status,
        ).toBe(403);
        expect((await api.get("/admin/reviews", { ...ok })).status).toBe(401);
        expect((await reviews.retrieveProductReview(review.id)).status).toBe("pending");

        // Sales & showroom moderates.
        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };
        const pending = await api.get("/admin/reviews?status=pending", yes);
        expect(pending.status).toBe(200);
        expect(pending.data).toMatchObject({ count: 1, limit: 20, offset: 0 });
        expect(pending.data.reviews[0]).toMatchObject({
          id: review.id,
          author_name: "Rahim U.",
          rating: 4,
          status: "pending",
          product_title: "Bullet camera 5MP",
        });
        expect(pending.data.reviews[0]).not.toHaveProperty("customer_id");
        expect((await api.get("/admin/reviews?status=approved", yes)).data.count).toBe(0);
        expect((await api.get("/admin/reviews?q=bullet", yes)).data.count).toBe(1);
        expect((await api.get("/admin/reviews?q=nothing-like-it", yes)).data.count).toBe(0);
        expect((await api.get("/admin/reviews?status=nope", yes)).status).toBe(400);
        const questions = await api.get("/admin/questions?status=pending&q=cable", yes);
        expect(questions.data.questions[0]).toMatchObject({
          id: question.id,
          author_name: "Salma K.",
          product_title: "Bullet camera 5MP",
        });
        expect(questions.data.questions[0]).not.toHaveProperty("customer_id");

        // Validation.
        const postReview = (body: object, id = review.id) =>
          api.post(`/admin/reviews/${id}`, body, yes);
        expect((await postReview({})).status).toBe(400);
        expect((await postReview({ status: "pending" })).status).toBe(400);
        expect((await postReview({ status: "approved", text: "rewritten" })).status).toBe(400);
        expect((await postReview({ reply: "r".repeat(2001) })).status).toBe(400);
        expect((await postReview({ status: "approved" }, "prev_missing")).status).toBe(404);
        expect(
          (await api.post("/admin/questions/pques_missing", { answer: "x" }, yes)).status,
        ).toBe(404);

        const approved = await postReview({ status: "approved", reply: "Thanks for buying." });
        expect(approved.status).toBe(200);
        expect(approved.data.review).toMatchObject({
          status: "approved",
          reply: "Thanks for buying.",
          text: "Does what the box says.",
        });
        const answered = await api.post(
          `/admin/questions/${question.id}`,
          { status: "published", answer: "Three metres." },
          yes,
        );
        expect(answered.status).toBe(200);
        expect(answered.data.question).toMatchObject({
          status: "published",
          answer: "Three metres.",
        });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const reviewEntries = await audit.listAuditEntries({ entity_id: review.id });
        expect(reviewEntries).toHaveLength(1); // once: the core-write middleware skips the route
        expect(reviewEntries[0]).toMatchObject({
          action: "review.moderate",
          entity_type: "product_review",
          actor_user_id: sales.user.id,
          actor_role: "sales_showroom",
          before: { status: "pending", reply: null },
          after: { status: "approved", reply: "Thanks for buying." },
        });
        const questionEntries = await audit.listAuditEntries({ entity_id: question.id });
        expect(questionEntries).toHaveLength(1);
        expect(questionEntries[0]).toMatchObject({
          action: "question.answer",
          entity_type: "product_question",
          actor_user_id: sales.user.id,
          before: { status: "pending", answer: null },
          after: { status: "published", answer: "Three metres." },
        });
      });

      /** `n` pending reviews of the product, each by another customer. */
      const pendingReviews = (n: number, from = 0) =>
        Promise.all(
          Array.from({ length: n }, (_, k) => k + from).map((i) =>
            reviews.createProductReviews({
              product_id: productId,
              customer_id: `cus_bulk_${i}`,
              author_name: `Buyer ${i}`,
              rating: 5,
              text: `Works well, review number ${i}.`,
            }),
          ),
        );

      it("admin: a name that is an email, phone or id needs customers.view; other names show to all (issue 1736 follow-up)", async () => {
        const container = getContainer();
        const saved = [
          "buyer@example.test U.",
          "01711000130",
          "+880 U.",
          "০১৭১১০০০১৩১",
          "cus_01JABCDEFGHJKMNPQRSTVWXYZ0",
          "Rahim U.",
        ];
        const ids: Record<"reviews" | "questions", Map<string, string>> = {
          reviews: new Map(),
          questions: new Map(),
        };
        for (const [i, author_name] of saved.entries()) {
          const base = { product_id: productId, customer_id: `cus_test_${i}`, author_name };
          const r = await reviews.createProductReviews({ ...base, rating: 5, text: "Works well." });
          const q = await reviews.createProductQuestions({ ...base, question: "Is it in stock?" });
          ids.reviews.set(author_name, r.id);
          ids.questions.set(author_name, q.id);
        }
        const content = await staffUser(container, "content_seo"); // no customers.view
        const sales = await staffUser(container, "sales_showroom"); // has it
        type Row = { id: string; author_name: string | null; author_hidden: boolean };
        // The digits are looked for in the names only: a timestamp or id can hold them by chance.
        const secrets = /@|0171|880|০১৭|cus_/;
        const elsewhere = /@|০১৭|cus_/;

        for (const kind of ["reviews", "questions"] as const) {
          const list = async (headers: Record<string, string>, q = "") => {
            const res = await api.get(`/admin/${kind}${q}`, { headers });
            return { rows: res.data[kind] as Row[], count: res.data.count, json: res.data };
          };
          const row = (rows: Row[], name: string) =>
            rows.find((r) => r.id === ids[kind].get(name))!;
          const seen = await list(sales.headers);
          const hidden = await list(content.headers);
          expect(hidden.count).toBe(saved.length); // the rows stay in the list
          for (const name of saved) {
            const ordinary = name === "Rahim U.";
            expect(row(seen.rows, name)).toMatchObject({
              author_name: name,
              author_hidden: !ordinary,
            });
            expect(row(hidden.rows, name)).toMatchObject({
              author_name: ordinary ? name : null,
              author_hidden: false,
            });
          }
          expect(hidden.rows.map((r) => r.author_name).join()).not.toMatch(secrets);
          expect(JSON.stringify(hidden.json)).not.toMatch(elsewhere);

          // Searching for the hidden text finds nothing, so a count cannot confirm it.
          for (const name of ["buyer@example", "01711000130", "880", "০১৭১১০০০১৩১", "cus_01J"]) {
            const found = await list(content.headers, `?q=${encodeURIComponent(name)}`);
            expect([found.count, found.rows]).toEqual([0, []]);
          }

          // The answer to a moderation follows the same rule.
          const change = kind === "reviews" ? { reply: "Thanks." } : { answer: "Yes." };
          for (const name of saved) {
            const url = `/admin/${kind}/${ids[kind].get(name)}`;
            const field = kind === "reviews" ? "review" : "question";
            const asContent = await api.post(url, change, { headers: content.headers });
            expect(asContent.data[field].author_name).toBe(name === "Rahim U." ? name : null);
            expect(JSON.stringify(asContent.data)).not.toMatch(elsewhere);
            const asSales = await api.post(url, change, { headers: sales.headers });
            expect(asSales.data[field].author_name).toBe(name);
          }
        }
      });

      it("admin (issue 326): bulk approve takes 10 at once, audits each and reports a failure per id", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const rows = await pendingReviews(11);
        const ids = rows.map((r) => r.id);
        const url = "/admin/reviews/bulk/approve";
        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };

        // No permission, no session, bad bodies: nothing is approved.
        const warehouse = await staffUser(container, "warehouse_stock");
        const ten = { ids: ids.slice(0, 10) };
        expect((await api.post(url, ten, { headers: warehouse.headers, ...ok })).status).toBe(403);
        expect((await api.post(url, ten, { ...ok })).status).toBe(401);
        for (const bad of [{}, { ids: [] }, { ids }, { ids: [ids[0], ids[0]] }, { ids: "all" }]) {
          expect((await api.post(url, bad, yes)).status).toBe(400);
        }
        expect(await reviews.listProductReviews({ status: "approved" })).toHaveLength(0);

        const done = await api.post(url, ten, yes);
        expect(done.status).toBe(200);
        expect(done.data.approved).toBe(10);
        expect(done.data.results).toEqual(ten.ids.map((id) => ({ id, ok: true })));
        expect(await reviews.listProductReviews({ status: "approved" })).toHaveLength(10);
        const shown = await api.get(`${reviewsUrl()}?limit=50`, { headers: store });
        expect(shown.data.count).toBe(10);
        expect(shown.data.summary.count).toBe(10);
        // One entry per review, by the staff member who pressed the button.
        for (const id of ten.ids) {
          const entries = await audit.listAuditEntries({ entity_id: id });
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            action: "review.moderate",
            actor_user_id: sales.user.id,
            before: { status: "pending" },
            after: { status: "approved" },
          });
        }

        // One unknown id among good ones: reported for that id, the other is approved.
        const mixed = await api.post(url, { ids: ["prev_missing", ids[10]] }, yes);
        expect(mixed.status).toBe(200);
        expect(mixed.data.approved).toBe(1);
        expect(mixed.data.results).toEqual([
          { id: "prev_missing", ok: false, message: expect.any(String) },
          { id: ids[10], ok: true },
        ]);
        expect((await reviews.retrieveProductReview(ids[10]!)).status).toBe("approved");

        // An audit entry that cannot be written fails that review only, and undoes it.
        const [late] = await pendingReviews(1, 11);
        jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("audit down"));
        const failed = await api.post(url, { ids: [late!.id] }, yes);
        jest.restoreAllMocks();
        expect(failed.data).toMatchObject({ approved: 0, results: [{ id: late!.id, ok: false }] });
        // An error that is not one of our own refusals reaches the screen as a fixed text.
        expect(failed.data.results[0].message).toBe("Not approved");
        expect((await reviews.retrieveProductReview(late!.id)).status).toBe("pending");
      });

      it("admin (issue 326): Hide keeps the item and can be undone, Delete is final; each has its own permission; the store shows neither", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const salma = await signUp("01711000110", "Salma", "Khatun");
        const me = await api.get("/store/customers/me", { headers: salma });
        const customer = me.data.customer as { id: string };
        const review = await reviews.createProductReviews({
          product_id: productId,
          customer_id: customer.id,
          author_name: "Salma K.",
          rating: 4,
          text: "Does what the box says.",
          status: "approved",
        });
        const question = await reviews.createProductQuestions({
          product_id: productId,
          customer_id: customer.id,
          author_name: "Salma K.",
          question: "How long is the cable?",
          answer: "Three metres.",
          answered_at: new Date(),
          status: "published",
        });
        const publicJson = async () => {
          const [r, q] = await Promise.all([
            api.get(reviewsUrl(), { headers: store }),
            api.get(questionsUrl(), { headers: store }),
          ]);
          return { reviews: r.data, questions: q.data, json: JSON.stringify([r.data, q.data]) };
        };
        expect(await publicJson()).toMatchObject({
          reviews: { count: 1, summary: { count: 1, average: 4 } },
          questions: { count: 1 },
        });

        // Sales & showroom moderates (no content.publish): hides, cannot delete.
        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };
        expect((await api.delete(`/admin/reviews/${review.id}`, yes)).status).toBe(403);
        expect((await api.delete(`/admin/questions/${question.id}`, yes)).status).toBe(403);
        const warehouse = await staffUser(container, "warehouse_stock");
        const no = { headers: warehouse.headers, ...ok };
        expect(
          (await api.post(`/admin/reviews/${review.id}`, { status: "hidden" }, no)).status,
        ).toBe(403);
        expect((await api.delete(`/admin/reviews/${review.id}`, no)).status).toBe(403);
        expect((await api.delete(`/admin/reviews/${review.id}`, { ...ok })).status).toBe(401);
        expect((await publicJson()).reviews.count).toBe(1);

        const hidden = await api.post(`/admin/reviews/${review.id}`, { status: "hidden" }, yes);
        expect(hidden.status).toBe(200);
        expect(hidden.data.review.status).toBe("hidden");
        expect(
          (await api.post(`/admin/questions/${question.id}`, { status: "hidden" }, yes)).status,
        ).toBe(200);
        // Off the page, out of the rating, and the word never reaches a shopper.
        const off = await publicJson();
        expect(off.reviews).toMatchObject({
          reviews: [],
          count: 0,
          summary: { count: 0, average: null },
        });
        expect(off.questions).toMatchObject({ questions: [], count: 0 });
        expect(off.json).not.toMatch(/hidden|Does what the box says|How long is the cable/);
        const mine = await api.get(`${reviewsUrl()}/mine`, { headers: salma });
        expect(mine.data.review).toMatchObject({ id: review.id, status: "rejected" });
        expect(JSON.stringify(mine.data)).not.toContain("hidden");
        // Kept for staff, under its own status.
        const kept = await api.get("/admin/reviews?status=hidden", yes);
        expect(kept.data).toMatchObject({ count: 1, reviews: [{ id: review.id }] });
        expect((await api.get("/admin/questions?status=hidden", yes)).data.count).toBe(1);
        expect((await audit.listAuditEntries({ entity_id: review.id }))[0]).toMatchObject({
          action: "review.moderate",
          before: { status: "approved" },
          after: { status: "hidden" },
        });

        // Reversible: shown again.
        expect(
          (await api.post(`/admin/reviews/${review.id}`, { status: "approved" }, yes)).status,
        ).toBe(200);
        expect(
          (await api.post(`/admin/questions/${question.id}`, { status: "published" }, yes)).status,
        ).toBe(200);
        expect(await publicJson()).toMatchObject({
          reviews: { count: 1, summary: { count: 1 } },
          questions: { count: 1 },
        });

        // Content & SEO (reviews.moderate + content.publish) deletes.
        const content = await staffUser(container, "content_seo");
        const del = { headers: content.headers, ...ok };
        expect((await api.delete("/admin/reviews/prev_missing", del)).status).toBe(404);
        const gone = await api.delete(`/admin/reviews/${review.id}`, del);
        expect(gone.status).toBe(200);
        expect(gone.data).toEqual({ id: review.id, deleted: true });
        expect((await api.delete(`/admin/questions/${question.id}`, del)).status).toBe(200);
        const after = await publicJson();
        expect(after.reviews).toMatchObject({ count: 0, summary: { count: 0 } });
        expect(after.questions.count).toBe(0);
        expect((await api.get(`${reviewsUrl()}/mine`, { headers: salma })).data.review).toBeNull();
        // Not in any admin list, and no admin route brings it back.
        expect((await api.get("/admin/reviews", del)).data.count).toBe(0);
        expect((await api.get("/admin/questions", del)).data.count).toBe(0);
        expect(
          (await api.post(`/admin/reviews/${review.id}`, { status: "approved" }, del)).status,
        ).toBe(404);
        expect((await api.delete(`/admin/reviews/${review.id}`, del)).status).toBe(404);
        // Soft-deleted: the row is still in the database.
        expect(
          await reviews.listProductReviews({ id: review.id }, { withDeleted: true }),
        ).toHaveLength(1);
        const entries = await audit.listAuditEntries({ entity_id: review.id });
        expect(entries.map((e) => e.action).sort()).toEqual([
          "review.delete",
          "review.moderate",
          "review.moderate",
        ]);
        expect(entries.find((e) => e.action === "review.delete")).toMatchObject({
          entity_type: "product_review",
          actor_user_id: content.user.id,
          before: { status: "approved" },
          after: { deleted: true },
        });
        expect(await audit.listAuditEntries({ action: "question.delete" })).toHaveLength(1);

        // An audit entry that cannot be written: the delete is undone.
        const [other] = await pendingReviews(1);
        jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("audit down"));
        const failed = await api.delete(`/admin/reviews/${other!.id}`, del);
        jest.restoreAllMocks();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect(await reviews.listProductReviews({ id: other!.id })).toHaveLength(1);
      });

      it("admin + store (issue 326): a blocked customer cannot review or ask again; what they sent stays for staff", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const salma = await signUp("01711000111", "Salma", "Khatun");
        await buy(salma);
        const ask = { question: "Does it work with a Dahua NVR?" };
        const shopper = { headers: salma, ...ok };
        expect((await api.post(reviewsUrl(), good, shopper)).status).toBe(201);
        expect((await api.post(questionsUrl(), ask, shopper)).status).toBe(201);
        const [review] = await reviews.listProductReviews({});
        const [question] = await reviews.listProductQuestions({});

        // Content & SEO moderates but has no customers.view: no block list, no blocking.
        const content = await staffUser(container, "content_seo");
        const no = { headers: content.headers, ...ok };
        const blocksUrl = "/admin/review-blocks";
        expect((await api.get(blocksUrl, no)).status).toBe(403);
        expect((await api.post(blocksUrl, { review_id: review!.id }, no)).status).toBe(403);
        expect((await api.get(blocksUrl, { ...ok })).status).toBe(401);
        expect((await api.post(reviewsUrl(), good, shopper)).status).toBe(200); // still may edit

        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };
        for (const bad of [
          {},
          { customer_id: review!.customer_id },
          { review_id: review!.id, question_id: question!.id },
        ]) {
          expect((await api.post(blocksUrl, bad, yes)).status).toBe(400);
        }
        expect((await api.post(blocksUrl, { review_id: "prev_missing" }, yes)).status).toBe(404);
        const blocked = await api.post(blocksUrl, { question_id: question!.id }, yes);
        expect(blocked.status).toBe(201);
        const blockId = blocked.data.block.id as string;
        // Twice is refused, by either of their items.
        expect((await api.post(blocksUrl, { review_id: review!.id }, yes)).status).toBe(400);

        const list = await api.get(blocksUrl, yes);
        expect(list.data.blocks).toEqual([
          {
            id: blockId,
            customer_id: review!.customer_id,
            customer_name: "Salma Khatun",
            created_at: expect.any(String),
          },
        ]);
        expect(JSON.stringify(list.data)).not.toMatch(/01711000111|example\.test/);

        // New submissions are refused: the same plain answer for both, with no word about a block.
        const refusedReview = await api.post(reviewsUrl(), { ...good, rating: 1 }, shopper);
        const refusedQuestion = await api.post(
          questionsUrl(),
          { question: "Is the power adapter in the box?" },
          shopper,
        );
        expect(refusedReview.status).toBe(400);
        expect(refusedQuestion.status).toBe(400);
        expect(refusedReview.data.message).toBe(refusedQuestion.data.message);
        expect(JSON.stringify([refusedReview.data, refusedQuestion.data])).not.toMatch(
          /block|ban|suspend|staff/i,
        );
        // Their own review reads as before; nothing says "blocked".
        const mine = await api.get(`${reviewsUrl()}/mine`, shopper);
        expect(mine.data).toMatchObject({ can_review: true, review: { status: "pending" } });
        expect(JSON.stringify(mine.data)).not.toMatch(/block/i);

        // What they sent before stays, untouched, for staff to moderate.
        expect(await reviews.listProductReviews({})).toHaveLength(1);
        expect(await reviews.listProductQuestions({})).toHaveLength(1);
        const pending = await api.get("/admin/reviews?status=pending", yes);
        expect(pending.data.reviews[0]).toMatchObject({
          id: review!.id,
          rating: 5,
          status: "pending",
          author_blocked: true,
        });
        expect(pending.data.reviews[0]).not.toHaveProperty("customer_id");
        expect((await api.get("/admin/questions", yes)).data.questions[0]).toMatchObject({
          id: question!.id,
          status: "pending",
          author_blocked: true,
        });
        expect(
          (await api.post(`/admin/reviews/${review!.id}`, { status: "approved" }, yes)).status,
        ).toBe(200);

        // The list comes a page at a time (20 unless asked), newest first, with the whole count.
        await reviews.createReviewBlocks(
          Array.from({ length: 22 }, (_, i) => ({ customer_id: `cus_blocked_${i}` })),
        );
        const first = (await api.get(blocksUrl, yes)).data;
        expect(first).toMatchObject({ count: 23, limit: 20, offset: 0 });
        expect(first.blocks).toHaveLength(20);
        const rest = (await api.get(`${blocksUrl}?limit=20&offset=20`, yes)).data;
        expect(rest).toMatchObject({ count: 23, limit: 20, offset: 20 });
        expect(rest.blocks).toHaveLength(3);
        const seen = [...first.blocks, ...rest.blocks].map((b: { id: string }) => b.id);
        expect(new Set(seen).size).toBe(23);
        expect(seen).toContain(blockId);
        expect((await api.get(`${blocksUrl}?limit=2&offset=22`, yes)).data.blocks).toHaveLength(1);
        for (const bad of ["limit=0", "limit=101", "offset=-1", "limit=x"]) {
          expect((await api.get(`${blocksUrl}?${bad}`, yes)).status).toBe(400);
        }
        await reviews.deleteReviewBlocks(seen.filter((id: string) => id !== blockId));

        // The store API never shows the list or who is on it.
        const pub = await api.get(reviewsUrl(), { headers: store });
        expect(pub.data.count).toBe(1);
        expect(JSON.stringify(pub.data)).not.toMatch(/block|customer_id/i);
        for (const path of ["/store/review-blocks", `/store/review-blocks/${blockId}`]) {
          expect((await api.get(path, { headers: salma, ...ok })).status).toBe(404);
        }

        // Another customer is not affected.
        const nadia = await signUp("01711000112", "Nadia", "Islam");
        expect((await api.post(questionsUrl(), ask, { headers: nadia, ...ok })).status).toBe(201);

        // Unblocking needs the same keys, and lets them write again.
        expect((await api.delete(`${blocksUrl}/${blockId}`, no)).status).toBe(403);
        expect((await api.delete(`${blocksUrl}/rblk_missing`, yes)).status).toBe(404);
        expect((await api.delete(`${blocksUrl}/${blockId}`, yes)).status).toBe(200);
        expect((await api.get(blocksUrl, yes)).data.blocks).toEqual([]);
        expect((await api.post(questionsUrl(), ask, shopper)).status).toBe(201);
        expect((await api.get("/admin/questions", yes)).data.questions[0].author_blocked).toBe(
          false,
        );

        const entries = await audit.listAuditEntries({ entity_id: blockId });
        expect(entries.map((e) => e.action).sort()).toEqual([
          "review_block.create",
          "review_block.delete",
        ]);
        expect(entries.find((e) => e.action === "review_block.create")).toMatchObject({
          entity_type: "review_block",
          actor_user_id: sales.user.id,
          actor_role: "sales_showroom",
          after: { customer_id: review!.customer_id },
        });

        // Two staff block the same customer at the same moment: one block, the other is told
        // "already blocked" (never a 500).
        const both = await Promise.all([
          api.post(blocksUrl, { review_id: review!.id }, yes),
          api.post(blocksUrl, { question_id: question!.id }, yes),
        ]);
        expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
        expect(both.find((r) => r.status === 400)!.data.message).toBe(
          "This customer is already blocked.",
        );
        expect(await reviews.listReviewBlocks({ customer_id: review!.customer_id })).toHaveLength(
          1,
        );
      });

      it("admin + store (issue 327): Answer as, Show in product FAQ and the unanswered count", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [question, other] = await reviews.createProductQuestions([
          {
            product_id: productId,
            customer_id: "cus_test_faq_a",
            author_name: "Salma K.",
            question: "Does it work with a Dahua NVR?",
          },
          {
            product_id: productId,
            customer_id: "cus_test_faq_b",
            author_name: "Nadia I.",
            question: "Is the power adapter in the box?",
          },
        ]);
        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };
        const post = (body: object, id = question!.id) =>
          api.post(`/admin/questions/${id}`, body, yes);
        const unanswered = async () =>
          (await api.get("/admin/questions?status=pending&limit=1", yes)).data.count as number;
        const faq = async () => (await api.get(`${questionsUrl()}?faq=1`, { headers: store })).data;
        const all = async () => (await api.get(questionsUrl(), { headers: store })).data;
        expect(await unanswered()).toBe(2);

        // No permission, bad values.
        const warehouse = await staffUser(container, "warehouse_stock");
        const denied = await api.post(
          `/admin/questions/${question!.id}`,
          { show_in_faq: true },
          { headers: warehouse.headers, ...ok },
        );
        expect(denied.status).toBe(403);
        for (const bad of [
          { answer_as: "someone" },
          { show_in_faq: "yes" },
          { answered_by: "X" },
        ]) {
          expect((await post(bad)).status).toBe(400);
        }
        // The table itself refuses a FAQ mark on a question that is not published with an answer,
        // whatever writes the row (check product_question_faq_published_check).
        for (const bad of [
          { show_in_faq: true },
          { show_in_faq: true, status: "rejected" as const, answer: "No." },
          { show_in_faq: true, status: "hidden" as const, answer: "No." },
          { show_in_faq: true, status: "published" as const },
        ]) {
          await expect(
            reviews.updateProductQuestions({ id: question!.id, ...bad }),
          ).rejects.toThrow();
          await expect(
            reviews.createProductQuestions({
              product_id: productId,
              customer_id: "cus_test_faq_c",
              question: "Is there a wall bracket?",
              ...bad,
            }),
          ).rejects.toThrow();
        }
        expect(await reviews.retrieveProductQuestion(question!.id)).toMatchObject({
          status: "pending",
          show_in_faq: false,
        });
        expect(await reviews.listProductQuestions({})).toHaveLength(2);
        // Only an answered, published question can be in the FAQ.
        expect((await post({ show_in_faq: true })).status).toBe(400);
        expect((await post({ status: "rejected", show_in_faq: true })).status).toBe(400);
        // "Answer as me" needs a name in the profile: the email never stands in for it.
        const nameless = await post({
          status: "published",
          answer: "Yes, over ONVIF.",
          answer_as: "staff",
        });
        expect(nameless.status).toBe(400);
        expect((await reviews.retrieveProductQuestion(question!.id)).status).toBe("pending");

        await container
          .resolve("user")
          // Cleaned as public text is: the control character and the extra spaces go.
          .updateUsers({ id: sales.user.id, first_name: "\u0007Tania ", last_name: " Rahman" });
        const answered = await post({
          status: "published",
          answer: "Yes, over ONVIF.",
          answer_as: "staff",
        });
        expect(answered.status).toBe(200);
        expect(answered.data.question).toMatchObject({
          status: "published",
          answered_by: "Tania Rahman",
          show_in_faq: false,
        });
        expect(await unanswered()).toBe(1);

        // On the product page with the staff name; not in the FAQ until staff say so.
        expect((await all()).questions[0]).toMatchObject({
          answer: "Yes, over ONVIF.",
          answered_by: "Tania Rahman",
        });
        expect(await faq()).toMatchObject({ questions: [], count: 0 });
        expect((await post({ show_in_faq: true })).status).toBe(200);
        const shown = await faq();
        expect(shown.count).toBe(1);
        expect(shown.questions[0]).toEqual({
          id: question!.id,
          question: "Does it work with a Dahua NVR?",
          author: "Salma K.",
          created_at: expect.any(String),
          answer: "Yes, over ONVIF.",
          answered_at: expect.any(String),
          answered_by: "Tania Rahman",
        });
        // Nothing about the staff account, and no internal field, in any store answer.
        const publicJson = JSON.stringify([shown, await all()]);
        expect(publicJson).not.toContain(sales.user.id);
        expect(publicJson).not.toContain(sales.user.email);
        expect(publicJson).not.toMatch(/example\.test|show_in_faq|customer_id|status|user_/);
        expect((await audit.listAuditEntries({ entity_id: question!.id })).at(-1)).toMatchObject({
          action: "question.answer",
          actor_user_id: sales.user.id,
          before: { show_in_faq: false },
          after: { show_in_faq: true, answered_by: "Tania Rahman" },
        });

        // A name goes on with the answer its owner sends, never onto an answer as it stands:
        // "staff" alone is refused, for the answerer and for a colleague alike.
        const ownerYes = { headers: owner.headers, ...ok };
        await container
          .resolve("user")
          .updateUsers({ id: owner.user.id, first_name: "Karim", last_name: "Owner" });
        for (const who of [yes, ownerYes]) {
          const alone = await api.post(
            `/admin/questions/${question!.id}`,
            { answer_as: "staff" },
            who,
          );
          expect(alone.status).toBe(400);
        }
        expect((await faq()).questions[0].answered_by).toBe("Tania Rahman");
        // A colleague who changes the text without a name: it goes out as the shop, not as Tania.
        const edited = await api.post(
          `/admin/questions/${question!.id}`,
          { answer: "Yes, over ONVIF (checked)." },
          ownerYes,
        );
        expect(edited.data.question).toMatchObject({
          answer: "Yes, over ONVIF (checked).",
          answered_by: null,
        });
        // With the text they send, their own name.
        const signed = await api.post(
          `/admin/questions/${question!.id}`,
          { answer: "Yes, over ONVIF.", answer_as: "staff" },
          ownerYes,
        );
        expect(signed.data.question.answered_by).toBe("Karim Owner");
        expect((await faq()).questions[0]).toMatchObject({
          answer: "Yes, over ONVIF.",
          answered_by: "Karim Owner",
        });
        // Staff find the answers shown under a name (to take it off when someone leaves).
        const byName = (await api.get("/admin/questions?q=karim%20owner", yes)).data;
        expect(byName.questions.map((q: { id: string }) => q.id)).toEqual([question!.id]);

        // Answered as the shop: no name in the store answer.
        expect((await post({ answer_as: "shop" })).status).toBe(200);
        expect((await faq()).questions[0].answered_by).toBeNull();

        // A waiting or answered-but-unmarked question is never in the FAQ.
        expect(
          (await post({ status: "published", answer: "Yes, a 12 V adapter." }, other!.id)).status,
        ).toBe(200);
        expect((await all()).count).toBe(2);
        expect((await faq()).count).toBe(1);
        expect(await unanswered()).toBe(0);

        // Hidden: off the page and out of the FAQ; shown again, it is not back in the FAQ by itself.
        expect((await post({ status: "hidden" })).status).toBe(200);
        expect(await faq()).toMatchObject({ questions: [], count: 0 });
        expect((await reviews.retrieveProductQuestion(question!.id)).show_in_faq).toBe(false);
        expect((await post({ status: "published" })).status).toBe(200);
        expect((await faq()).count).toBe(0);
        expect((await post({ show_in_faq: true })).status).toBe(200);
        expect((await faq()).count).toBe(1);
        // Deleted: gone from both.
        const owner2 = { headers: owner.headers, ...ok };
        expect((await api.delete(`/admin/questions/${question!.id}`, owner2)).status).toBe(200);
        expect((await faq()).count).toBe(0);
        expect((await all()).count).toBe(1);
      });

      it("a staff email or id is never the public name: refused when saved, hidden in old rows (issue 1736)", async () => {
        const container = getContainer();
        const sales = await staffUser(container, "sales_showroom");
        const yes = { headers: sales.headers, ...ok };
        const word = "staff.member";
        const email = `${word}@example.test`;
        const ask = (over: object) =>
          reviews.createProductQuestions({
            product_id: productId,
            customer_id: "cus_test_public_name",
            author_name: "Salma K.",
            question: "Does it work with a Dahua NVR?",
            ...over,
          });
        const waiting = await ask({});
        const setName = (first_name: string | null, last_name: string | null) =>
          container
            .resolve("user")
            .updateUsers({ id: sales.user.id, first_name, last_name } as { id: string });
        const names = async () =>
          (await api.get("/admin/questions?limit=1", yes)).data.answer_names as {
            shop: { en: string; bn: string };
            staff: string | null;
          };
        const answer = () =>
          api.post(
            `/admin/questions/${waiting.id}`,
            { status: "published", answer: "Yes, over ONVIF.", answer_as: "staff" },
            yes,
          );

        // The names staff see before they save: the shop's from Settings, and their own or none.
        await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({
            key: "business",
            value: { trading_name: { en: "Example Shop", bn: "উদাহরণ শপ" } },
          });
        expect((await names()).shop).toEqual({ en: "Example Shop", bn: "উদাহরণ শপ" });
        const refused: [string | null, string | null, RegExp][] = [
          [null, null, /Add your name/],
          ["  ", "", /Add your name/],
          [email, null, /cannot be an email/],
          ["Tania", `(${email})`, /cannot be an email/],
          [word, "@example.test", /cannot be an email/],
          [sales.user.id, null, /cannot be an email/],
        ];
        for (const [first, last, reason] of refused) {
          await setName(first, last);
          expect([first, last, (await names()).staff]).toEqual([first, last, null]);
          const res = await answer();
          expect([first, last, res.status]).toEqual([first, last, 400]);
          expect(res.data.message).toMatch(reason);
        }
        expect((await reviews.retrieveProductQuestion(waiting.id)).status).toBe("pending");
        await setName("Tania", "Rahman");
        expect((await names()).staff).toBe("Tania Rahman");

        // Rows saved before the rule: read as the shop on the page, in the FAQ and in admin.
        const old: string[] = [];
        for (const answered_by of [email, `Tania (${email})`, "", sales.user.id]) {
          const row = await ask({
            status: "published",
            answer: "Yes.",
            answered_at: new Date(),
            answered_by,
            show_in_faq: true,
          });
          old.push(row.id);
        }
        for (const query of ["", "?faq=1"]) {
          const { data } = await api.get(`${questionsUrl()}${query}`, { headers: store });
          expect(data.count).toBe(4);
          expect(data.questions.map((q: { answered_by: string | null }) => q.answered_by)).toEqual([
            null,
            null,
            null,
            null,
          ]);
          expect(JSON.stringify(data)).not.toMatch(/@|staff\.member|user_/);
        }
        const listed = (await api.get("/admin/questions?status=published", yes)).data;
        expect(listed.questions.map((q: { answered_by: string | null }) => q.answered_by)).toEqual([
          null,
          null,
          null,
          null,
        ]);
        // The stored data is not changed by reading it.
        expect((await reviews.retrieveProductQuestion(old[0]!)).answered_by).toBe(email);
      });

      it("admin (issue 427): an action on a review or question somebody changed meanwhile is refused, nothing written", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const sales = await staffUser(container, "sales_showroom");
        const mine = { headers: sales.headers, ...ok };
        const theirs = { headers: owner.headers, ...ok };
        const [row] = await pendingReviews(1);
        const url = `/admin/reviews/${row!.id}`;
        const read = async (kind: "reviews" | "questions", id: string) =>
          (await api.get(`/admin/${kind}?limit=50`, theirs)).data[kind].find(
            (r: { id: string }) => r.id === id,
          ) as { updated_at: string; status: string };

        // A colleague hides it; approving from the old list would show it again.
        const seen = await read("reviews", row!.id);
        const hidden = await api.post(
          url,
          { status: "hidden", expected_version: seen.updated_at },
          theirs,
        );
        expect(hidden.status).toBe(200);
        const stale = { status: "approved", expected_version: seen.updated_at };
        const refused = await api.post(url, stale, mine);
        expect(refused.status).toBe(409);
        expect(refused.data.code).toBe("review_changed");
        const gone = await api.delete(
          `${url}?expected_version=${encodeURIComponent(seen.updated_at)}`,
          theirs,
        );
        expect(gone.status).toBe(409);
        const bulk = await api.post(
          "/admin/reviews/bulk/approve",
          { ids: [row!.id], expected_versions: { [row!.id]: seen.updated_at } },
          mine,
        );
        expect(bulk.data).toMatchObject({
          approved: 0,
          results: [{ id: row!.id, ok: false, code: "review_changed" }],
        });
        expect((await reviews.retrieveProductReview(row!.id)).status).toBe("hidden");
        // Only the colleague's change is in the log.
        expect(await audit.listAuditEntries({ entity_id: row!.id })).toHaveLength(1);

        // The answer of a write carries the next version; a version alone is no change.
        const next = hidden.data.review.updated_at as string;
        expect((await read("reviews", row!.id)).updated_at).toBe(next);
        expect((await api.post(url, { expected_version: next }, mine)).status).toBe(400);

        // Two at the same moment with the same version: one is saved.
        const both = await whileHeld(
          "select 1 from product_review where id = ? for update",
          [row!.id],
          () => [
            api.post(url, { status: "approved", expected_version: next }, mine),
            api.post(url, { status: "rejected", expected_version: next }, theirs),
          ],
        );
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);

        // The customer's own edit counts as a change too: nobody approves text they did not read.
        const before = await read("reviews", row!.id);
        await reviews.updateProductReviews({
          id: row!.id,
          text: "Edited: see my site.",
          status: "pending",
        });
        const unread = { status: "approved", expected_version: before.updated_at };
        expect((await api.post(url, unread, mine)).status).toBe(409);

        // The same for a question: a colleague's answer is not replaced, a delete not done unseen.
        const q = await reviews.createProductQuestions({
          product_id: productId,
          customer_id: "cus_test_q",
          question: "Does it record sound as well?",
        });
        const asked = await read("questions", q.id);
        const answer = (text: string, version: string) => ({
          status: "published",
          answer: text,
          expected_version: version,
        });
        const qUrl = `/admin/questions/${q.id}`;
        expect((await api.post(qUrl, answer("Yes.", asked.updated_at), theirs)).status).toBe(200);
        const late = await api.post(qUrl, answer("No.", asked.updated_at), mine);
        expect([late.status, late.data.code]).toEqual([409, "review_changed"]);
        const old = `${qUrl}?expected_version=${encodeURIComponent(asked.updated_at)}`;
        expect((await api.delete(old, theirs)).status).toBe(409);
        expect((await api.delete(`${qUrl}?expected_version=`, theirs)).status).toBe(400);
        expect((await reviews.retrieveProductQuestion(q.id)).answer).toBe("Yes.");
        const now = await read("questions", q.id);
        const fresh = `${qUrl}?expected_version=${encodeURIComponent(now.updated_at)}`;
        expect((await api.delete(fresh, theirs)).status).toBe(200);
      });

      it("admin: when the audit entry cannot be written, the moderation is undone", async () => {
        const container = getContainer();
        const review = await reviews.createProductReviews({
          product_id: productId,
          customer_id: "cus_test_c",
          rating: 1,
          text: "Arrived with a cracked dome.",
        });
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        jest.spyOn(audit, "createAuditEntries").mockRejectedValue(new Error("audit down"));
        const res = await api.post(
          `/admin/reviews/${review.id}`,
          { status: "rejected" },
          { headers: owner.headers, ...ok },
        );
        jest.restoreAllMocks();
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect((await reviews.retrieveProductReview(review.id)).status).toBe("pending");
      });
    });
  },
});
