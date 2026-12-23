import { mockSslcommerz, SSL_KEYS } from "../../../../integration-tests/helpers/sslcommerz-mock";
import { GatewayError } from "../gateways";
import {
  initiateRefund,
  ipnIsGenuine,
  ipnSignature,
  refundState,
  type SslConfig,
} from "../sslcommerz";

// SSLCOMMERZ v4.00 (https://developer.sslcommerz.com/docs): IPN signature and refund API,
// against the mock gateway on this machine. Fake keys; no request leaves the test.
const CFG: SslConfig = { mode: "sandbox", ...SSL_KEYS };
const REF = "01JABCDEFGHJKMNPQRSTVWXYZ0";

describe("SSLCOMMERZ IPN signature", () => {
  // The sample IPN of the documents, with the documents' sandbox store "testbox" / "qwerty".
  const sample: Record<string, string> = {
    tran_id: "5a16c68b23783",
    val_id: "1711231900331kHP17lnrr9T8Gt",
    amount: "100",
    card_type: "VISA-Dutch Bangla",
    store_amount: "97",
    card_no: "425272XXXXXX3456",
    bank_tran_id: "1711231900331S0R8atkhAZksmM",
    status: "VALID",
    tran_date: "2017-11-23 18:59:55",
    currency: "BDT",
    card_issuer: "Standard Chartered Bank",
    card_brand: "VISA",
    card_issuer_country: "Bangladesh",
    card_issuer_country_code: "BD",
    store_id: "testbox",
    verify_key:
      "amount,bank_tran_id,base_fair,card_brand,card_issuer,card_issuer_country,card_issuer_country_code,card_no,card_type,currency,currency_amount,currency_rate,currency_type,risk_level,risk_title,status,store_amount,store_id,tran_date,tran_id,val_id,value_a,value_b,value_c,value_d",
    cus_fax: "01711111111",
    currency_type: "BDT",
    currency_amount: "100.00",
    currency_rate: "1.0000",
    base_fair: "0.00",
    value_a: "ref001_A",
    value_b: "ref002_B",
    value_c: "ref003_C",
    value_d: "ref004_D",
    risk_level: "0",
    risk_title: "Safe",
  };
  const store: SslConfig = { mode: "sandbox", store_id: "testbox", store_password: "qwerty" };
  // What SSLCOMMERZ's own PHP library (SSLCOMMERZ_hash_verify) computes for these fields.
  const VENDOR_SIGNATURE = "5d85439a798f2adabc7163bbdb5df1b9";

  it("is the signature SSLCOMMERZ's own library computes", () => {
    expect(ipnSignature(sample, "qwerty")).toBe(VENDOR_SIGNATURE);
    expect(ipnIsGenuine(store, { ...sample, verify_sign: VENDOR_SIGNATURE })).toBe(true);
    expect(ipnIsGenuine(store, { ...sample, verify_sign: VENDOR_SIGNATURE.toUpperCase() })).toBe(
      true,
    );
  });

  it.each([
    ["a changed amount", { amount: "1" }],
    ["a changed status", { status: "FAILED" }],
    ["another transaction", { tran_id: "5a16c68b23784" }],
    ["another store", { store_id: "otherbox" }],
    ["no signature", { verify_sign: undefined }],
    ["an empty signature", { verify_sign: "" }],
    // Signed, but the fields we act on are left out of what was signed.
    ["a verify_key without tran_id", { verify_key: "amount,status,store_id" }],
  ])("refuses %s", (_name, change) => {
    const fields = { ...sample, verify_sign: VENDOR_SIGNATURE, ...change };
    expect(ipnIsGenuine(store, fields)).toBe(false);
  });

  it("refuses a signature made with another store password", () => {
    const fields = { ...sample, verify_sign: ipnSignature(sample, "guess") };
    expect(ipnIsGenuine(store, fields)).toBe(false);
    // An attacker who shortens verify_key and signs it themselves still needs the password.
    const short = { ...sample, verify_key: "tran_id,status,store_id" };
    expect(ipnIsGenuine(store, { ...short, verify_sign: ipnSignature(short, "guess") })).toBe(
      false,
    );
  });
});

describe("SSLCOMMERZ refunds", () => {
  let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
  const refund = {
    bank_tran_id: `bank-${REF}`,
    refund_trans_id: `${REF}R1`,
    amount: "150.00",
    remarks: "Order refund",
    refe_id: REF,
  };

  beforeEach(async () => {
    ssl = await mockSslcommerz();
    ssl.attempt(REF, { status: "VALID", amount: "2000.00" });
  });
  afterEach(() => ssl.close());

  it("asks with the documented parameters and returns SSLCOMMERZ's reference", async () => {
    const sent = await initiateRefund(CFG, refund);
    expect(sent).toEqual({ refund_ref_id: ssl.state.refunds[0]!.refund_ref_id });
    const [req] = ssl.requests;
    expect(req!.method).toBe("GET");
    expect(Object.fromEntries(req!.query)).toEqual({
      bank_tran_id: `bank-${REF}`,
      refund_trans_id: `${REF}R1`,
      refund_amount: "150.00",
      refund_remarks: "Order refund",
      refe_id: REF,
      store_id: SSL_KEYS.store_id,
      store_passwd: SSL_KEYS.store_password,
      format: "json",
    });
    expect(await refundState(CFG, sent.refund_ref_id)).toMatchObject({ status: "processing" });
    ssl.state.refunds[0]!.status = "refunded";
    expect(await refundState(CFG, sent.refund_ref_id)).toMatchObject({ status: "refunded" });
  });

  it("the same refund sent again is the same refund, not a second one", async () => {
    ssl.state.failNext.set("merchantTransIDvalidationAPI.php", "lost");
    await expect(initiateRefund(CFG, refund)).rejects.toThrow("SSLCOMMERZ did not answer");
    const again = await initiateRefund(CFG, refund);
    expect(ssl.state.refunds).toHaveLength(1);
    expect(again.refund_ref_id).toBe(ssl.state.refunds[0]!.refund_ref_id);
  });

  it("a refusal carries SSLCOMMERZ's reason and never the store password", async () => {
    const err = await initiateRefund(CFG, { ...refund, amount: "2000.01" }).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.message).toBe("SSLCOMMERZ refused the refund: Invalid refund amount");
    const wrong = await initiateRefund({ ...CFG, store_password: "wrong-pw" }, refund).catch(
      (e) => e,
    );
    expect(wrong.message).toBe("SSLCOMMERZ refused the request (FAILED)");
    ssl.state.down = true;
    const down = await initiateRefund(CFG, refund).catch((e) => e);
    expect(down).toBeInstanceOf(GatewayError);
    for (const e of [err, wrong, down]) expect(e.message).not.toContain(SSL_KEYS.store_password);
    await expect(refundState(CFG, "unknown")).rejects.toThrow(GatewayError);
  });
});
