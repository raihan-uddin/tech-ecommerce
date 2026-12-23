import { eventHash, keptPayload } from "../gateway-events";

describe("payment notifications kept (#438)", () => {
  const ipn = { tran_id: "REF", status: "VALID", amount: "5060.00", card_no: "432155******7979" };

  it("the same notification is the same event whatever the field order; any change is another", () => {
    const again = { card_no: ipn.card_no, amount: "5060.00", status: "VALID", tran_id: "REF" };
    expect(eventHash(again)).toBe(eventHash(ipn));
    expect(eventHash(ipn)).toMatch(/^[0-9a-f]{64}$/);
    expect(eventHash({ ...ipn, amount: "5060.01" })).not.toBe(eventHash(ipn));
    expect(eventHash({ ...ipn, extra: "" })).not.toBe(eventHash(ipn));
    // Two fields can never be read as one.
    expect(eventHash({ a: 'x","b":"y' })).not.toBe(eventHash({ a: "x", b: "y" }));
  });

  it("keeps the fields without the dropped ones, as capped text", () => {
    expect(keptPayload({ ...ipn, verify_sign: "abc" }, ["card_no", "verify_sign"])).toEqual({
      amount: "5060.00",
      status: "VALID",
      tran_id: "REF",
    });
    const big = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`k${i}`, "v".repeat(900)]),
    );
    const kept = keptPayload({ ...big, n: 5, list: ["a", "b"] }, []);
    expect(Object.keys(kept)).toHaveLength(80);
    expect(Object.values(kept).every((v) => typeof v === "string" && v.length <= 300)).toBe(true);
  });
});
