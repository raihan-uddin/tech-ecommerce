import { container } from "@medusajs/framework";
import { PAYMENT_MARKS } from "../../settings/schemas";
import {
  createPayment,
  madeWith,
  pastLife,
  resetBkashTokens,
  settlePayment,
  type BkashConfig,
} from "../bkash";
import { offeredGateways } from "../gateway-config";
import { resetWrittenLines } from "../gateway-provider";
import {
  GATEWAYS,
  GatewayError,
  gatewayJson,
  GatewayNoAnswer,
  GatewayUnclear,
  money,
  sameAmount,
  storefrontUrl,
  text,
  webhookUrl,
} from "../gateways";
import BkashPaymentProvider from "../../../modules/payment-bkash/service";
import SslcommerzPaymentProvider from "../../../modules/payment-sslcommerz/service";
import { checkPayment, createSession, verdict, type SslConfig } from "../sslcommerz";

// Fake values built at run time; responses are shaped from the gateways' docs
// (SSLCOMMERZ v4, bKash tokenised checkout v2). No request leaves the test.
const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");
const SSL: SslConfig = { mode: "sandbox", store_id: fake("store"), store_password: fake("pw") };
const BKASH: BkashConfig = {
  mode: "sandbox",
  username: fake("user"),
  password: fake("pw"),
  app_key: fake("appkey"),
  app_secret: fake("appsecret"),
};
const REF = "01JABCDEFGHJKMNPQRSTVWXYZ0";

type Call = { url: string; init: RequestInit };
/** Answers each fetch from `answer(url, body)`; "down" = the network fails. */
function mockFetch(answer: (url: string, body: string) => object | "down") {
  const calls: Call[] = [];
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    const res = answer(String(input), String(init?.body ?? ""));
    if (res === "down") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(res), { status: 200 });
  });
  return calls;
}

afterEach(() => {
  jest.restoreAllMocks();
  resetBkashTokens();
});

describe("what the shop offers (issue 945)", () => {
  /** The integrations store with these connectors' saved values (null = keys incomplete). */
  const saved = (values: Record<string, Record<string, string> | null>) =>
    jest.spyOn(container, "resolve").mockReturnValue({
      getConfig: async (slug: string) => (values[slug] ? { values: values[slug] } : null),
    } as never);
  const both = { sslcommerz: { enabled: "on" }, bkash: { enabled: "on" } };
  const region = [{ id: "pp_system_default" }, { id: "pp_sslcommerz_default" }];

  it("every gateway's marks are ones the footer can draw", () => {
    for (const g of GATEWAYS) for (const m of g.marks) expect(PAYMENT_MARKS).toContain(m);
  });

  it("a gateway is offered only when switched on, with its keys, and enabled on the region", async () => {
    const codes = async (providers: Parameters<typeof offeredGateways>[0]) =>
      (await offeredGateways(providers)).map((g) => g.code);
    saved(both);
    expect(await codes(region)).toEqual(["sslcommerz"]);
    expect(await codes([...region, { id: "pp_bkash_default" }])).toEqual(["sslcommerz", "bkash"]);
    expect(await codes([{ id: "pp_sslcommerz_default", is_enabled: false }])).toEqual([]);
    expect(await codes(null)).toEqual([]);
    saved({ sslcommerz: { enabled: "off" }, bkash: null });
    expect(await codes([...region, { id: "pp_bkash_default" }])).toEqual([]);
  });
});

