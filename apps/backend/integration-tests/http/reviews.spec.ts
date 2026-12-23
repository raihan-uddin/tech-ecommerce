import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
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
