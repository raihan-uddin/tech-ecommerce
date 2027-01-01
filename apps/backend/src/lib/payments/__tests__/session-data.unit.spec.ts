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

  it("says that the gateway was asked and did not answer, while pending (issue 2270)", () => {
    const session = { provider_id: GATEWAYS[0].provider_id, status: "pending" };
    const told = (no_answer: unknown, status = "pending") =>
      publicSessionData({ ...session, status, data: { ref: "r", no_answer } });
    expect(told(true)).toEqual({ no_answer: true });
    expect([told(false), told("yes"), told(true, "error")]).toEqual([{}, {}, {}]);
  });

  it("says why a payment failed, and nothing else of it (issue 2267)", () => {
    const told = (failed_reason: unknown, status = "error") =>
      publicSessionData({
        provider_id: GATEWAYS[0].provider_id,
        status,
        data: { ...data, failed_reason },
      });
    expect(told("cancelled")).toEqual({ failed_reason: "cancelled" });
    expect(told("failed")).toEqual({ failed_reason: "failed" });
    expect([told(null), told("other"), told("failed", "canceled")]).toEqual([{}, {}, {}]);
    expect(told("failed", "pending")).toEqual({ redirect_url: data.redirect_url });
  });

  it("says that the shop has to check the payment, whatever else is kept (issue 2267)", () => {
    const told = (mismatch: unknown, status = "error") =>
      publicSessionData({
        provider_id: GATEWAYS[0].provider_id,
        status,
        data: { ...data, mismatch, failed_reason: null },
      });
    expect(told(true)).toEqual({ needs_check: true });
    expect([told(false), told("yes"), told(true, "canceled")]).toEqual([{}, {}, {}]);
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

  const provider_id = GATEWAYS[0].provider_id;
  const shopper = {
    name: "Test",
    email: "shopper@example.test",
    phone: "01700000000",
    address: "Road 1",
    city: "Dhaka",
  };
  const started = (data: unknown, provider: unknown = provider_id) =>
    (clean({ provider_id: provider, data }) as { data: unknown }).data;

  it.each(GATEWAYS.map((g) => g.provider_id))("%s: keeps what the checkout sends", (id) => {
    for (const locale of ["en", "bn"]) {
      expect(started({ locale, shopper, amount: "1", other: {} }, id)).toEqual({ locale, shopper });
    }
  });

  it("keeps nothing for any other provider", () => {
    for (const id of ["pp_system_default", "pp_showroom_default", "pp_new_one", [provider_id], 1]) {
      expect(started({ locale: "bn", shopper }, id)).toEqual({});
    }
  });

  it("limits the language and the shopper's texts to their shape and length", () => {
    const long = "x".repeat(50_000);
    for (const locale of [long, "", 1, null, ["bn"], { bn: 1 }]) {
      expect(started({ locale })).toEqual({});
    }
    expect(started({ shopper: { ...shopper, name: long, other: long } })).toEqual({
      shopper: { ...shopper, name: "x".repeat(200) },
    });
    expect(
      started({ shopper: { name: { a: long }, phone: 1, city: null, email: [long] } }),
    ).toEqual({ shopper: {} });
    for (const not of [long, 1, null, [shopper]]) expect(started({ shopper: not })).toEqual({});
  });

  it("a cut text can always be stored", () => {
    const name = (text: string) =>
      (started({ shopper: { name: text } }) as { shopper: { name: string } }).shopper.name;
    const letters = "x".repeat(199);
    expect(name(`${letters}\u{1F600}`)).toBe(letters);
    expect(name(`${letters.slice(1)}\u{1F600}`)).toBe(`${letters.slice(1)}\u{1F600}`);
    expect(name("Ra\0him")).toBe("Rahim");
    // Cut between a consonant and its vowel sign: what is left is whole characters.
    expect(name(`${letters}কি`)).toBe(`${letters}ক`);
    expect(name("রহিম উদ্দিন")).toBe("রহিম উদ্দিন");
  });

  it("an email or a phone number that is not whole is left out, never changed", () => {
    for (const part of ["a\0b", "a\ud83d", "x".repeat(201)]) {
      expect(
        started({ shopper: { ...shopper, email: `${part}@example.test`, phone: `${part}017` } }),
      ).toEqual({ shopper: { name: "Test", address: "Road 1", city: "Dhaka" } });
    }
  });

  it("leaves a body without data as it is", () => {
    for (const body of [undefined, { provider_id: "p" }, { provider_id: "p", data: null }]) {
      expect(clean(body)).toEqual(body);
    }
  });
});
