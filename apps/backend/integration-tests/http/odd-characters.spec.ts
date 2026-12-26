import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { UNREADABLE_TEXT } from "../../src/lib/plain-path";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const SOME = randomUUID();
const NUL = "\0";
const HALVES = ["\ud800", "\udc00"]; // half of a character pair, alone

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("odd characters in a public form get a plain answer", () => {
      it("never a server error, never a word of a database statement", async () => {
        resetRateLimits();
        const seeded = await seedStore(getContainer(), client!);
        await seedRoles(getContainer());
        const headers = { "x-publishable-api-key": seeded.publishableKey };
        const email = `a${NUL}b@shop.test`;
        const text = `odd${NUL}text`;
        const phone = "01712345678";
        const cart = await api.post("/store/carts", {}, { headers, ...ok });
        expect(cart.status).toBe(200);
        const cartId = cart.data.cart.id as string;

        const posts: [string, object][] = [
          ["/auth/user/emailpass", { email, password: SOME }],
          ["/auth/user/emailpass/register", { email, password: SOME }],
          ["/auth/user/emailpass/reset-password", { identifier: email }],
          ["/auth/customer/phonepass", { identifier: email, password: SOME }],
          ["/auth/customer/phonepass/register", { phone: text, password: SOME }],
          ["/auth/customer/phonepass/reset-password", { identifier: email }],
          ["/store/contact", { name: text, phone, message: `Hello ${text}` }],
          ["/store/demand/alerts", { variant_id: text, email: "a@shop.test" }],
          ["/store/demand/requests", { product_text: text, name: text, phone }],
          ["/store/not-found", { path: `/${text}` }],
          ["/store/email-opt-out", { token: text }],
          ["/store/carts", { email }],
          [`/store/carts/${cartId}`, { email }],
          [`/store/carts/${cartId}`, { metadata: { note: text } }],
          [`/store/carts/${cartId}`, { shipping_address: { first_name: text } }],
          [`/store/carts/${cartId}/line-items`, { variant_id: text, quantity: 1 }],
          [`/store/carts/${cartId}/promotions`, { promo_codes: [text] }],
        ];
        const gets = ["products?q=", "products?handle=", "categories?handle=", "orders?id="].map(
          (q) => `/store/${q}odd%00text`,
        );
        const answers = [
          ...(await Promise.all(gets.map(async (g) => [g, await api.get(g, { headers, ...ok })]))),
        ] as [string, { status: number; data: unknown }][];
        for (const [path, body] of posts) {
          answers.push([path, await api.post(path, body, { headers, ...ok })]);
        }

        const owner = await staffUser(getContainer(), "owner");
        const customer = await newCustomer(api, headers, "odd@shop.test");
        for (const half of HALVES) {
          const odd = `odd${half}text`;
          const metadata = { note: odd };
          for (const [path, body, as] of [
            [`/store/carts/${cartId}`, { metadata }, headers],
            [`/store/carts/${cartId}`, { shipping_address: { metadata } }, headers],
            ["/store/customers/me", { metadata }, customer.headers],
            [
              "/admin/products",
              { title: "Odd", options: [{ title: "Size", values: ["S"] }], metadata },
              owner.headers,
            ],
            ["/admin/brands", { name: odd, handle: "odd-text" }, owner.headers],
          ] as [string, object, object][]) {
            const answer = await api.post(path, body, { headers: as, ...ok });
            expect([path, answer.status, answer.data]).toEqual([
              path,
              400,
              { type: "invalid_data", message: UNREADABLE_TEXT },
            ]);
          }
        }
        const bad = answers.filter(
          ([path, r]) =>
            // The contact form has its own answer when a message cannot be saved.
            (r.status >= 500 && !(path === "/store/contact" && r.status === 503)) ||
            /select\s|insert into|update\s.*set|byte sequence|escape sequence/i.test(
              JSON.stringify(r.data),
            ),
        );
        expect(bad.map(([path, r]) => [path, r.status, r.data])).toEqual([]);
      });
    });
  },
});