describe("amounts and URLs", () => {
  it("formats the session amount and compares to the paisa", () => {
    expect(money(5060)).toBe("5060.00");
    expect(money("120.5")).toBe("120.50");
    expect(sameAmount("5060.00", "5060.00")).toBe(true);
    expect(sameAmount(5060, "5060.00")).toBe(true);
    expect(sameAmount("5059.99", "5060.00")).toBe(false);
    for (const junk of ["", "abc", null, undefined, {}, NaN]) {
      expect(sameAmount(junk, "5060.00")).toBe(false);
    }
  });

  it("builds return URLs from STOREFRONT_URL and the webhook from BACKEND_PUBLIC_URL", () => {
    const env = { ...process.env };
    process.env.STOREFRONT_URL = "https://shop.test/";
    process.env.BACKEND_PUBLIC_URL = "https://api.shop.test/";
    expect(storefrontUrl("en", "return")).toBe("https://shop.test/checkout/payment/return");
    expect(storefrontUrl("bn", "callback")).toBe("https://shop.test/bn/checkout/payment/callback");
    // Anything but a known locale is English: the value comes from the browser.
    expect(storefrontUrl("//evil.test", "return")).toBe(
      "https://shop.test/checkout/payment/return",
    );
    expect(webhookUrl("pp_sslcommerz_default")).toBe(
      "https://api.shop.test/hooks/payment/sslcommerz_default",
    );
    delete process.env.BACKEND_PUBLIC_URL;
    expect(webhookUrl("pp_sslcommerz_default")).toBeUndefined();
    process.env = env;
  });
});

describe("a gateway's answer", () => {
  it("is read up to 256 KB; a longer one, or a redirect, is no answer", async () => {
    let read = 0;
    const answer = (chunks: number) =>
      new Response(
        new ReadableStream({
          pull(c) {
            if (read === chunks) return c.close();
            const first = read++ === 0;
            c.enqueue(new TextEncoder().encode((first ? "{}" : "").padEnd(1024)));
          },
        }),
      );
    const fetched = jest.spyOn(global, "fetch").mockResolvedValue(answer(200));
    expect(await gatewayJson("X", "https://gateway.test", {})).toEqual({});
    expect(fetched.mock.calls[0]![1]).toMatchObject({ redirect: "error" });

    read = 0;
    fetched.mockResolvedValue(answer(10_000));
    await expect(gatewayJson("X", "https://gateway.test", {})).rejects.toThrow(GatewayNoAnswer);
    expect(read).toBeLessThan(300);
  });
});

