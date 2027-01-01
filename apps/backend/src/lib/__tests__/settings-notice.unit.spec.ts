import { changedParts, without } from "../settings-notice";

describe("which parts of a setting an Owner hears about", () => {
  it("names the contact details, links, addresses and messages that changed", () => {
    const business = {
      trading_name: { en: "Shop", bn: "" },
      hotline: "01700000000",
      phones: [{ label: "sales", number: "01700000001" }],
      emails: { info: "a@shop.test", sales: null, support: null },
      social: { facebook: "https://fb.test/a" },
      address: { maps_url: "https://maps.test/?q=1", en: { street: "1" } },
    };
    const changed = (next: object) => changedParts("business", business, { ...business, ...next });
    expect(changed({})).toEqual([]);
    expect(changed({ trading_name: { en: "Other", bn: "" } })).toEqual([]);
    expect(changed({ hotline: "01700000009", phones: [] })).toEqual(["hotline", "phones"]);
    expect(changed({ emails: { ...business.emails, sales: "b@shop.test" } })).toEqual([
      "emails.sales",
    ]);
    // Only after the "?": the activity log does not keep that part.
    expect(changed({ address: { maps_url: "https://maps.test/?q=2" } })).toEqual([
      "address.maps_url",
    ]);

    const links = (pathao?: string) => ({ tracking_url_templates: pathao ? { pathao } : {} });
    expect(changedParts("couriers", links("https://a.test"), links())).toEqual(["pathao"]);
    expect(changedParts("couriers", null, links("https://a.test"))).toEqual(["pathao"]);
    expect(changedParts("order_alerts", null, { emails: ["a@shop.test"] })).toEqual(["emails"]);
    const message = (en: string) => ({ templates: { order_placed: { sms: { body: { en } } } } });
    expect(changedParts("notifications", message("a"), message("b"))).toEqual(["order_placed"]);
    expect(changedParts("notifications", message("a"), message("a"))).toEqual([]);
    expect(changedParts("stock", { a: 1 }, { a: 2 })).toEqual([]);
  });

  it("compares addresses without their case", () => {
    expect(without(["A@shop.test", "b@shop.test"], ["a@Shop.test"])).toEqual(["b@shop.test"]);
    expect(without(null, ["a@shop.test"])).toEqual([]);
  });
});
