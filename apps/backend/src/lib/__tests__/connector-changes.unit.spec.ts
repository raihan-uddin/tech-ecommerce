import { connectorChanges, connectorParts, riskyEmailChanges } from "../connector-changes";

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
  });

  it("tells before the save what may stop the emails, not another sender name", () => {
    const email = { provider: "brevo", mode: "live", from_email: "a@shop.test", from_name: "S" };
    const risky = (change: object, keys: string[] = []) =>
      riskyEmailChanges(email, { ...email, ...change }, keys);
    expect(risky({ from_name: "T", reply_to: "b@shop.test" })).toEqual([]);
    expect(risky({ from_name: "T" }, ["api_key"])).toEqual(["email:keys", "email:details"]);
    expect(risky({ from_email: "b@shop.test" })).toEqual(["email:details"]);
    expect(risky({ from_name: "" })).toEqual(["email:off", "email:details"]);
    expect(risky({ mode: "sandbox" })).toEqual(["email:sandbox"]);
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
