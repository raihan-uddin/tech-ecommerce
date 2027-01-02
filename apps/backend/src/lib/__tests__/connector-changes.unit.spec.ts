import { connectorChanges, connectorParts } from "../connector-changes";

describe("what the Owners hear about a payment gateway or the email service", () => {
  it("names the kind of change, and nothing when nothing changed", () => {
    const off = { enabled: "off", mode: "sandbox", username: "u" };
    const on = { ...off, enabled: "on" };
    expect(connectorChanges("bkash", off, off, [])).toEqual([]);
    expect(connectorChanges("bkash", off, on, [])).toEqual(["bkash:on"]);
    expect(connectorChanges("bkash", on, { mode: "sandbox", username: "u" }, [])).toEqual([
      "bkash:off",
    ]);
    expect(connectorChanges("bkash", off, { ...off, mode: "live" }, [])).toEqual(["bkash:live"]);
    expect(connectorChanges("bkash", on, { ...on, username: "x" }, [])).toEqual(["bkash:details"]);
    expect(connectorChanges("bkash", on, on, ["app_key"])).toEqual(["bkash:keys"]);
    expect(connectorChanges("bkash", null, {}, ["app_key"])).toEqual(["bkash:keys"]);
  });

  it("email without a required box is off", () => {
    const rest = { provider: "brevo", mode: "live", from_email: "a@shop.test" };
    const email = { ...rest, from_name: "S" };
    expect(connectorChanges("email", email, rest, [])).toEqual(["email:off", "email:details"]);
    expect(connectorChanges("email", rest, email, [])).toEqual(["email:on", "email:details"]);
    expect(connectorChanges("email", email, { ...email, mode: "sandbox" }, [])).toEqual([
      "email:sandbox",
    ]);
    for (const change of [
      { from_name: "T" },
      { from_email: "b@shop.test" },
      { reply_to: "c@d.test" },
    ])
      expect(connectorChanges("email", email, Object.assign({}, email, change), [])).toEqual([
        "email:details",
      ]);
  });

  it("leaves the other integrations out", () => {
    expect(connectorChanges("pathao", { mode: "off" }, { mode: "live" }, ["x"])).toEqual([]);
    expect(connectorChanges("nope", null, {}, ["x"])).toEqual([]);
  });

  it("makes one row for each, in both languages", () => {
    expect(connectorParts(["bkash:off", "email:sandbox", "bkash:on"])).toEqual([
      {
        label: {
          en: "Integration: bKash (tokenised checkout)",
          bn: "ইন্টিগ্রেশন: bKash (tokenised checkout)",
        },
        value: { en: "switched off, switched on", bn: "বন্ধ করা হয়েছে, চালু করা হয়েছে" },
      },
      expect.objectContaining({
        value: { en: "put in test mode", bn: "টেস্ট মোডে নেওয়া হয়েছে" },
      }),
    ]);
  });
});
