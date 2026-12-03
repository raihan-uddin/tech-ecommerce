import {
  codCalls,
  codStatus,
  courierName,
  isCodOrder,
  isPickupOrder,
  pickupReady,
  shipmentBody,
  trackingUrlError,
  waitingForCourier,
  withCodCall,
  withPickupReady,
} from "../orders";

const call = (outcome: "confirmed" | "no_answer") => ({
  at: "2026-12-10T05:00:00Z",
  by: "rafi@shop.test",
  outcome,
  note: "",
});

describe("COD confirmation calls", () => {
  it("appends calls and keeps every other metadata key", () => {
    const m1 = withCodCall({ source: "web" }, call("no_answer"));
    const m2 = withCodCall(m1, call("confirmed"));
    expect(m2.source).toBe("web");
    expect(codCalls(m2).map((c) => c.outcome)).toEqual(["no_answer", "confirmed"]);
  });
  it("the latest call is the state; no call yet = null", () => {
    expect(codStatus(withCodCall(null, call("no_answer")))).toBe("no_answer");
    expect(codStatus({})).toBeNull();
    expect(codStatus({ cod_call: "junk" })).toBeNull();
  });
});

describe("pickup ready", () => {
  it("sets and clears without losing other keys", () => {
    const ready = withPickupReady({ cod_call: [] }, { at: "t", by: "b" });
    expect(pickupReady(ready)).toEqual({ at: "t", by: "b" });
    expect(ready.cod_call).toEqual([]);
    expect(pickupReady(withPickupReady(ready, null))).toBeNull();
  });
});

describe("order kind", () => {
  it("COD = Medusa system provider; pickup = store-pickup option type", () => {
    expect(isCodOrder(["pp_system_default"])).toBe(true);
    expect(isCodOrder(["pp_showroom_default"])).toBe(false);
    expect(isPickupOrder(["store-pickup"])).toBe(true);
    expect(isPickupOrder(["delivery-dhaka", undefined])).toBe(false);
  });
});

describe("manual courier", () => {
  it("only packed, unshipped, not cancelled fulfilments wait for a courier", () => {
    expect(
      waitingForCourier([
        { id: "a" },
        { id: "b", shipped_at: "t" },
        { id: "c", canceled_at: "t" },
      ]).map((f) => f.id),
    ).toEqual(["a"]);
  });
  it("tracking link must be a full https link when given", () => {
    expect(trackingUrlError("")).toBeNull();
    expect(trackingUrlError("https://steadfast.com.bd/t/123")).toBeNull();
    expect(trackingUrlError("steadfast.com.bd/t/123")).toMatch(/https/);
  });
  it("builds Medusa's shipment body: tracking label + courier in additional_data", () => {
    expect(
      shipmentBody(
        {
          id: "ful_1",
          items: [
            { line_item_id: "li_1", quantity: 2 },
            { line_item_id: null, quantity: 1 },
          ],
        },
        " Steadfast ",
        " SF123 ",
        "https://x.test/SF123",
      ),
    ).toEqual({
      items: [{ id: "li_1", quantity: 2 }],
      labels: [{ tracking_number: "SF123", tracking_url: "https://x.test/SF123", label_url: "" }],
      additional_data: { courier: "Steadfast" },
    });
  });
  it("reads the courier name from the fulfilment", () => {
    expect(courierName({ id: "f", metadata: { courier: "RedX" } })).toBe("RedX");
    expect(courierName({ id: "f" })).toBeNull();
  });
});
