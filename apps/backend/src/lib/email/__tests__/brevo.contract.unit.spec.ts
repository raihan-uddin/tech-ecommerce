import ok from "./fixtures/brevo-send-201.json";
import unauthorized from "./fixtures/brevo-send-401.json";
import { BREVO_API, BrevoOutcomeUnknown, sendBrevoEmail, type BrevoConfig } from "../brevo";
import { sendKey } from "../interrupted";

// Contract test for the Brevo provider (#487): the request we send and how we read the reply.
// External API mocked with fixtures; never a real key or a real call.

const KEY = "test-api-key-0000000000000000-ABCD";
const cfg: BrevoConfig = {
  api_key: KEY,
  mode: "live",
  from_email: "orders@example.test",
  from_name: "Shop",
  reply_to: "help@example.test",
};
const msg = {
  to: [{ email: "shopper@example.test" }],
  subject: "Order #1 received",
  html: "<p>Hi</p>",
  text: "Hi",
  tags: ["order-placed"],
};

function mockFetch(fixture: { status: number; body: unknown }) {
  return jest.fn<Promise<Response>, [string, RequestInit?]>(
    async () => new Response(JSON.stringify(fixture.body), { status: fixture.status }),
  );
}

describe("Brevo transactional email contract (#487)", () => {
  it("POSTs /v3/smtp/email with the api-key header and Brevo's body shape", async () => {
    const f = mockFetch(ok);
    const res = await sendBrevoEmail(cfg, msg, f as unknown as typeof fetch);
    expect(res.messageId).toBe(ok.body.messageId);

    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(`${BREVO_API}/smtp/email`);
    expect(init!.method).toBe("POST");
    expect(init!.headers).toEqual({
      "api-key": KEY,
      accept: "application/json",
      "content-type": "application/json",
    });
    expect(JSON.parse(init!.body as string)).toEqual({
      sender: { email: "orders@example.test", name: "Shop" },
      to: [{ email: "shopper@example.test" }],
      replyTo: { email: "help@example.test" },
      subject: "Order #1 received",
      htmlContent: "<p>Hi</p>",
      textContent: "Hi",
      tags: ["order-placed"],
    });
  });

  it("attachments go as Brevo's `attachment` array of name + base64 content (issue 603)", async () => {
    const f = mockFetch(ok);
    const pdf = Buffer.from("%PDF-1.3 test");
    await sendBrevoEmail(
      cfg,
      { ...msg, attachments: [{ name: "Q-1.pdf", content: pdf }] },
      f as unknown as typeof fetch,
    );
    const sent = JSON.parse(f.mock.calls[0]![1]!.body as string);
    expect(sent.attachment).toEqual([{ name: "Q-1.pdf", content: pdf.toString("base64") }]);
    expect(Buffer.from(sent.attachment[0].content, "base64").equals(pdf)).toBe(true);
  });

  it("one-click unsubscribe: both headers, with an address built here (issue 1738)", async () => {
    const sent = async (unsubscribe: { store_url: string; token: string }) => {
      const f = mockFetch(ok);
      await sendBrevoEmail(cfg, { ...msg, unsubscribe }, f as unknown as typeof fetch);
      return JSON.parse(f.mock.calls[0]![1]!.body as string).headers;
    };
    expect(await sent({ store_url: "https://shop.example.test", token: "s.salert_1.abc" })).toEqual(
      {
        "List-Unsubscribe": "<https://shop.example.test/api/email-opt-out?token=s.salert_1.abc>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    );
    // Nothing in a token can end the header or add another one.
    const odd = await sent({ store_url: "https://shop.example.test", token: "a>\r\nBcc: x" });
    expect(odd["List-Unsubscribe"]).toBe(
      "<https://shop.example.test/api/email-opt-out?token=a%3E%0D%0ABcc%3A+x>",
    );
    expect(await sent({ store_url: "http://localhost:3000", token: "t" })).toEqual({});
  });

  it("sandbox mode asks Brevo to drop the email (nothing is delivered)", async () => {
    const f = mockFetch(ok);
    await sendBrevoEmail({ ...cfg, mode: "sandbox" }, msg, f as unknown as typeof fetch);
    expect((f.mock.calls[0]![1]!.headers as Record<string, string>)["X-Sib-Sandbox"]).toBe("drop");
  });

  it("reports Brevo errors without the API key", async () => {
    const f = mockFetch(unauthorized);
    const err = await sendBrevoEmail(cfg, msg, f as unknown as typeof fetch).catch((e) => e);
    expect(err.message).toBe("Brevo send failed (HTTP 401, unauthorized)");
    expect(err.message).not.toContain("Key not found"); // Brevo's message can quote an address
    expect(err.message).not.toContain(KEY);
  });

  it("idempotency key: a UUID in the body's headers, another one for each try", async () => {
    const f = mockFetch(ok);
    const idempotency_key = sendKey({ idempotency_key: "order-placed:order_1", data: {} })!;
    await sendBrevoEmail(cfg, { ...msg, idempotency_key }, f as unknown as typeof fetch);
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string).headers).toEqual({
      idempotencyKey: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
    });
    const key = (k: string, _attempts?: number) =>
      sendKey({ idempotency_key: k, data: { _attempts } });
    expect(key("order-placed:order_1", 1)).toBe(idempotency_key);
    expect(key("order-placed:order_1", 2)).not.toBe(idempotency_key);
    expect(key("order-placed:order_2", 1)).not.toBe(idempotency_key);
    expect(sendKey({ data: {} })).toBeUndefined();
  });

  it("a key Brevo already has counts as sent; without a key it is an error", async () => {
    const f = mockFetch({ status: 400, body: { code: "duplicate_parameter" } });
    const send = (key?: string) =>
      sendBrevoEmail(cfg, { ...msg, idempotency_key: key }, f as unknown as typeof fetch);
    expect(await send("k")).toEqual({ messageId: "" });
    await expect(send()).rejects.toThrow("HTTP 400, duplicate_parameter");
  });

  it("no clear answer is unknown; a refusal or no connection is not sent", async () => {
    const outcome = async (reply: () => Promise<Response>) => {
      const err = await sendBrevoEmail(cfg, msg, reply as unknown as typeof fetch).catch((e) => e);
      return err instanceof BrevoOutcomeUnknown;
    };
    const status = (n: number, code?: string) => async () =>
      new Response(JSON.stringify({ code }), { status: n });
    const fails = (err: Error) => () => Promise.reject(err);
    expect(await outcome(fails(new DOMException("slow", "TimeoutError")))).toBe(true);
    const reset = new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    expect(await outcome(fails(reset))).toBe(true);
    expect(await outcome(status(504))).toBe(true);
    expect(await outcome(status(400, "duplicate_request"))).toBe(true);
    const refused = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    expect(await outcome(fails(refused))).toBe(false);
    expect(await outcome(status(503))).toBe(false);
    expect(await outcome(status(401))).toBe(false);
    // Accepted, but the answer broke off: sent.
    const half = async () => new Response("{", { status: 201 });
    expect(await sendBrevoEmail(cfg, msg, half as unknown as typeof fetch)).toEqual({
      messageId: "",
    });
  });
});
