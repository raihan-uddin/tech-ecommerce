import { mockSslcommerz, SSL_KEYS } from "../../../../integration-tests/helpers/sslcommerz-mock";
import { createHash, randomBytes } from "node:crypto";
import { GatewayError, GatewayNoAnswer } from "../gateways";
import {
  initiateRefund,
  ipnIsGenuine,
  ipnSignature,
  refundState,
  signedFields,
  type SslConfig,
} from "../sslcommerz";

// SSLCOMMERZ v4.00 (https://developer.sslcommerz.com/docs): IPN signature and refund API,
// against the mock gateway on this machine. Fake keys; no request leaves the test.
const CFG: SslConfig = { mode: "sandbox", ...SSL_KEYS };
const REF = "01JABCDEFGHJKMNPQRSTVWXYZ0";

describe("SSLCOMMERZ IPN signature", () => {
  // A store made for this run: no real or documented credential is in the test.
  const store: SslConfig = {
    mode: "sandbox",
    store_id: `store${randomBytes(4).toString("hex")}`,
    store_password: randomBytes(12).toString("hex"),
  };
  // The fields of the sample IPN in SSLCOMMERZ's documents.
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
    store_id: store.store_id,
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
  const md5 = (v: string) => createHash("md5").update(v).digest("hex");
  /**
   * SSLCOMMERZ's own library (SSLCOMMERZ_hash_verify), written out again step by step: take
   * the verify_key fields, add store_passwd = md5(password), ksort, join "k=v&", md5. With the
   * documents' sandbox store this gives 5d85439a798f2adabc7163bbdb5df1b9, as the PHP does.
   */
  const vendorSignature = (fields: Record<string, string>, password: string) => {
    const pairs: [string, string][] = fields
      .verify_key!.split(",")
      .map((k) => [k, fields[k] ?? ""] as [string, string]);
    pairs.push(["store_passwd", md5(password)]);
    pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return md5(pairs.map(([k, v]) => `${k}=${v}`).join("&"));
  };
  const VENDOR_SIGNATURE = vendorSignature(sample, store.store_password);

  it("is the signature SSLCOMMERZ's own library computes", () => {
    expect(ipnSignature(sample, store.store_password)).toBe(VENDOR_SIGNATURE);
    expect(ipnIsGenuine(store, { ...sample, verify_sign: VENDOR_SIGNATURE })).toBe(true);
    expect(ipnIsGenuine(store, { ...sample, verify_sign: VENDOR_SIGNATURE.toUpperCase() })).toBe(
      true,
    );
  });

  it("cannot be forged by naming store_passwd among the signed fields", () => {
    // The attack of the security review: the IPN brings its own store_passwd and lists it in
    // verify_key, then signs with that value. No knowledge of the real password is needed.
    const theirs = randomBytes(8).toString("hex");
    const forged: Record<string, string> = {
      status: "VALID",
      store_id: store.store_id,
      tran_id: sample.tran_id!,
      store_passwd: theirs,
      verify_key: "status,store_id,store_passwd,tran_id",
    };
    forged.verify_sign = md5(
      `status=VALID&store_id=${store.store_id}&store_passwd=${theirs}&tran_id=${sample.tran_id}`,
    );
    expect(ipnIsGenuine(store, forged)).toBe(false);
    // Our own password hash always wins over a field of that name, whatever verify_key says.
    expect(ipnSignature(forged, store.store_password)).not.toBe(forged.verify_sign);
    expect(ipnSignature(forged, store.store_password)).toBe(
      ipnSignature({ ...forged, store_passwd: theirs + "0" }, store.store_password),
    );
    // Even correctly signed, an IPN that names store_passwd in verify_key is refused.
    const named = { ...sample, verify_key: sample.verify_key + ",store_passwd" };
    const signed = { ...named, verify_sign: ipnSignature(named, store.store_password) };
    expect(ipnIsGenuine(store, signed)).toBe(false);
  });

  it.each([
    ["a changed amount", { amount: "1" }],
    ["a changed status", { status: "FAILED" }],
    ["another transaction", { tran_id: "5a16c68b23784" }],
    ["another store", { store_id: "otherbox" }],
    [
      "a verify_key that names store_passwd",
      { verify_key: "status,store_id,store_passwd,tran_id" },
    ],
    ["no signature", { verify_sign: undefined }],
    ["an empty signature", { verify_sign: "" }],
    // Signed, but the fields we act on are left out of what was signed.
    ["a verify_key without tran_id", { verify_key: "amount,status,store_id" }],
  ])("refuses %s", (_name, change) => {
    const fields = { ...sample, verify_sign: VENDOR_SIGNATURE, ...change };
    expect(ipnIsGenuine(store, fields)).toBe(false);
  });

  it("a field moved into its neighbour's value keeps the signature and is refused all the same", () => {
    const { bank_tran_id: real, ...rest } = sample;
    const moved: Record<string, string> = {
      ...rest,
      amount: `${sample.amount}&bank_tran_id=${real}`,
      verify_key: sample.verify_key!.replace("bank_tran_id,", ""),
      bank_tran_id: "SOMETHING-ELSE",
      verify_sign: VENDOR_SIGNATURE,
    };
    // SSLCOMMERZ's rule itself cannot tell the two apart.
    expect(ipnSignature(moved, store.store_password)).toBe(VENDOR_SIGNATURE);
    expect(ipnIsGenuine(store, moved)).toBe(false);
  });

  it("takes a genuine notification with a '&' in a bank's name, not one that hides a field in it", () => {
    const sign = (fields: Record<string, string>) => ({
      ...fields,
      verify_sign: ipnSignature(fields, store.store_password),
    });
    const withBank = (card_issuer: string) =>
      sign({ ...sample, card_issuer, verify_key: `${sample.verify_key},card_issuer` });
    for (const bank of ["HONGKONG & SHANGHAI BANKING CORP", "A&B Bank", "Bank &"]) {
      expect([bank, ipnIsGenuine(store, withBank(bank))]).toEqual([bank, true]);
    }
    for (const bank of ["X&status=VALID", "X&=1", "X & Y&amount=1"]) {
      expect([bank, ipnIsGenuine(store, withBank(bank))]).toEqual([bank, false]);
    }
    // The same signed text read with a "&" in a field's name.
    const genuine = withBank("HONGKONG & SHANGHAI");
    const verify_key = `${sample.verify_key},card_issuer`.replace("status", " SHANGHAI&status");
    expect(ipnIsGenuine(store, { ...genuine, verify_key })).toBe(false);
  });

  it("only the signed fields are read from a notification", () => {
    const fields = { ...sample, verify_sign: VENDOR_SIGNATURE, junk: "1" };
    expect(ipnIsGenuine(store, fields)).toBe(true);
    const signed = signedFields(fields);
    expect(signed).toMatchObject({ tran_id: sample.tran_id, bank_tran_id: sample.bank_tran_id });
    for (const name of ["junk", "cus_fax", "verify_sign", "verify_key"]) {
      expect(signed).not.toHaveProperty(name);
    }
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
    tran_id: REF,
    refund_trans_id: "R0123456789ABCDEF01234567",
    amount: "150.00",
    remarks: "Order refund",
    known: [] as string[],
  };

  beforeEach(async () => {
    ssl = await mockSslcommerz();
    ssl.attempt(REF, { status: "VALID", amount: "2000.00" });
  });
  afterEach(() => ssl.close());

  it("asks with the documented parameters, checks the refund is this payment's, returns its reference", async () => {
    const sent = await initiateRefund(CFG, refund);
    expect(sent).toEqual({ refund_ref_id: ssl.state.refunds[0]!.refund_ref_id });
    const [req, query] = ssl.requests;
    expect(req!.method).toBe("GET");
    expect(Object.fromEntries(req!.query)).toEqual({
      bank_tran_id: `bank-${REF}`,
      refund_trans_id: refund.refund_trans_id,
      refund_amount: "150.00",
      refund_remarks: "Order refund",
      refe_id: REF,
      store_id: SSL_KEYS.store_id,
      store_passwd: SSL_KEYS.store_password,
      format: "json",
    });
    // "Query refund status" for the returned reference, before anything is recorded.
    expect(query!.query.get("refund_ref_id")).toBe(sent.refund_ref_id);
    expect(await refundState(CFG, sent.refund_ref_id)).toMatchObject({ status: "processing" });
    ssl.state.refunds[0]!.status = "refunded";
    expect(await refundState(CFG, sent.refund_ref_id)).toMatchObject({ status: "refunded" });
  });

  it("no answer is unknown", async () => {
    ssl.state.failNext.set("merchantTransIDvalidationAPI.php", "lost");
    await expect(initiateRefund(CFG, refund)).rejects.toBeInstanceOf(GatewayNoAnswer);
    expect(ssl.state.refunds).toHaveLength(1);
  });

  it("'already initiated', or a reference we hold, is never recorded as this refund", async () => {
    const first = await initiateRefund(CFG, refund);
    const other = { ...refund, refund_trans_id: "R999999999999999999999999", amount: "20.00" };
    ssl.state.refundInProgress = true;
    await expect(initiateRefund(CFG, other)).rejects.toBeInstanceOf(GatewayNoAnswer);
    ssl.state.refundInProgress = false;
    ssl.state.refundAnswer = { refund_ref_id: first.refund_ref_id };
    await expect(
      initiateRefund(CFG, { ...other, known: [first.refund_ref_id] }),
    ).rejects.toBeInstanceOf(GatewayNoAnswer);
  });

  it.each([
    ["names another bank transaction", { refundAnswer: { bank_tran_id: "bank-OTHER" } }],
    ["names another transaction", { refundAnswer: { trans_id: "OTHER" } }],
    ["is for another amount", { refundAnswer: { refund_amount: "1.00" } }],
    ["has no reference", { refundAnswer: { refund_ref_id: "" } }],
    ["has an unknown status", { refundAnswer: { status: "queued" } }],
    ["comes without APIConnect", { refundAnswer: { APIConnect: "" } }],
    ["is for another transaction when asked again", { refundQueryAnswer: { tran_id: "OTHER" } }],
    ["is cancelled when asked again", { refundQueryAnswer: { status: "cancelled" } }],
    ["cannot be confirmed (no answer to the status query)", { refundQueryDown: true }],
  ])("an accepted refund that %s is not recorded as sent: unknown", async (_name, change) => {
    Object.assign(ssl.state, change);
    await expect(initiateRefund(CFG, refund)).rejects.toBeInstanceOf(GatewayNoAnswer);
  });

  it("a refusal carries SSLCOMMERZ's reason and never the store password", async () => {
    const err = await initiateRefund(CFG, { ...refund, amount: "2000.01" }).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).not.toBeInstanceOf(GatewayNoAnswer);
    expect(err.message).toBe("SSLCOMMERZ refused the refund: Invalid refund amount");
    const wrong = await initiateRefund({ ...CFG, store_password: "wrong-pw" }, refund).catch(
      (e) => e,
    );
    expect(wrong.message).toBe("SSLCOMMERZ refused the request (FAILED)");
    ssl.state.down = true;
    const down = await initiateRefund(CFG, refund).catch((e) => e);
    expect(down).toBeInstanceOf(GatewayNoAnswer);
    for (const e of [err, wrong, down]) expect(e.message).not.toContain(SSL_KEYS.store_password);
    await expect(refundState(CFG, "unknown")).rejects.toThrow(GatewayError);
  });
});
