import { GATEWAYS } from "../gateways";
import { publicSessionData, sessionStartData } from "../session-data";

describe("payment session data in store answers", () => {
  const data = { redirect_url: "https://gateway.test/pay", ref: "r", amount: "1.00", other: 1 };

  it.each(GATEWAYS.map((g) => g.provider_id))("%s: the payment page, while pending", (id) => {
    const session = { provider_id: id, status: "pending", data };
    expect(publicSessionData(session)).toEqual({ redirect_url: data.redirect_url });
    for (const status of ["captured", "authorized", "error", "canceled", undefined]) {
      expect(publicSessionData({ ...session, status })).toEqual({});
    }
  });

  it("nothing for any other provider, or when there is no page", () => {
    for (const provider_id of [
      "pp_system_default",
      "pp_showroom_default",
      "pp_new_one",
      undefined,
    ]) {
      expect(publicSessionData({ provider_id, status: "pending", data })).toEqual({});
    }
    const provider_id = GATEWAYS[0].provider_id;
    for (const none of [null, undefined, "text", [], {}, { redirect_url: { a: 1 } }]) {
      expect(publicSessionData({ provider_id, status: "pending", data: none })).toEqual({});
    }
  });
});

describe("payment session start", () => {
  const clean = (body: unknown) => {
    const req = { body };
    const next = jest.fn();
    sessionStartData(req as never, {} as never, next);
    expect(next).toHaveBeenCalledWith();
    return req.body;
  };

  it("keeps locale and shopper only", () => {
    const start = { locale: "bn", shopper: { name: "Test" } };
    expect(clean({ provider_id: "p", data: { ...start, amount: "1", other: {} } })).toEqual({
      provider_id: "p",
      data: start,
    });
  });

  it("leaves a body without data as it is", () => {
    for (const body of [undefined, { provider_id: "p" }, { provider_id: "p", data: null }]) {
      expect(clean(body)).toEqual(body);
    }
  });
});