describe("SSLCOMMERZ", () => {
  const row = (over: object = {}) => ({
    tran_id: REF,
    status: "VALID",
    val_id: "v1",
    bank_tran_id: "b1",
    amount: "5060.00",
    currency: "BDT",
    currency_type: "BDT",
    currency_amount: "5060.00",
    card_type: "VISA-Test Bank",
    card_no: "432155******3964",
    risk_level: "0",
    ...over,
  });
  const answer = (...element: object[]) => ({ APIConnect: "DONE", element });

  it.each([
    ["VALID", "paid"],
    ["VALIDATED", "paid"],
    ["FAILED", "failed"],
    ["CANCELLED", "failed"],
    ["EXPIRED", "failed"],
    ["UNATTEMPTED", "failed"],
    ["PENDING", "pending"],
  ])("a %s transaction is %s", (status, state) => {
    expect(verdict(answer(row({ status })), REF, "5060.00").state).toBe(state);
  });

  it.each([
    [["CANCELLED"], "cancelled"],
    [["CANCELLED", "CANCELLED"], "cancelled"],
    [["FAILED"], "failed"],
    [["EXPIRED", "FAILED"], "failed"],
    // Which came last is not said, so neither is claimed.
    [["FAILED", "CANCELLED"], undefined],
    [["UNATTEMPTED"], undefined],
  ])("%j: the shopper reads that it was %s (issue 2267)", (statuses, reason) => {
    const rows = statuses.map((status) => row({ status }));
    expect(verdict(answer(...rows), REF, "5060.00")).toEqual({ state: "failed", reason });
  });

  it.each(["PROCESSING", "INVALID", "SOMETHING_NEW", undefined])(
    "a %s transaction: nobody can say, never 'not paid', but a paid one next to it counts (#521)",
    (status) => {
      const odd = row({ status });
      expect(() => verdict(answer(odd), REF, "5060.00")).toThrow(GatewayUnclear);
      expect(() => verdict(answer(row({ status: "FAILED" }), odd), REF, "5060.00")).toThrow(
        GatewayUnclear,
      );
      expect(verdict(answer(odd, row()), REF, "5060.00").state).toBe("paid");
    },
  );

  it("no attempt at all is not paid", () => {
    expect(verdict(answer(), REF, "5060.00").state).toBe("pending");
  });

  it("paid keeps the references and never the card number", () => {
    const v = verdict(answer(row()), REF, "5060.00");
    expect(v).toEqual({
      state: "paid",
      data: {
        val_id: "v1",
        bank_tran_id: "b1",
        card_type: "VISA-Test Bank",
        risk_level: "0",
        paid_amount: "5060.00",
      },
    });
  });

  it.each([
    ["a smaller amount", { amount: "10.00", currency_amount: "10.00" }],
    ["a converted amount", { currency_type: "USD", currency_amount: "46.00" }],
    ["another currency", { currency: "USD", currency_type: "USD" }],
    ["no amount", { amount: undefined }],
  ])("paid with %s is a mismatch", (_name, over) => {
    expect(verdict(answer(row(over)), REF, "5060.00").state).toBe("mismatch");
  });

  it("ignores rows of other transactions and waits when nothing is known", () => {
    expect(verdict(answer(row({ tran_id: "OTHER" })), REF, "5060.00").state).toBe("pending");
    expect(verdict(answer(), REF, "5060.00").state).toBe("pending");
    expect(verdict({ APIConnect: "DONE" }, REF, "5060.00").state).toBe("pending");
  });

  it("one failed attempt and a later success in the same session is paid", () => {
    expect(verdict(answer(row({ status: "FAILED" }), row()), REF, "5060.00").state).toBe("paid");
    expect(
      verdict(answer(row({ status: "FAILED" }), row({ status: "PENDING" })), REF, "5060.00").state,
    ).toBe("pending");
  });

  it("wrong store password or inactive store: we cannot know, so it throws", () => {
    for (const APIConnect of ["FAILED", "INACTIVE", "INVALID_REQUEST", undefined]) {
      expect(() => verdict({ APIConnect, element: [] }, REF, "5060.00")).toThrow(GatewayError);
    }
  });

  it("opens a session with our amount and reference, and only redirects to SSLCOMMERZ", async () => {
    let page = `https://sandbox.sslcommerz.com/EasyCheckOut/test${REF}`;
    const calls = mockFetch(() => ({ status: "SUCCESS", GatewayPageURL: page }));
    const session = {
      tran_id: REF,
      amount: "5060.00",
      return_url: "https://shop.test/checkout/payment/callback",
      ipn_url: undefined,
      customer: { name: "A", email: "a@example.test", phone: "017", address: "Rd", city: "Dhaka" },
    };
    expect(await createSession(SSL, session)).toBe(page);
    expect(calls[0]!.url).toBe("https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
    const form = Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body)));
    expect(form).toMatchObject({ total_amount: "5060.00", currency: "BDT", tran_id: REF });
    expect(form.ipn_url).toBeUndefined();

    for (page of ["https://evil.test/pay", "http://sandbox.sslcommerz.com/x", "about:blank"]) {
      await expect(createSession(SSL, session)).rejects.toThrow(GatewayError);
    }
  });

  it("uses the live host in live mode, and errors never carry the store password", async () => {
    const calls = mockFetch(() => "down");
    const err = await checkPayment({ ...SSL, mode: "live" }, REF, "5060.00").catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(calls[0]!.url).toContain("https://securepay.sslcommerz.com/validator/api/");
    expect(String(err.message) + String(err.stack)).not.toContain(SSL.store_password);
  });
});

