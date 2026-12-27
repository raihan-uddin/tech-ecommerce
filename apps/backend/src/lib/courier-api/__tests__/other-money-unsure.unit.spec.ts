import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../../seed-store";
import { otherMoneyUnsure } from "../booking";

// Whether money of another method may still arrive beside cash on delivery (issue 2094).

const BKASH = "pp_bkash_default";
const session = (status: string, provider_id = BKASH) => ({ id: "s1", provider_id, status });
const payment = (state: object, provider_id = BKASH) => ({
  amount: 2000,
  provider_id,
  payment_session_id: "s1",
  ...state,
});
const unsure = (payment_sessions: object[], payments: object[] = []) =>
  otherMoneyUnsure({ payment_collections: [{ payment_sessions, payments }] } as never);

describe("otherMoneyUnsure", () => {
  it("started and without a result: also when the gateway answers later", () => {
    for (const status of ["pending", "requires_more", "pending_authorization", "authorized"]) {
      expect([status, unsure([session(status)])]).toEqual([status, true]);
    }
  });

  it("refused or cancelled: that money does not arrive", () => {
    for (const status of ["error", "canceled"]) expect(unsure([session(status)])).toBe(false);
  });

  it("paid with another amount: not certain until somebody looked, or a payment says it", () => {
    const wrong = { ...session("error"), data: { mismatch: true } };
    expect(unsure([wrong])).toBe(true);
    expect(unsure([wrong], [payment({ captured_at: "2026-12-24T00:00:00Z" })])).toBe(false);
  });

  it("with a payment, the payment says it", () => {
    const at = "2026-12-24T00:00:00Z";
    const s = [session("authorized")];
    expect(unsure(s, [payment({})])).toBe(true);
    expect(unsure(s, [payment({ captured_at: at })])).toBe(false);
    expect(unsure(s, [payment({ canceled_at: at })])).toBe(false);
  });

  it("cash on delivery itself never counts, an open showroom payment does", () => {
    expect(unsure([session("authorized", COD_PROVIDER)], [payment({}, COD_PROVIDER)])).toBe(false);
    expect(unsure([session("pending", COD_PROVIDER)])).toBe(false);
    expect(unsure([], [payment({}, SHOWROOM_PROVIDER)])).toBe(true);
    expect(otherMoneyUnsure({})).toBe(false);
  });
});
