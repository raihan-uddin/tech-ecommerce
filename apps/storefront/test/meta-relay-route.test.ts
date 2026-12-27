import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metaEvent, relayBody } from "../src/lib/meta-pixel.ts";
import { site } from "../src/lib/site.ts";

// POST /api/meta/events (issue 558): the exact body the backend's strict schema (MetaEventBody in
// apps/backend/src/lib/meta-capi.ts) takes. The backend call is recorded, nothing is requested.

const HOST = site.domains[0]!;
let settings: object | null;
let jar: Record<string, string>;
/** Does the backend answer when the order is read? */
let read = true;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar[n] ? { value: jar[n] } : undefined) }),
}));
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings: async () => settings }));
vi.mock("../src/lib/order.ts", () => ({
  getPlacedOrder: async () => ({ order: read ? { id: "order_01ABC", display_id: 1042 } : null }),
}));
const { POST } = await import("../src/app/api/meta/events/route.ts");

let sent: Record<string, unknown>[];
beforeEach(() => {
  sent = [];
  jar = {};
  read = true;
  settings = { analytics: { meta_pixel_id: "123456789012345", meta_server_events: true } };
  vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const event = (name: string, params: object) => metaEvent(name, { ...params }, () => "abc-12345")!;
const ADD = event("add_to_cart", { value: 6900, items: [{ item_id: "prod_1", quantity: 2 }] });
const post = async (body: unknown, host = HOST) => {
  const json = JSON.stringify(body);
  const res = await POST(
    new Request(`https://${host}/api/meta/events`, {
      method: "POST",
      body: json,
      headers: {
        host,
        origin: `https://${host}`,
        "content-length": String(json.length),
        "user-agent": "test",
      },
    }),
  );
  expect(res.status).toBe(204);
};

describe("the Meta relay", () => {
  it("add to cart: consent, the browser's event id, the clean page and the pixel's cookies", async () => {
    jar = { _fbp: "fb.1.1700000000000.123", _fbc: "forged" };
    await post(relayBody(ADD, "/hikvision-2mp"));
    expect(sent).toEqual([
      {
        consent: "granted",
        event_name: "AddToCart",
        event_id: ADD.eventId,
        event_source_url: expect.stringMatching(/^https?:\/\/[^/]+\/hikvision-2mp$/),
        user_agent: "test",
        fbp: "fb.1.1700000000000.123",
        value: 6900,
        contents: [{ id: "prod_1", quantity: 2 }],
      },
    ]);
  });

  it("purchase: the order from the cookie, and no amounts; another order's id is dropped", async () => {
    read = false;
    await post(relayBody(event("purchase", { transaction_id: "1042" }), "/order-confirmed"));
    expect(sent).toEqual([]);
    read = true;
    await post(
      relayBody(event("purchase", { transaction_id: "1042", value: 1 }), "/order-confirmed"),
    );
    await post(
      relayBody(event("purchase", { transaction_id: "1043", value: 1 }), "/order-confirmed"),
    );
    expect(sent).toEqual([
      {
        consent: "granted",
        event_name: "Purchase",
        event_id: "purchase.1042",
        event_source_url: expect.stringMatching(/\/order-confirmed$/),
        user_agent: "test",
        order_id: "order_01ABC",
      },
    ]);
  });

  it("nothing without consent, a saved token, the production host or a clean page", async () => {
    const body = relayBody(ADD, "/x")!;
    await post({ ...body, consent: "denied" });
    await post(body, `staging.${HOST}`);
    await post({ ...body, path: "/account/login" });
    settings = { analytics: { meta_pixel_id: "123456789012345", meta_server_events: false } };
    await post(body);
    settings = { analytics: { meta_pixel_id: null } };
    await post(body);
    expect(sent).toEqual([]);
  });
});
