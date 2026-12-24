import { createHash } from "node:crypto";
import {
  META_GRAPH_VERSION,
  MetaEventBody,
  metaConfig,
  metaEmail,
  metaFailureLine,
  metaPhone,
  metaServerEvent,
  pinnedSourceUrl,
  purchaseAmounts,
  purchaseEventId,
  sendMetaEvents,
} from "../meta-capi";

// Meta Conversions API (issue 558). No request leaves the test: `fetch` is a fake, and the
// answers are the shapes in Meta's documents. Test data only (example.test, 017… numbers).

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const base = {
  consent: "granted" as const,
  event_id: "AddToCart.1b9d6bcd-bbfd",
  event_source_url: "https://shop.example.test/hikvision-ds-2cd1023",
  user_agent: "Mozilla/5.0 (test)",
};
const SOURCE = "https://shop.example.test/hikvision-ds-2cd1023";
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

  it("fails closed on consent: only the literal `granted` is taken", () => {
    const noConsent: Record<string, unknown> = { ...cart };
    delete noConsent.consent;
    expect(MetaEventBody.safeParse(noConsent).success).toBe(false);
    for (const consent of ["denied", "", true, null, "GRANTED"]) {
      expect(MetaEventBody.safeParse({ ...cart, consent }).success).toBe(false);
    }
  });

  it("a purchase takes no value or contents from the caller", () => {
    const purchase = { ...base, event_name: "Purchase", order_id: "order_01TEST" };
    expect(MetaEventBody.safeParse({ ...purchase, value: 1 }).success).toBe(false);
    expect(
      MetaEventBody.safeParse({ ...purchase, contents: [{ id: "prod_01TEST", quantity: 1 }] })
        .success,
    ).toBe(false);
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

describe("what is read on the server, not taken from the caller", () => {
  it("a purchase's value and products are the order's own lines, without the payment fee", () => {
    expect(
      purchaseAmounts({
        // Items after the coupon, fee line included (Medusa's item_total).
        item_total: 6344.5,
        items: [
          { product_id: "prod_01TEST", quantity: 2, unit_price: 2500 },
          { product_id: "prod_02TEST", quantity: 1, unit_price: 1250.5 },
          // The online-payment fee line (issue 494) is no product.
          {
            product_id: null,
            quantity: 1,
            unit_price: 94,
            metadata: { payment_fee: { code: "bkash", percent: 1.5 } },
          },
        ],
      }),
    ).toEqual({
      value: 6250.5,
      contents: [
        { id: "prod_01TEST", quantity: 2 },
        { id: "prod_02TEST", quantity: 1 },
      ],
    });
    expect(purchaseAmounts(null)).toEqual({ value: 0 });
  });

  it("the page is the shop's own origin and the caller's path, never a query or fragment", () => {
    const shop = "https://shop.example.test/";
    expect(pinnedSourceUrl("https://evil.example.test/camera?email=a@b.c#x", shop)).toBe(
      "https://shop.example.test/camera",
    );
    expect(pinnedSourceUrl("http://shop.example.test/bn/cart?token=secret", shop)).toBe(
      "https://shop.example.test/bn/cart",
    );
    // No shop address configured: nothing to pin to, so nothing is sent.
    for (const none of [undefined, "", "not a url"]) {
      expect(pinnedSourceUrl("https://shop.example.test/camera", none)).toBeNull();
    }
  });
});

describe("the event sent to Meta", () => {
  it("an add to cart carries the product, the value and the browser, never an email or phone", () => {
    const event = metaServerEvent(
      { ...cart, fbp: "fb.1.1596403881668.1116446470" },
      // Even if a caller passed contact details by mistake, only a purchase may use them.
      { sourceUrl: SOURCE, ip: "203.0.113.7", eventTime: 1_800_000_000 },
    );
    expect(event).toEqual({
      event_name: "AddToCart",
      event_time: 1_800_000_000,
      event_id: cart.event_id,
      event_source_url: SOURCE,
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
    });
    const event = metaServerEvent(body, {
      sourceUrl: SOURCE,
      amounts: {
        value: 9000,
        contents: [
          { id: "prod_01TEST", quantity: 2 },
          { id: "prod_02TEST", quantity: 1 },
        ],
      },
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
      { sourceUrl: SOURCE, eventTime: 1, email: null, phone: "01712345678" },
    );
    expect(Object.keys(event.user_data).sort()).toEqual(["client_user_agent", "ph"]);
    expect(event.custom_data).toBeUndefined();
  });
});

describe("the request", () => {
  const cfg = { pixel_id: "123456789012345", access_token: "EAAB-test-token" };
  const event = metaServerEvent(cart, { sourceUrl: SOURCE, eventTime: 1_800_000_000 });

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
    // Meta's "invalid token" answer can repeat the token in its message: the message is never
    // passed on, and the token is cut out of the fields that are.
    const refused = await sendMetaEvents(
      cfg,
      [event],
      (async () =>
        new Response(
          JSON.stringify({
            error: {
              message: `Invalid OAuth access token - Cannot parse access token ${cfg.access_token}`,
              type: `OAuthException ${cfg.access_token}`,
              code: 190,
              fbtrace_id: "AbC123",
            },
          }),
          { status: 400 },
        )) as unknown as typeof fetch,
    );
    expect(refused).toEqual({
      ok: false,
      status: 400,
      message: "code 190, type OAuthException [token], fbtrace_id AbC123",
    });
    expect(JSON.stringify(refused)).not.toContain(cfg.access_token);
    const line = metaFailureLine("Lead", refused, cfg);
    expect(line).toBe(
      "meta-capi: Lead not accepted (HTTP 400: code 190, type OAuthException [token], fbtrace_id AbC123)",
    );
    // Even a result that somehow held the token is logged without it.
    expect(
      metaFailureLine("Lead", { status: 400, message: `x ${cfg.access_token}` }, cfg),
    ).not.toContain(cfg.access_token);

    const down = await sendMetaEvents(cfg, [event], (async () => {
      throw new TypeError(`fetch failed for ${cfg.access_token}`);
    }) as unknown as typeof fetch);
    expect(down).toEqual({ ok: false, status: 0, message: "TypeError" });
  });
});
