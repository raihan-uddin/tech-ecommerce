import { createHmac, randomBytes, randomUUID } from "node:crypto";
import net from "node:net";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import Redis from "ioredis";
import { ALREADY_WORKING } from "../../src/lib/plain-path";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { SIGN_IN_UNAVAILABLE } from "../../src/lib/sign-in-redis";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

/**
 * The Redis modules production runs, and what happens while Redis is away. The app reaches Redis
 * through a small TCP proxy that a test can cut and restore. Needs a real Redis (CI's service
 * container; locally REDIS_URL=redis://localhost:6379); uses database 14, which nothing else uses.
 */
jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const url = process.env.TEST_REDIS_URL;
const target = new URL(url ?? "redis://localhost:6379");
target.pathname = "/14";
const PROXY_PORT = 20_000 + (process.pid % 20_000);
const proxied = new URL(target);
proxied.hostname = "127.0.0.1";
proxied.port = String(PROXY_PORT);

const sockets = new Set<net.Socket>();
let proxy: net.Server | undefined;
const redisUp = () =>
  new Promise<void>((resolve) => {
    proxy = net.createServer((from) => {
      const to = net.connect(Number(target.port || 6379), target.hostname);
      for (const s of [from, to]) {
        sockets.add(s);
        s.on("error", () => undefined);
        s.on("close", () => (sockets.delete(s), from.destroy(), to.destroy()));
      }
      from.pipe(to).pipe(from);
    });
    proxy.listen(PROXY_PORT, "127.0.0.1", resolve);
  });
const redisDown = async () => {
  const closed = new Promise((r) => (proxy ? proxy.close(r) : r(null)));
  proxy = undefined;
  for (const s of sockets) s.destroy();
  await closed;
};

/** The code an authenticator app shows for a base32 secret (RFC 6238: SHA-1, 30 s, 6 digits). */
function totp(secret: string, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "")]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[19]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