describe("bKash", () => {
  const ID = "TR0011abc";
  const token = { statusCode: "0000", id_token: fake("idtoken"), expires_in: 3600 };
  /** `execute` and `query` answers for one payment; grant always works. */
  const bkash = (execute: object | "down", query: object | "down") =>
    mockFetch((url) =>
      url.endsWith("/auth/grant-token")
        ? token
        : url.endsWith("/payment/execute")
          ? execute
          : query,
    );
  const completed = {
    paymentId: ID,
    transactionStatus: "Completed",
    amount: "5060.00",
    currency: "BDT",
    trxId: "T1",
    payerAccount: "01700000001",
  };

  it("creates a sale for our amount and only redirects to bKash", async () => {
    let url = `https://sandbox.payment.bkash.com/?paymentId=${ID}`;
    const calls = mockFetch((u) =>
      u.endsWith("/auth/grant-token") ? token : { paymentId: ID, bkashURL: url },
    );
    const payment = {
      ref: REF,
      amount: "5060.00",
      callback_url: "https://shop.test/checkout/payment/return",
      payer: "01700000000",
    };
    expect(await createPayment(BKASH, payment)).toEqual({ payment_id: ID, redirect_url: url });
    expect(calls[0]!.url).toBe(
      "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout/auth/grant-token",
    );
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({
      payerReference: "01700000000",
      callbackURL: payment.callback_url,
      amount: "5060.00",
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: REF,
    });
    expect(calls[1]!.init.headers).toMatchObject({
      authorization: token.id_token,
      "x-app-key": BKASH.app_key,
    });

    url = "https://evil.test/pay";
    await expect(createPayment(BKASH, payment)).rejects.toThrow(GatewayError);
    // The token was granted once and reused.
    expect(calls.filter((c) => c.url.endsWith("/auth/grant-token"))).toHaveLength(1);
  });

  /** The note before an execute (issue 1820) was saved. */
  const noted = async () => {};

  it("without its note no execute is sent (issue 1820)", async () => {
    const calls = mockFetch((u) => (u.endsWith("/auth/grant-token") ? token : {}));
    const notSaved = async () => {
      throw new GatewayError("no note");
    };
    const err = await settlePayment(BKASH, ID, "5060.00", notSaved).catch((e) => e);
    expect(err).toMatchObject({ message: "no note", keep: undefined });
    expect(calls.every((c) => c.url.endsWith("/auth/grant-token"))).toBe(true);
  });

  it("paid only when Query Payment says Completed for our amount in BDT", async () => {
    bkash(completed, completed);
    expect(await settlePayment(BKASH, ID, "5060.00", noted)).toEqual({
      state: "paid",
      data: { trx_id: "T1", paid_amount: "5060.00" },
    });
  });

  it("an answer that names another invoice is not this payment; without one it is taken", async () => {
    for (const [named, state] of [
      [{ merchantInvoice: "other" }, "mismatch"],
      [{ merchantInvoiceNumber: "other" }, "mismatch"],
      [{ merchantInvoice: REF }, "paid"],
      [{}, "paid"],
    ] as const) {
      bkash(completed, { ...completed, merchantInvoice: undefined, ...named });
      expect((await settlePayment(BKASH, ID, "5060.00", noted, { ref: REF })).state).toBe(state);
      jest.restoreAllMocks();
    }
  });

  it("a repeat (already completed) and an execute timeout are settled by the query", async () => {
    bkash({ externalCode: "2062" }, completed);
    expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("paid");
    jest.restoreAllMocks();
    bkash("down", completed);
    expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("paid");
  });

  const initiated = { paymentId: ID, transactionStatus: "Initiated" };

  it("failed only when execute refused and the query still says Initiated", async () => {
    bkash({ externalCode: "2056", errorMessageEn: "Invalid Payment State" }, initiated);
    expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("failed");
  });

  describe("bKash's error codes are logged (issue 2268)", () => {
    beforeEach(resetWrittenLines);

    /** One check as the shop runs it: its lines in the log, and what the payment became. */
    const checked = async (execute: object | "down", query: object | "down", data = {}) => {
      const calls = bkash(execute, query);
      const values: Record<string, string> = { ...BKASH, enabled: "on" };
      // The saved keys, and the database that takes the note before an execute.
      jest.spyOn(container, "resolve").mockReturnValue({
        getConfig: async () => ({ values }),
        transaction: async () => "2026-12-30T00:00:00Z",
      } as never);
      const lines: string[] = [];
      const log = (line: string) => void lines.push(line);
      const provider = new BkashPaymentProvider({ logger: { info: log, warn: log, error: log } });
      const session = {
        payment_id: ID,
        ref: REF,
        amount: "5060.00",
        payer: "01700000001",
        ...data,
      };
      const { status, data: saved } = await provider.authorizePayment({ data: session });
      const text = lines.join("\n");
      for (const secret of [...Object.values(BKASH).slice(1), token.id_token, "01700000001", ID]) {
        expect(text).not.toContain(secret);
      }
      return { lines, status, data: saved, asked: calls.map((c) => c.url.split("/").at(-1)) };
    };
    const refused = { externalCode: "2023", errorMessageEn: "Insufficient Balance 01700000001" };
    const refusal = `[payments] bkash: execute answered with an error (code 2023), reference ${REF}`;

    it("execute refused: one line with the code and our reference", async () => {
      expect(await checked(refused, { ...initiated, payerAccount: "01700000001" })).toMatchObject({
        lines: [refusal],
        status: "error",
      });
    });

    it("the query answers with an error: its code and our reference, and it stays open", async () => {
      const slow = { externalCode: "2033", errorMessageEn: "Transaction not found 01700000001" };
      const failed = `[payments] bkash: payment check failed: bKash could not report the payment (code 2033), reference ${REF}`;
      const result = await checked(completed, slow);
      expect(result).toMatchObject({ lines: [failed], status: "pending" });
      // One execute and one question: the shopper's page asks again.
      expect(result.asked.slice(-2)).toEqual(["execute", "payment"]);
      jest.restoreAllMocks();
      resetWrittenLines();
      expect((await checked(refused, slow)).lines).toEqual([refusal, failed]);
      jest.restoreAllMocks();
      // The next check only asks, and finds it paid.
      const next = await checked("down", completed, { executed: true });
      expect(next).toMatchObject({ lines: [], status: "captured" });
      expect(next.asked).not.toContain("execute");
    });

    it("asked again within a minute: the same line is written once, another one at once (issue 2270)", async () => {
      jest.useFakeTimers({ now: Date.now(), doNotFake: ["nextTick", "setImmediate"] });
      try {
        const slow = { externalCode: "2033" };
        const lines = async (query: object) => {
          jest.restoreAllMocks();
          return (await checked("down", query, { executed: true })).lines.length;
        };
        expect(await lines(slow)).toBe(1);
        jest.advanceTimersByTime(5000);
        expect(await lines(slow)).toBe(0);
        expect(await lines({ externalCode: "9999" })).toBe(1);
        jest.advanceTimersByTime(60_000);
        expect(await lines(slow)).toBe(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it("a system error at both: only asked from then on, until bKash says what became of it", async () => {
      const system = { externalCode: "9999", errorMessageEn: "System Error." };
      const first = await checked(system, system);
      expect(first).toMatchObject({ status: "pending", data: { executed: true } });
      jest.restoreAllMocks();
      const invoice = { ...completed, merchantInvoice: REF };
      const next = await checked({ externalCode: "2117" }, invoice, first.data);
      expect(next.status).toBe("captured");
      expect(next.asked).not.toContain("execute");
    });

    it("what is not a short code is not written", async () => {
      const odd = { externalCode: "01700000001\nforged line" };
      const { lines } = await checked(odd, odd);
      expect(lines).toHaveLength(2);
      for (const line of lines) expect(line).toContain("(code unreadable)");
    });

    it("paid: nothing is logged", async () => {
      expect(await checked(completed, completed)).toMatchObject({ lines: [], status: "captured" });
    });
  });

  it("an id bKash no longer knows is unpaid only when it can have expired", async () => {
    const unknown = { externalCode: "2002", errorMessageEn: "Invalid Payment ID" };
    bkash(unknown, unknown);
    expect((await settlePayment(BKASH, ID, "5060.00", noted, { past: true })).state).toBe("failed");
    expect((await settlePayment(BKASH, ID, "5060.00", null, { past: true })).state).toBe("failed");
    // Not known to have expired: it stays open.
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toMatchObject({
      keep: undefined,
    });
    await expect(settlePayment(BKASH, ID, "5060.00", null)).rejects.toThrow(GatewayError);
    // Execute may have taken the money: that is kept with the payment.
    for (const execute of ["down" as const, { externalCode: "2117" }]) {
      jest.restoreAllMocks();
      bkash(execute, unknown);
      await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toMatchObject({
        keep: { executed: true },
      });
    }
    jest.restoreAllMocks();
    bkash("down", unknown);
    await expect(settlePayment(BKASH, ID, "5060.00", noted, { past: true })).rejects.toThrow(
      GatewayError,
    );
  });

  it.each([
    "down" as const,
    { externalCode: "2062" },
    { externalCode: "2117" },
    { externalCode: "9999", errorMessageEn: "System Error." },
    { externalCode: "503" },
    { externalCode: "2003" },
    { externalCode: "2020" },
    { externalCode: "2024" },
    { externalCode: "2029" },
  ])(
    "execute did not say that nothing was taken (%j), and bKash still says Initiated: open",
    async (execute) => {
      bkash(execute, initiated);
      await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toMatchObject({
        keep: { executed: true },
      });
      // Every later check, also one that only asks, knows about it.
      const kept = { executed: true };
      await expect(settlePayment(BKASH, ID, "5060.00", null, kept)).rejects.toThrow(GatewayError);
      jest.restoreAllMocks();
      const again = bkash({ externalCode: "2056" }, initiated);
      await expect(settlePayment(BKASH, ID, "5060.00", noted, kept)).rejects.toThrow(GatewayError);
      expect(again.some((c) => c.url.endsWith("/payment/execute"))).toBe(false);
      // It ends when bKash says Completed, or when nobody can pay with the id any more.
      const past = { ...kept, past: true };
      expect((await settlePayment(BKASH, ID, "5060.00", null, past)).state).toBe("failed");
      expect((await settlePayment(BKASH, ID, "5060.00", noted, past)).state).toBe("failed");
      jest.restoreAllMocks();
      bkash(execute, completed);
      expect((await settlePayment(BKASH, ID, "5060.00", null, kept)).state).toBe("paid");
    },
  );

  it("only asked and Initiated: can still be paid while the id lives, over after it", async () => {
    const calls = bkash("down", initiated);
    const ask = (past: boolean) => settlePayment(BKASH, ID, "5060.00", null, { past });
    expect((await ask(false)).state).toBe("pending");
    expect((await ask(true)).state).toBe("failed");
    expect(calls.some((c) => c.url.endsWith("/payment/execute"))).toBe(false);
    // Past its life it is over only when bKash says so, and paid when it was paid.
    jest.restoreAllMocks();
    bkash("down", "down");
    await expect(ask(true)).rejects.toThrow(GatewayError);
    jest.restoreAllMocks();
    bkash("down", completed);
    expect((await ask(true)).state).toBe("paid");
  });

  it("no token: nothing was sent, so the next check may still confirm the payment", async () => {
    resetBkashTokens();
    const calls = mockFetch(() => "down");
    const err = await settlePayment(BKASH, ID, "5060.00", noted).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.keep).toBeUndefined();
    expect(calls.every((c) => c.url.endsWith("/auth/grant-token"))).toBe(true);
  });

  it("an executed payment bKash does not know stays open, however old", async () => {
    const unknown = { externalCode: "2002" };
    bkash(unknown, unknown);
    const old = { executed: true, past: true };
    await expect(settlePayment(BKASH, ID, "5060.00", null, old)).rejects.toThrow(GatewayError);
  });

  it("an id is past its life after 24 hours, and only for the account that made it", () => {
    const made = madeWith(BKASH);
    const later = (hours: number) => Date.now() + hours * 3600_000;
    expect(pastLife(BKASH, made, later(25))).toBe(true);
    expect(pastLife(BKASH, made, later(23))).toBe(false);
    expect(pastLife({ ...BKASH, app_key: "another" }, made, later(25))).toBe(false);
    expect(pastLife({ ...BKASH, mode: "live" }, made, later(25))).toBe(false);
    expect(pastLife(BKASH, {}, later(25))).toBe(false);
    expect(JSON.stringify(made)).not.toContain(BKASH.app_key);
  });

  it("execute saying Completed is not enough, and never 'failed', when the query disagrees", async () => {
    bkash(completed, initiated);
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
  });

  it("execute timed out and the query says Initiated: the money may still move, so it stays open", async () => {
    bkash("down", initiated);
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
  });

  it.each([
    ["a smaller amount", { amount: "1.00" }],
    ["another currency", { currency: "USD" }],
  ])("completed with %s is a mismatch", async (_name, over) => {
    bkash(completed, { ...completed, ...over });
    expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("mismatch");
  });

  it("throws (payment stays open) when the query cannot answer or is about another payment", async () => {
    bkash(completed, "down");
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
    jest.restoreAllMocks();
    bkash(completed, { ...completed, paymentId: "TR-OTHER" });
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
    jest.restoreAllMocks();
    bkash(completed, { externalCode: "2002", errorMessageEn: "Invalid Payment ID" });
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
  });

  it("wrong keys: no payment call is made and the error holds no key", async () => {
    const calls = mockFetch(() => ({ statusCode: "9999", statusMessage: "Invalid credentials" }));
    const err = await settlePayment(BKASH, ID, "5060.00", noted).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(calls.every((c) => c.url.endsWith("/auth/grant-token"))).toBe(true);
    for (const secret of [BKASH.password, BKASH.app_secret, BKASH.app_key]) {
      expect(String(err.message)).not.toContain(secret);
    }
  });

  it("a refused grant is not asked again for these keys; corrected keys are tried at once", async () => {
    let answer: object = { statusCode: "9999", statusMessage: "Invalid credentials" };
    const calls = mockFetch((url) => (url.endsWith("/auth/grant-token") ? answer : completed));
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
    // bKash allows two grants an hour: one refusal costs one.
    expect(calls).toHaveLength(1);

    answer = token;
    const fixed = { ...BKASH, app_secret: fake("newsecret") };
    expect((await settlePayment(fixed, ID, "5060.00", noted)).state).toBe("paid");
  });

  it("a grant that got no answer is tried again after a minute", async () => {
    let up = false;
    mockFetch((url) => (!up ? "down" : url.endsWith("/auth/grant-token") ? token : completed));
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
    up = true;
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayNoAnswer);
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
    expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("paid");
  });

  it.each(["Expired", "Declined", "Cancelled", "Failed"])(
    "a payment reported as %s after execute refused is failed",
    async (transactionStatus) => {
      bkash({ externalCode: "2056" }, { paymentId: ID, transactionStatus });
      expect((await settlePayment(BKASH, ID, "5060.00", noted)).state).toBe("failed");
    },
  );

  it.each([
    // What bKash says after Cancel and after a wrong PIN alike: not told apart (issue 2267).
    ["2056", "Initiated", undefined],
    ["2023", "Initiated", "failed"],
    ["2056", "Declined", "failed"],
    ["2056", "Cancelled", "cancelled"],
  ])("execute says %s, the query %s: the reason is %s", async (code, transactionStatus, reason) => {
    bkash({ externalCode: code }, { paymentId: ID, transactionStatus });
    expect(await settlePayment(BKASH, ID, "5060.00", noted)).toEqual({ state: "failed", reason });
  });

  it("an unknown status stays open", async () => {
    bkash({ externalCode: "2056" }, { paymentId: ID, transactionStatus: "Authorized" });
    await expect(settlePayment(BKASH, ID, "5060.00", noted)).rejects.toThrow(GatewayError);
  });

  it("looking only (a session being dropped) never executes the payment", async () => {
    const calls = bkash(completed, completed);
    expect((await settlePayment(BKASH, ID, "5060.00", null)).state).toBe("paid");
    jest.restoreAllMocks();
    const later = bkash(completed, initiated);
    // Not executed by us, not completed there: no money moved.
    expect((await settlePayment(BKASH, ID, "5060.00", null)).state).toBe("pending");
    expect([...calls, ...later].some((c) => c.url.endsWith("/payment/execute"))).toBe(false);
  });
});

describe("text for the gateway's page", () => {
  it("is trimmed, cut to whole characters, and the fallback when nothing is left", () => {
    const letters = "x".repeat(49);
    expect(text(`  ${letters}\u{1F600}`, 50, "Customer")).toBe(letters);
    expect(text("Ra\0him", 50, "Customer")).toBe("Rahim");
    expect(text(`${letters}কি`, 50, "Customer")).toBe(`${letters}ক`);
    for (const none of ["", "  ", "\0", null, 1, {}]) expect(text(none, 50, "Dhaka")).toBe("Dhaka");
    expect(text(null, 3, "Dhaka")).toBe("Dha");
  });
});

describe("what a gateway is told about the shopper", () => {
  type Start = { start(cfg: object, input: object): Promise<unknown> };
  const input = (shopper: object) => ({ ref: REF, amount: "5060.00", locale: "en", shopper });

  const ssl = async (shopper: object) => {
    const calls = mockFetch(() => ({
      status: "SUCCESS",
      GatewayPageURL: "https://sandbox.sslcommerz.com/pay",
    }));
    const provider = new SslcommerzPaymentProvider({}) as unknown as Start;
    await provider.start({ mode: "sandbox", values: SSL }, input(shopper));
    const sent = new URLSearchParams(String(calls.at(-1)!.init.body));
    return { email: sent.get("cus_email"), phone: sent.get("cus_phone") };
  };
  const payer = async (phone: unknown) => {
    const calls = mockFetch((url) =>
      url.endsWith("/auth/grant-token")
        ? { statusCode: "0000", id_token: fake("idtoken"), expires_in: 3600 }
        : { paymentId: "TR1", bkashURL: "https://sandbox.payment.bkash.com/?paymentId=TR1" },
    );
    const provider = new BkashPaymentProvider({}) as unknown as Start;
    await provider.start({ mode: "sandbox", values: BKASH }, input({ phone }));
    return JSON.parse(String(calls.at(-1)!.init.body)).payerReference;
  };

  it("an email or phone number goes whole or not at all", async () => {
    const at50 = `${"a".repeat(37)}@example.test`;
    expect(at50).toHaveLength(50);
    expect(await ssl({ email: ` ${at50} `, phone: "+880 1700-000000" })).toEqual({
      email: at50,
      phone: "+880 1700-000000",
    });
    const host = new URL(storefrontUrl("en", "return")).hostname;
    const none = { email: `customer@${host}`, phone: "00000000000" };
    expect(await ssl({ email: `a${at50}`, phone: "0".repeat(21) })).toEqual(none);
    expect(await ssl({ email: "a\0b@example.test", phone: 1 })).toEqual(none);
    expect(await ssl({})).toEqual(none);
  });

  it("the bKash payer reference is never empty and never part of a number", async () => {
    const own = REF.slice(0, 20);
    expect(await payer("01700000000")).toBe("01700000000");
    expect(await payer("<01700&000000>")).toBe("01700000000");
    for (const none of ["<>&", " < ", "", undefined, {}, "0".repeat(21)]) {
      expect(await payer(none)).toBe(own);
    }
  });
});
