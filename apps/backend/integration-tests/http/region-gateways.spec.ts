import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart } from "../helpers/gateway-cart";
import { mockNagad, NAGAD_KEYS } from "../helpers/nagad-mock";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2174: an online gateway stays in its region, so that a started payment can still become an
// order. Staff switch it off instead. Mock gateways on this machine; the keys are fakes.

type Cart = Awaited<ReturnType<typeof gatewayCart>>;
type Gateway = {
  close: () => Promise<unknown>;
  /** What the customer does on the gateway's page. */
  pay: (cart: Cart) => Promise<void>;
};

const GATEWAYS: [string, string, Record<string, string>, () => Promise<Gateway>][] = [
  [
    "bKash",
    "bkash",
    BKASH_KEYS,
    async () => {
      const bk = await mockBkash();
      const pay = async () => void (bk.only().payment.approved = true);
      return { close: () => bk.close(), pay };
    },
  ],
  [
    "Nagad",
    "nagad",
    NAGAD_KEYS,
    async () => {
      const nagad = await mockNagad();
      const pay = async () => void (nagad.only().order.status = "Success");
      return { close: () => nagad.close(), pay };
    },
  ],
  [
    "SSLCOMMERZ",
    "sslcommerz",
    SSL_KEYS,
    async () => {
      const ssl = await mockSslcommerz();
      const pay = async (cart: Cart) => {
        const { ref } = (await cart.session()).data;
        ssl.attempt(ref as string, { status: "VALID", amount: cart.total });
      };
      return { close: () => ssl.close(), pay };
    },
  ],
];

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online gateways stay in their region (issue 2174)", () => {
      let container: MedusaContainer;
      let owner: { headers: { authorization: string }; validateStatus: () => boolean };
      let region: string;
      let open: Gateway | undefined;

      beforeEach(async () => {
        container = getContainer();
        resetBkashTokens();
        resetRateLimits();
        await seedRoles(container);
        const { headers } = await staffUser(container, "owner");
        owner = { headers, validateStatus: () => true };
        region = (await seedStore(container, loadAllClients()[0]!)).regionId;
      });
      afterEach(async () => {
        await open?.close();
        open = undefined;
        jest.restoreAllMocks();
      });

      const save = async (slug: string, values: Record<string, string>) => {
        const res = await api.post(`/admin/integrations/${slug}`, { values }, owner);
        expect(res.status).toBe(200);
      };
      const inRegion = async () => {
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "region",
          fields: ["payment_providers.id"],
          filters: { id: region },
        });
        const [found] = data as { payment_providers?: ({ id: string } | null)[] }[];
        return (found?.payment_providers ?? []).map((p) => p!.id).sort();
      };
      const change = (body: object) => api.post(`/admin/regions/${region}`, body, owner);

      it.each(GATEWAYS)(
        "%s: not removed and not deleted; switched off, a started payment still becomes an order",
        async (name, slug, keys, mock) => {
          open = await mock();
          const provider = `pp_${slug}_default`;
          await save(slug, { enabled: "on", mode: "sandbox", ...keys });
          const before = await inRegion();
          expect(before).toContain(provider);
          const cart = await gatewayCart(api, container);
          expect((await cart.startPayment(provider)).status).toBe(200);

          const without = { payment_providers: before.filter((id) => id !== provider) };
          for (const res of [
            await change(without),
            await api.delete(`/admin/regions/${region}`, owner),
          ]) {
            expect([res.status, res.data.message]).toEqual([
              400,
              expect.stringMatching(
                new RegExp(`^Nothing was changed: ${name} must stay .* / .*${name}`),
              ),
            ]);
          }
          expect(await inRegion()).toEqual(before);

          await save(slug, { enabled: "off" });
          expect(await cart.methods()).toEqual(["cod"]);
          // Switched off it stays as well: the payment is still open.
          expect((await change(without)).status).toBe(400);
          await open.pay(cart);
          expect((await cart.complete()).type).toBe("order");
        },
      );

      it("everything else about a region is saved as before", async () => {
        open = await GATEWAYS[0]![3]();
        await save("bkash", { enabled: "on", mode: "sandbox", ...BKASH_KEYS });
        const before = await inRegion();
        expect((await change({ name: "Bangladesh 2" })).data.region.name).toBe("Bangladesh 2");
        expect(await inRegion()).toEqual(before);

        const noCash = before.filter((id) => id !== COD_PROVIDER);
        expect(noCash).toHaveLength(before.length - 1);
        expect((await change({ payment_providers: noCash })).status).toBe(200);
        expect(await inRegion()).toEqual(noCash);
        expect((await change({ payment_providers: before })).status).toBe(200);
        expect(await inRegion()).toEqual(before);
      });

      it("a region without an online gateway can be deleted", async () => {
        expect((await api.delete(`/admin/regions/${region}`, owner)).status).toBe(200);
      });

      it("staff without the permission are refused as such", async () => {
        const { headers } = await staffUser(container, "writer");
        const res = await api.delete(`/admin/regions/${region}`, { ...owner, headers });
        expect(res.status).toBe(403);
      });

      it("removed before this rule: added again, the paid cart becomes an order", async () => {
        open = await GATEWAYS[1]![3]();
        await save("nagad", { enabled: "on", mode: "sandbox", ...NAGAD_KEYS });
        const before = await inRegion();
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment("pp_nagad_default")).status).toBe(200);
        await container.resolve(ContainerRegistrationKeys.LINK).dismiss({
          [Modules.REGION]: { region_id: region },
          [Modules.PAYMENT]: { payment_provider_id: "pp_nagad_default" },
        });
        await open.pay(cart);
        expect((await cart.complete()).type).toBe("refused");

        expect((await change({ payment_providers: before })).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
      });
    });
  },
});
