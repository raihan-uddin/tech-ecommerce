import { createHash } from "node:crypto";
import {
  META_GRAPH_VERSION,
  MetaEventBody,
  metaConfig,
  metaEmail,
  metaPhone,
  metaServerEvent,
  purchaseEventId,
  sendMetaEvents,
} from "../meta-capi";

// Meta Conversions API (issue 558). No request leaves the test: `fetch` is a fake, and the
// answers are the shapes in Meta's documents. Test data only (example.test, 017… numbers).

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const base = {
  event_id: "AddToCart.1b9d6bcd-bbfd",
  event_source_url: "https://shop.example.test/hikvision-ds-2cd1023",
  user_agent: "Mozilla/5.0 (test)",
};
const cart = {
  ...base,
  event_name: "AddToCart" as const,
  value: 4500,
  contents: [{ id: "prod_01TEST", quantity: 2 }],
};

describe("what the storefront may send", () => {
  it("accepts the four intent events and nothing else", () => {
    expect(MetaEventBody.safeParse(cart).success).toBe(true);
    expect(MetaEventBody.safeParse({ ...base, event_name: "Lead" }).success).toBe(true);
    expect(
      MetaEventBody.safeParse({ ...base, event_name: "Purchase", order_id: "order_01TEST" })
        .success,
    ).toBe(true);
    for (const event_name of ["PageView", "ViewContent", "Search", "purchase", ""]) {
      expect(MetaEventBody.safeParse({ ...base, event_name }).success).toBe(false);
    }
  });

  it("refuses a purchase without an order, unknown fields and personal data fields", () => {
    expect(MetaEventBody.safeParse({ ...base, event_name: "Purchase" }).success).toBe(false);
    expect(MetaEventBody.safeParse({ ...cart, order_id: "order_01TEST" }).success).toBe(false);
    for (const extra of [{ email: "a@example.test" }, { em: "x" }, { phone: "01700000000" }]) {
      expect(MetaEventBody.safeParse({ ...cart, ...extra }).success).toBe(false);
    }
  });

  it("refuses values that are not what they claim to be", () => {
    const bad = [
      { event_id: "short" },
      { event_id: "has space in the id" },
      { event_source_url: "javascript:alert(1)" },
      { event_source_url: "not a url" },
      { user_agent: "" },
      { fbp: "fb.1.1596403881668" },
      { fbc: "<script>" },
      { value: -1 },
      { value: Number.NaN },
      { contents: [{ id: "prod_01TEST", quantity: 0 }] },
      { contents: [{ id: "a b", quantity: 1 }] },
    ];
    for (const change of bad) {
      expect(MetaEventBody.safeParse({ ...cart, ...change }).success).toBe(false);
    }
    expect(
      MetaEventBody.safeParse({
        ...cart,
        fbp: "fb.1.1596403881668.1116446470",
        fbc: "fb.1.1554763741205.IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYXQvwjNwB_qa2ofrHyiLjcbCRxTDMgk",
      }).success,
    ).toBe(true);
  });
});

describe("normalising before the hash (Meta's rules)", () => {
  it("email: trimmed and lower case; stand-in and broken addresses are dropped", () => {
    expect(metaEmail("  Shopper@Example.TEST ")).toBe("shopper@example.test");
    for (const none of [null, undefined, "", "erased@erased.invalid", "no-at-sign", "a@b"]) {
      expect(metaEmail(none)).toBeNull();
    }
  });

  it("phone: digits with the country code and no leading zero; only Bangladesh mobiles", () => {
    for (const raw of ["01712345678", "+880 1712-345678", "8801712345678", "০১৭১২৩৪৫৬৭৮"]) {
      expect(metaPhone(raw)).toBe("8801712345678");
    }
    for (const none of [null, undefined, "", "12345", "0211234567"]) {
      expect(metaPhone(none)).toBeNull();
    }
  });
});

