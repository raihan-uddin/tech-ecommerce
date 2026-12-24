import { eventHash, keptPayload } from "../gateway-events";

describe("payment notifications kept (#438)", () => {
  const ipn = { tran_id: "REF", status: "VALID", amount: "5060.00", card_no: "432155******7979" };

  it("the same signature is the same event, in either case; another signature is another", () => {
    expect(eventHash("0A1B2C")).toBe(eventHash("0a1b2c"));
    expect(eventHash("0a1b2c")).toMatch(/^[0-9a-f]{64}$/);
    expect(eventHash("0a1b2d")).not.toBe(eventHash("0a1b2c"));
  });

  it("keeps only the allowed fields, as capped text", () => {
    const fields = { ...ipn, cus_phone: "x", verify_sign: "abc", tran_date: "d".repeat(900) };
    expect(keptPayload(fields, ["tran_id", "status", "tran_date", "val_id"])).toEqual({
      tran_id: "REF",
      status: "VALID",
      tran_date: "d".repeat(200),
    });
    expect(keptPayload({ tran_id: { a: 1 } }, ["tran_id"])).toEqual({});
  });
});
