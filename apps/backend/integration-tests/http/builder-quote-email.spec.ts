import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { formatPrice } from "../../src/lib/email/format";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";

jest.setTimeout(240 * 1000);

// "Email me this quote" (issue 603; owner, 23 Dec 2026: signed-in customers only, to their own
// account email, the route takes no address). Brevo is mocked; the builder is on for this backend
// only, as in builder-quote.spec.ts.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true, installation: true } };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const ROUTE = "/store/builder/cctv/quote/email";
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder quote by email (issue 603)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await seedBuilderCatalogue(container, seeded.salesChannelId);
        await configureEmail(container);
        brevo = mockBrevo();
      });
      afterEach(() => jest.restoreAllMocks());

      const word = ["quote", "mail", "603"].join("-");
      async function signUp(phone: string, email?: string) {
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post("/store/customers", email ? { email } : {}, {
          headers: { ...store, authorization: `Bearer ${data.token as string}` },
        });
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        return { ...store, authorization: `Bearer ${login.data.token as string}` };
      }

      it.each(["en", "bn"] as const)(
        "%s: the PDF goes to the account's own email; its total is the screen's",
        async (locale) => {
          const me = await signUp("01711060301", "buyer603@example.test");
          const screen = await api.post("/store/builder/cctv/evaluate", request, {
            headers: store,
            ...ok,
          });
          expect(screen.data.status).toBe("ok");
          const res = await api.post(ROUTE, { request, locale }, { headers: me, ...ok });
          expect(res.status).toBe(200);
          expect(res.data).toEqual({ sent_to: "b…@e…" });
          expect(brevo.sent).toHaveLength(1);
          const mail = brevo.sent[0]!;
          expect(mail.to).toBe("buyer603@example.test");
          expect(mail.attachment).toHaveLength(1);
          expect(mail.attachment![0]!.name).toMatch(/\.pdf$/);
          expect(
            Buffer.from(mail.attachment![0]!.content, "base64").subarray(0, 5).toString(),
          ).toBe("%PDF-");
          const total = locale === "bn" ? "মোট" : "Total";
          expect(mail.text).toContain(`${total}: ${formatPrice(screen.data.totals.total)}`);
        },
      );

      it("a guest gets 401 and nothing is sent", async () => {
        const res = await api.post(ROUTE, { request, locale: "en" }, { headers: store, ...ok });
        expect(res.status).toBe(401);
        expect(brevo.sent).toHaveLength(0);
      });

      it("an address, a name or prices in the body are refused (400)", async () => {
        const me = await signUp("01711060302", "strict603@example.test");
        for (const extra of [
          { to: "someone@example.test" },
          { email: "someone@example.test" },
          { label: { en: "FREE", bn: "x" } },
        ]) {
          const res = await api.post(
            ROUTE,
            { request, locale: "en", ...extra },
            { headers: me, ...ok },
          );
          expect(res.status).toBe(400);
        }
        expect((await api.post(ROUTE, { locale: "en" }, { headers: me, ...ok })).status).toBe(400);
        expect(brevo.sent).toHaveLength(0);
      });

      it("an account without an email: 409 no_email", async () => {
        const me = await signUp("01711060303");
        const res = await api.post(ROUTE, { request, locale: "en" }, { headers: me, ...ok });
        expect(res.status).toBe(409);
        expect(res.data.code).toBe("no_email");
      });

      it("at most 5 emails per customer an hour (429 after)", async () => {
        const me = await signUp("01711060304", "limit603@example.test");
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) {
          statuses.push(
            (await api.post(ROUTE, { request, locale: "en" }, { headers: me, ...ok })).status,
          );
        }
        expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
        expect(brevo.sent).toHaveLength(5);
      });

      it("the builder switched off: 404", async () => {
        const me = await signUp("01711060305", "off603@example.test");
        await setPackageBuilderSwitch(getContainer(), false);
        const res = await api.post(ROUTE, { request, locale: "en" }, { headers: me, ...ok });
        expect(res.status).toBe(404);
        expect(brevo.sent).toHaveLength(0);
      });
    });
  },
});
