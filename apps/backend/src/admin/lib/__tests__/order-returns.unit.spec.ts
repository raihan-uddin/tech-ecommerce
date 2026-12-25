import bn from "../../../../../storefront/messages/bn.json";
import en from "../../../../../storefront/messages/en.json";
import { CUSTOMER_TEXTS, returnAction, type OrderReturnView } from "../order-returns";

const row = (over: Partial<OrderReturnView>): OrderReturnView => ({
  id: "return_1",
  state: "asked",
  begun_at: "2026-12-13T06:00:00.000Z",
  message: null,
  by_customer: true,
  partly_received: false,
  shown: true,
  ...over,
});

describe("order returns card", () => {
  it("previews the storefront's own texts, word for word", () => {
    for (const [lang, m] of [
      ["en", en.returnRequest] as const,
      ["bn", bn.returnRequest] as const,
    ]) {
      for (const state of ["declined", "closed", "finished"] as const) {
        expect(CUSTOMER_TEXTS[state][lang]).toBe(m.state[state]);
      }
      expect(CUSTOMER_TEXTS.message[lang]).toBe(m.message);
    }
  });

  it("offers one action per state, and none for a return staff began themselves", () => {
    expect(returnAction(row({}))).toBe("decline");
    expect(returnAction(row({ state: "accepted" }))).toBe("cancel");
    expect(returnAction(row({ state: "accepted", by_customer: false }))).toBeNull();
    expect(returnAction(row({ state: "declined" }))).toBe("edit");
    expect(returnAction(row({ state: "closed" }))).toBe("edit");
    expect(returnAction(row({ state: "received", by_customer: false }))).toBe("finish");
    expect(returnAction(row({ state: "finished" }))).toBe("reopen");
  });
});
