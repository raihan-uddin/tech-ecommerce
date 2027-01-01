import { generateKeyPairSync } from "node:crypto";
import {
  mockNagad,
  NAGAD_KEYS,
  NAGAD_LIVE,
  NAGAD_SANDBOX,
  PAYER_NUMBER,
} from "../../../../integration-tests/helpers/nagad-mock";
import { GatewayError, GatewayUnclear } from "../gateways";
import {
  checkPayment,
  createPayment,
  nagadTime,
  readPrivateKey,
  readPublicKey,
  type NagadConfig,
} from "../nagad";

// Nagad Online Payment API Integration Guide v3.3 (API v-0.2.0) against the mock gateway on
// this machine. The RSA keys are made for the test run; no request leaves the test.
const CFG: NagadConfig = { mode: "sandbox", signature: "sha256", ...NAGAD_KEYS };
const ORDER = "GHJKMNPQRSTVWXYZ0123";
const payment = {
  order_id: ORDER,
  amount: "5060.00",
  callback_url: "https://shop.test/checkout/payment/return",
  locale: "EN" as const,
};

describe("Nagad", () => {
  let nagad: Awaited<ReturnType<typeof mockNagad>>;
  beforeEach(async () => {
    nagad = await mockNagad();
  });
  afterEach(() => nagad.close());

  it("initializes, places the order for our amount and only redirects to Nagad", async () => {
    const created = await createPayment(CFG, payment);
    const { ref, order } = nagad.only();
    expect(created).toEqual({
      payment_ref_id: ref,
      redirect_url: `http://sandbox.mynagad.com:10060/check-out/${ref}`,
    });
    expect(order).toMatchObject({
      orderId: ORDER,
      amount: "5060.00",
      callback: "https://shop.test/checkout/payment/return",
    });
    const [init, complete] = nagad.requests;
    expect(init!.path).toBe(
      `/remote-payment-gateway-1.0/api/dfs/check-out/initialize/${NAGAD_KEYS.merchant_id}/${ORDER}`,
    );
    expect(init!.query.get("locale")).toBe("EN");
    expect(init!.headers).toMatchObject({
      "x-km-ip-v4": NAGAD_KEYS.server_ip,
      "x-km-client-type": "PC_WEB",
      "x-km-api-version": "v-0.2.0",
    });
    expect(JSON.parse(init!.body).dateTime).toMatch(/^\d{14}$/);
    expect(complete!.path).toBe(`/remote-payment-gateway-1.0/api/dfs/check-out/complete/${ref}`);
    // Nothing readable about the order travels outside sensitiveData.
    expect(Object.keys(JSON.parse(complete!.body)).sort()).toEqual([
      "merchantCallbackURL",
      "sensitiveData",
      "signature",
    ]);
    expect(nagad.hosts.every((h) => h === NAGAD_SANDBOX)).toBe(true);
  });

  it("uses the live host in live mode", async () => {
    const created = await createPayment({ ...CFG, mode: "live" }, payment);
    expect(created.redirect_url).toBe(
      `https://channel.mynagad.com/check-out/${created.payment_ref_id}`,
    );
    expect(nagad.hosts.every((h) => h === NAGAD_LIVE)).toBe(true);
  });

  it.each([
    ["live", "http://channel.mynagad.com/check-out/X"],
    ["live", "https://mynagad.com.evil.test/check-out/X"],
    ["sandbox", "http://evil.test/check-out/X"],
    ["sandbox", "javascript:alert(1)"],
  ] as const)("in %s mode never sends the shopper to %s", async (mode, page) => {
    nagad.state.page = page;
    await expect(createPayment({ ...CFG, mode }, payment)).rejects.toThrow(GatewayError);
  });

  it("reads the keys with or without the BEGIN/END lines", async () => {
    const wrap = (kind: string, key: string) =>
      `-----BEGIN ${kind} KEY-----\n${key.replace(/(.{64})/g, "$1\n")}\n-----END ${kind} KEY-----\n`;
    const pem = {
      ...CFG,
      merchant_private_key: wrap("PRIVATE", NAGAD_KEYS.merchant_private_key),
      nagad_public_key: wrap("PUBLIC", NAGAD_KEYS.nagad_public_key),
    };
    await expect(createPayment(pem, payment)).resolves.toMatchObject({
      payment_ref_id: expect.any(String),
    });
  });

  it("takes RSA keys of 2048 bits or more only", () => {
    const pair = (modulusLength: number) => {
      const made = generateKeyPairSync("rsa", {
        modulusLength,
        publicKeyEncoding: { type: "spki", format: "der" },
        privateKeyEncoding: { type: "pkcs8", format: "der" },
      });
      return [
        readPrivateKey(made.privateKey.toString("base64")),
        readPublicKey(made.publicKey.toString("base64")),
      ];
    };
    expect(pair(1024)).toEqual([null, null]);
    expect(pair(3072)).toEqual([expect.anything(), expect.anything()]);
  });

  it("a challenge too long to be sealed: a clear error, and nothing is ordered", async () => {
    // Fits Nagad's sealed answer, but not ours with the order in it.
    nagad.state.paymentReferenceId = "REF";
    nagad.state.challenge = "A".repeat(150);
    await expect(createPayment(CFG, payment)).rejects.toThrow(
      new GatewayError("the request to Nagad cannot be sealed with its key"),
    );
    expect(nagad.requests).toHaveLength(1);
  });

  it("logs Nagad's error code, never its free text", async () => {
    nagad.state.refuse = PAYER_NUMBER;
    await expect(createPayment(CFG, payment)).rejects.toThrow(
      new GatewayError("Nagad refused the request (no code)"),
    );
    nagad.state.refuse = "16_0006_999";
    await expect(createPayment(CFG, payment)).rejects.toThrow("(16_0006_999)");
  });

  it("signs with SHA-1 when the setting says so (the guide's own wording)", async () => {
    await nagad.close();
    nagad = await mockNagad({ digest: "sha1" });
    await expect(createPayment(CFG, payment)).rejects.toThrow(
      "Nagad refused the request (16_0006_058)",
    );
    await expect(
      createPayment(
        { ...CFG, signature: "sha1" },
        { ...payment, order_id: "GHJKMNPQRSTVWXYZ0124" },
      ),
    ).resolves.toMatchObject({ payment_ref_id: expect.any(String) });
  });

  it("refuses an answer that Nagad did not sign", async () => {
    nagad.state.forgeSignature = true;
    await expect(createPayment(CFG, payment)).rejects.toThrow(
      "Nagad's answer is not signed with Nagad's key",
    );
    // Nothing was ordered on the strength of it.
    expect(nagad.sent("/check-out/complete/" + nagad.only().ref)).toHaveLength(0);
  });

  it("wrong keys: clear errors that never hold a key", async () => {
    const errors = await Promise.all(
      [
        { ...CFG, merchant_private_key: "not a key" },
        { ...CFG, nagad_public_key: "not a key" },
        // Somebody else's public key: Nagad cannot decrypt what we send.
        { ...CFG, nagad_public_key: NAGAD_KEYS.merchant_private_key },
        { ...CFG, merchant_id: "000000000000000" },
      ].map((cfg) =>
        createPayment(cfg, payment).then(
          () => new Error("accepted"),
          (e: Error) => e,
        ),
      ),
    );
    for (const err of errors) {
      expect(err).toBeInstanceOf(GatewayError);
      expect(err.message).not.toContain(NAGAD_KEYS.merchant_private_key.slice(0, 40));
    }
    expect(errors.map((e) => e.message)).toEqual([
      "the Nagad merchant private key cannot be read",
      "the Nagad public key cannot be read",
      "the Nagad public key cannot be read",
      "Nagad refused the request (16_0006_004)",
    ]);
  });

  describe("payment status", () => {
    let ask: { payment_ref_id: string; order_id: string; amount: string };
    beforeEach(async () => {
      const created = await createPayment(CFG, payment);
      ask = { payment_ref_id: created.payment_ref_id, order_id: ORDER, amount: "5060.00" };
    });

    it("paid only on Success for our merchant, order, reference and amount", async () => {
      nagad.only().order.status = "Success";
      const paid = await checkPayment(CFG, ask);
      expect(paid).toEqual({
        state: "paid",
        data: { issuer_payment_ref: "70IZV6G7", paid_amount: "5060.00" },
      });
      expect(JSON.stringify(paid)).not.toContain(PAYER_NUMBER);

      expect(await checkPayment(CFG, { ...ask, amount: "5060.01" })).toEqual({ state: "mismatch" });
      expect(await checkPayment(CFG, { ...ask, order_id: "SOMEOTHERORDER" })).toEqual({
        state: "mismatch",
      });
      nagad.state.reportAmount = "1.00";
      expect(await checkPayment(CFG, ask)).toEqual({ state: "mismatch" });
    });

    it("keeps the issuer's reference only as short text", async () => {
      nagad.only().order.status = "Success";
      const kept = async (issuerPaymentRefNo: unknown) => {
        nagad.state.issuerPaymentRefNo = issuerPaymentRefNo;
        const paid = await checkPayment(CFG, ask);
        return paid.state === "paid" ? paid.data.issuer_payment_ref : paid.state;
      };
      expect(await kept("7".repeat(5000))).toBe("7".repeat(200));
      expect(await kept({ a: 1 })).toBeUndefined();
    });

    it.each([
      ["Cancelled", "failed", "cancelled"],
      ["Aborted", "failed", undefined],
      ["Failed", "failed", "failed"],
      ["Fraud", "failed", "failed"],
      ["InvalidRequest", "failed", "failed"],
      ["UnKnownFailed", "failed", "failed"],
      ["OrderInitiated", "pending", undefined],
      ["Ready", "pending", undefined],
      ["InProgress", "pending", undefined],
    ])("%s is %s, the reason %s", async (status, state, reason) => {
      nagad.only().order.status = status;
      expect(await checkPayment(CFG, ask)).toEqual({ state, reason });
    });

    it.each(["OtpSent", "PinGiven", "PartialCancelled", "SomethingNew"])(
      "%s: nobody can say, never 'not paid' (#521)",
      async (status) => {
        nagad.only().order.status = status;
        await expect(checkPayment(CFG, ask)).rejects.toThrow(GatewayUnclear);
      },
    );

    it("throws (the payment stays open) when Nagad cannot answer or does not know it", async () => {
      await expect(checkPayment(CFG, { ...ask, payment_ref_id: "UNKNOWN" })).rejects.toThrow(
        "Nagad could not report the payment (16_0006_055)",
      );
      nagad.state.failNext.set("/verify/payment/", "lost");
      await expect(checkPayment(CFG, ask)).rejects.toThrow("Nagad did not answer");
      nagad.state.down = true;
      await expect(checkPayment(CFG, ask)).rejects.toThrow(GatewayError);
    });
  });

  it("writes Nagad's clock as Bangladesh time", () => {
    expect(nagadTime(new Date("2026-12-24T20:30:05Z"))).toBe("20261225023005");
  });
});