if (!url) {
  describe.skip("Redis outage (needs Redis)", () => {
    it("skipped", () => undefined);
  });
} else {
  // Read when the runner loads medusa-config.ts (its `env` option is applied after that).
  const ENV = {
    REDIS_URL: proxied.toString(),
    AUTH_MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
    STOREFRONT_URL: "https://shop.example.test",
  };
  const previous = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  const redis = new Redis(target.toString(), { lazyConnect: true });

  beforeAll(async () => {
    await redis.flushdb();
    await redisUp();
  });
  medusaIntegrationTestRunner({
    testSuite: ({ api, getContainer }) => {
      describe("with Medusa's Redis modules", () => {
        let container: MedusaContainer;
        let seeded: Awaited<ReturnType<typeof seedStore>>;
        const any = { validateStatus: () => true };
        const post = (path: string, body: object = {}, headers: object = {}) =>
          api.post(path, body, { ...any, headers });
        const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

        afterEach(async () => {
          if (!proxy) await redisUp();
          await ready();
        });
        beforeEach(async () => {
          await redis.flushdb();
          container = getContainer();
          resetRateLimits();
          seeded = await seedStore(container, client!);
          await seedRoles(container);
        });

        const ready = async () => {
          for (let i = 0; i < 100; i++) {
            if ((await api.get("/ready", any)).status === 200) return;
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error("Redis did not come back");
        };

        /** A staff account that signs in with a password. */
        async function staffLogin() {
          const login = { email: "owner@example.test", password: randomUUID() };
          const user = await container.resolve(Modules.USER).createUsers({ email: login.email });
          await container
            .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
            .setUserRole(user.id, "owner");
          const auth = container.resolve(Modules.AUTH);
          const { authIdentity } = await auth.register("emailpass", { body: login } as never);
          await auth.updateAuthIdentities({
            id: authIdentity!.id,
            app_metadata: { user_id: user.id },
          });
          const signIn = () => post("/auth/user/emailpass", login);
          return { signIn };
        }

        /** A cart with one product, delivery and cash on delivery chosen: one step from an order. */
        async function readyCart() {
          const {
            result: [product],
          } = await createProductsWorkflow(container).run({
            input: {
              products: [
                {
                  title: "Test camera",
                  status: ProductStatus.PUBLISHED,
                  options: [{ title: "Default", values: ["Default"] }],
                  sales_channels: [{ id: seeded.salesChannelId }],
                  variants: [
                    {
                      title: "Default",
                      options: { Default: "Default" },
                      manage_inventory: false,
                      prices: [{ currency_code: "bdt", amount: 5000 }],
                    },
                  ],
                },
              ],
            },
          });
          const headers = { "x-publishable-api-key": seeded.publishableKey };
          const store = async (path: string, body: object = {}) => {
            const res = await post(path, body, headers);
            expect([path, res.status]).toEqual([path, 200]);
            return res.data;
          };
          const { cart } = await store("/store/carts", {
            region_id: seeded.regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: product!.variants[0]!.id, quantity: 1 }],
          });
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await store(`/store/carts/${cart.id}/shipping-methods`, {
            option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id,
          });
          const { payment_collection } = await store("/store/payment-collections", {
            cart_id: cart.id,
          });
          await store(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
            provider_id: COD_PROVIDER,
          });
          return {
            id: cart.id as string,
            product: product!,
            headers,
            complete: () => post(`/store/carts/${cart.id}/complete`, {}, headers),
          };
        }

        it("order lock taken: staff are told to try again, and nothing is written", async () => {
          const cart = await readyCart();
          const placed = await cart.complete();
          const orderId = placed.data.order.id as string;
          const staff = await staffUser(container, "order_manager");
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: ["items.id"],
            filters: { id: orderId },
          });
          const items = [
            { id: (data[0] as never as { items: { id: string }[] }).items[0]!.id, quantity: 1 },
          ];
          const fulfil = () =>
            post(`/admin/orders/${orderId}/fulfillments`, { items }, staff.headers);

          // Medusa's own lock on the order (a refund holds it, for example): staff get the general
          // text for a conflict (issue 2031).
          const locking = container.resolve(Modules.LOCKING);
          await locking.acquire(orderId, { ownerId: "someone-else", expire: 60 });
          const busy = await fulfil();
          expect([busy.status, busy.data.code, busy.data.message]).toEqual([
            409,
            "invalid_state_error",
            ALREADY_WORKING,
          ]);
          await locking.release(orderId, { ownerId: "someone-else" });
          expect(await container.resolve(Modules.FULFILLMENT).listFulfillments({})).toHaveLength(0);
          expect((await fulfil()).status).toBe(200);
        });

        it("two-step sign-in: refused with a clear message while Redis is down, and an open sign-in survives it", async () => {
          const { signIn } = await staffLogin();
          const first = bearer((await signIn()).data.token);
          const factor = await post("/auth/mfa/factors", { provider: "totp" }, first);
          expect(factor.status).toBe(200);
          const secret = JSON.stringify(factor.data).match(/secret=([A-Z2-7]+)/)![1]!;
          const enrolled = await post(
            `/auth/mfa/factors/${factor.data.mfa_factor.id}/verify`,
            { code: totp(secret) },
            first,
          );
          expect(enrolled.status).toBe(200);

          const started = await signIn();
          expect(started.data.mfa_required).toBe(true);
          const challenge = started.data.mfa_challenge;
          const half = bearer(started.data.token); // signs in only together with the code
          // Kept under our own prefix, and never without an end.
          const keys = await redis.keys("medusa-cache:*");
          expect(keys.length).toBeGreaterThan(0);
          for (const key of keys) {
            const ttl = await redis.ttl(key);
            expect(ttl).toBeGreaterThan(0);
            expect(ttl).toBeLessThanOrEqual(1200);
          }

          await redisDown();
          const next = totp(secret, Date.now() + 30_000); // one code per 30 s, the first is used
          const verify = () =>
            post(
              `/auth/mfa/challenges/${challenge.id}/verify`,
              { method: "totp", code: next },
              half,
            );
          for (const res of [
            await signIn(),
            await verify(),
            await post("/auth/session", {}, first),
            await api.delete(`/auth/mfa/factors/${factor.data.mfa_factor.id}`, {
              ...any,
              headers: first,
            }),
          ]) {
            expect([res.status, res.data.message]).toEqual([503, SIGN_IN_UNAVAILABLE]);
          }
          const google = () => api.get("/auth/customer/google", any);
          expect([(await google()).status, (await google()).data.message]).toEqual([
            503,
            SIGN_IN_UNAVAILABLE,
          ]);
          expect((await post("/auth/customer/google/callback")).status).toBe(503);

          // Redis is back with its data (it writes to disk): the same sign-in is finished, also
          // while the cache's own connection, which forgets everything until then, comes back last.
          await redisUp();
          await ready();
          const { providerService } = container.resolve(Modules.CACHING) as never as {
            providerService: { retrieveProvider: (id: string) => { redisClient: Redis } };
          };
          const cache = providerService.retrieveProvider("caching-redis").redisClient;
          cache.options.retryStrategy = () => 1500;
          cache.disconnect(true);
          const done = await verify();
          expect([done.status, typeof done.data.token]).toEqual([200, "string"]);
          const start = await google();
          expect([start.status, start.data.location]).toEqual([
            200,
            expect.stringContaining("accounts.google.com"),
          ]);
        });

        it("shop pages are served while Redis is down, and an order waits out a short restart", async () => {
          const cart = await readyCart();
          await redisDown();
          for (const path of [
            `/store/products/${cart.product.id}`,
            "/store/products?limit=2",
            "/store/product-categories",
            `/store/carts/${cart.id}`,
          ]) {
            const res = await api.get(path, { ...any, headers: cart.headers });
            expect([path, res.status]).toEqual([path, 200]);
          }

          const placing = cart.complete();
          await new Promise((r) => setTimeout(r, 3000));
          await redisUp();
          const placed = await placing;
          expect([placed.status, placed.data.type]).toEqual([200, "order"]);
          expect(await container.resolve(Modules.ORDER).listOrders({})).toHaveLength(1);
        });
      });
    },
  });

  // After the runner's own: the app shuts down while Redis is still there.
  afterAll(async () => {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await redis.flushdb();
    redis.disconnect();
    await redisDown();
  });
}
