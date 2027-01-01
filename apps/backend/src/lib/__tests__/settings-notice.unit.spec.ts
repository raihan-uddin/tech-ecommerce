import { changedParts, fromTo, without } from "../settings-notice";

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
    // The same value in another order of keys, as the database returns it.
    const sms = (body: object, enabled = true) => ({
      templates: { order_placed: { sms: { enabled, body } } },
    });
    const same = {
      templates: { order_placed: { sms: { body: { bn: "b", en: "a" }, enabled: true } } },
    };
    expect(changedParts("notifications", same, sms({ en: "a", bn: "b" }))).toEqual([]);
    expect(changedParts("notifications", same, sms({ en: "a", bn: "b" }, false))).toEqual([
      "order_placed",
    ]);
    expect(changedParts("notifications", message("a"), sms({ en: "a", bn: "" }))).toEqual([
      "order_placed", // switched on by hand, where nothing was saved before
    ]);
    const empty = { templates: { order_placed: { sms: { body: { en: "", bn: null } } } } };
    expect(changedParts("notifications", empty, null)).toEqual([]);
    const phones = (...numbers: string[]) => ({
      phones: numbers.map((number) => ({ label: "sales", number })),
    });
    const keys = { phones: [{ number: "017", label: "sales" }] };
    expect(changedParts("business", keys, phones("017"))).toEqual([]);
    // The first number is the one customers see first; the order of the alert list means nothing.
    expect(changedParts("business", phones("017", "018"), phones("018", "017"))).toEqual([
      "phones",
    ]);
    const list = (...emails: string[]) => ({ emails });
    expect(
      changedParts("order_alerts", list("a@x.test", "b@x.test"), list("b@x.test", "a@x.test")),
    ).toEqual([]);
    expect(changedParts("stock", { a: 1 }, { a: 2 })).toEqual([]);
  });

  const once = { saves: 1, values: [], more: 0 };

  it("says that a value is too long to show, never that nothing changed", () => {
    const long = "a".repeat(600);
    expect(fromTo(`${long}1`, `${long}2`, once).en).toMatch(/^changed \(too long/);
    expect(fromTo("017", "018", once)).toEqual({ en: "017 → 018", bn: "017 → 018" });
    const sales = (number: string) => [{ label: "sales", number }];
    expect(fromTo(sales("017"), sales("018"), once)).toEqual({
      en: "Sales: 017 → Sales: 018",
      bn: "সেলস: 017 → সেলস: 018",
    });
    expect(fromTo(null, "017", once).bn).toBe("ফাঁকা → 017");
  });

  it("names what was there in between when a value was set back", () => {
    expect(fromTo("017", "017", { saves: 5, values: ["019", "018", null], more: 2 })).toEqual({
      en: "017: changed and set back (saved 5 times). In between: 019; 018; empty; and 2 more",
      bn: "017: বদলে আবার আগের মতো করা হয়েছে (5 বার সেভ হয়েছে)। মাঝখানে ছিল: 019; 018; ফাঁকা; এবং আরও 2টি",
    });
  });

  it("shows where a link leads first, and never as a link", () => {
    const { en, bn } = fromTo(
      "https://www.example.com@other.example.com/a",
      "https://maps.example.com/url?…",
      once,
    );
    expect(en).toMatch(/^other\. ?example\. com \(https: /);
    expect(en).toContain("→ maps. example. com (");
    expect(en).toContain("; the end of the link is not shown here: see the settings)");
    expect(bn).toContain("; লিংকের শেষের অংশ এখানে দেখানো হয়নি: সেটিংসে দেখুন)");
    expect(en).not.toMatch(/https:\/\/|example\.com/);
    expect(fromTo("a@shop.test", "b.com@mail.example.com", once).en).toBe(
      "a@shop. test → b. com@mail. example. com",
    );
    expect(fromTo(null, "ftp://www.example.com/a", once).en).toMatch(
      /^empty → www\. example\. com \(ftp: /,
    );
    const same = "https://maps.example.com/url?…";
    expect(fromTo(same, same, once).en).toMatch(/only the end of the link was changed$/);
    // Another link in between, and then perhaps another end: not "set back".
    const again = fromTo(same, same, { saves: 2, values: ["https://x.example.com/"], more: 0 });
    expect(again.en).toContain(": changed; the part shown here is now as before (saved 2 times). ");
    expect(again.bn).toContain(": বদলানো হয়েছে; এখানে দেখানো অংশটি এখন আগের মতোই আছে (2 বার ");
    expect(again.en).not.toContain("set back");
    const longest = `https://example.com/${"a".repeat(480)}`;
    expect(fromTo(null, longest, once).en).toContain("a".repeat(480));
  });

  it("compares addresses without their case", () => {
    expect(without(["A@shop.test", "b@shop.test"], ["a@Shop.test"])).toEqual(["b@shop.test"]);
    expect(without(null, ["a@shop.test"])).toEqual([]);
  });
});