describe("the event sent to Meta", () => {
  it("an add to cart carries the product, the value and the browser, never an email or phone", () => {
    const event = metaServerEvent(
      { ...cart, fbp: "fb.1.1596403881668.1116446470" },
      // Even if a caller passed contact details by mistake, only a purchase may use them.
      { ip: "203.0.113.7", eventTime: 1_800_000_000 },
    );
    expect(event).toEqual({
      event_name: "AddToCart",
      event_time: 1_800_000_000,
      event_id: cart.event_id,
      event_source_url: cart.event_source_url,
      action_source: "website",
      user_data: {
        client_user_agent: "Mozilla/5.0 (test)",
        client_ip_address: "203.0.113.7",
        fbp: "fb.1.1596403881668.1116446470",
      },
      custom_data: {
        currency: "BDT",
        value: 4500,
        content_type: "product",
        content_ids: ["prod_01TEST"],
        contents: [{ id: "prod_01TEST", quantity: 2 }],
      },
    });
  });

  it("a purchase carries the email and phone as SHA-256 only", () => {
    const body = MetaEventBody.parse({
      ...base,
      event_name: "Purchase",
      event_id: purchaseEventId(1042),
      order_id: "order_01TEST",
      value: 9000,
      contents: [
        { id: "prod_01TEST", quantity: 2 },
        { id: "prod_02TEST", quantity: 1 },
      ],
    });
    const event = metaServerEvent(body, {
      ip: null,
      eventTime: 1_800_000_000,
      email: " Shopper@Example.test",
      phone: "01712345678",
    });
    expect(event.event_id).toBe("purchase.1042");
    expect(event.user_data).toEqual({
      client_user_agent: "Mozilla/5.0 (test)",
      em: [hash("shopper@example.test")],
      ph: [hash("8801712345678")],
    });
    expect(event.custom_data).toMatchObject({ currency: "BDT", value: 9000, num_items: 3 });
    const sent = JSON.stringify(event);
    expect(sent).not.toContain('example.test"');
    expect(sent.toLowerCase()).not.toContain("shopper@");
    expect(sent).not.toContain("1712345678");
  });

  it("a guest who gave a mobile number only: no `em`", () => {
    const event = metaServerEvent(
      { ...base, event_name: "Purchase", order_id: "order_01TEST" },
      { eventTime: 1, email: null, phone: "01712345678" },
    );
    expect(Object.keys(event.user_data).sort()).toEqual(["client_user_agent", "ph"]);
    expect(event.custom_data).toBeUndefined();
  });
});

describe("the request", () => {
  const cfg = { pixel_id: "123456789012345", access_token: "EAAB-test-token" };
  const event = metaServerEvent(cart, { eventTime: 1_800_000_000 });

  it("needs a pixel id and a token", () => {
    expect(metaConfig(null)).toBeNull();
    expect(metaConfig({ pixel_id: "123456789012345" })).toBeNull();
    expect(metaConfig({ pixel_id: "not-a-number", access_token: "t" })).toBeNull();
    expect(metaConfig({ ...cfg, test_event_code: "TEST12345" })).toEqual({
      ...cfg,
      test_event_code: "TEST12345",
    });
  });

  /** A fake `fetch` that records its calls and answers like Meta. */
  function fakeFetch(body: string) {
    const calls: Parameters<typeof fetch>[] = [];
    const fetchFn = (async (...args: Parameters<typeof fetch>) => {
      calls.push(args);
      return new Response(body);
    }) as typeof fetch;
    return { calls, fetchFn };
  }

  it("posts form fields to the pixel's events edge; the token is never in the URL", async () => {
    const { calls, fetchFn } = fakeFetch(
      JSON.stringify({ events_received: 1, messages: [], fbtrace_id: "A1" }),
    );
    const sent = await sendMetaEvents({ ...cfg, test_event_code: "TEST12345" }, [event], fetchFn);
    expect(sent).toEqual({ ok: true, status: 200 });
    const [url, init] = calls[0]!;
    expect(url).toBe(`https://graph.facebook.com/${META_GRAPH_VERSION}/123456789012345/events`);
    expect(String(url)).not.toContain("EAAB");
    expect(init!.method).toBe("POST");
    const form = init!.body as URLSearchParams;
    expect(JSON.parse(form.get("data")!)).toEqual([event]);
    expect(form.get("access_token")).toBe("EAAB-test-token");
    expect(form.get("test_event_code")).toBe("TEST12345");
  });

  it("no test code unless one is saved", async () => {
    const { calls, fetchFn } = fakeFetch("{}");
    await sendMetaEvents(cfg, [event], fetchFn);
    expect((calls[0]![1]!.body as URLSearchParams).has("test_event_code")).toBe(false);
  });

  it("a refusal or an outage is a result, never an exception, and never holds the token", async () => {
    const refused = await sendMetaEvents(
      cfg,
      [event],
      (async () =>
        new Response(
          JSON.stringify({
            error: { message: "Invalid parameter", type: "OAuthException", code: 100 },
          }),
          { status: 400 },
        )) as unknown as typeof fetch,
    );
    expect(refused).toEqual({ ok: false, status: 400, message: "Invalid parameter" });

    const down = await sendMetaEvents(cfg, [event], (async () => {
      throw new TypeError(`fetch failed for ${cfg.access_token}`);
    }) as unknown as typeof fetch);
    expect(down).toEqual({ ok: false, status: 0, message: "TypeError" });
  });
});
