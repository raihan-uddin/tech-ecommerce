import { describe, expect, it } from "vitest";
import {
  otherAddresses,
  otherAddressesIn,
  type NotificationsSettings,
} from "../src/notifications.ts";

const HOSTS = ["shop.example"];
const found = (text: string) => otherAddresses(text, HOSTS);

describe("web addresses typed in a message", () => {
  it.each([
    "",
    "Hi {customer_name}, order {order_no} is ৳1,250.50. Thank you.",
    "Follow your parcel: {tracking_url}.",
    "{tracking_url}",
    "https://shop.example",
    "https://shop.example. Thank you",
    "(http://SHOP.example/bn/track?a=b.html#x)",
    "www.shop.example/page.html, shop.example",
    "https://media.shop.example:443/a",
    "Write to help.desk@gmail.com or help@other.co.uk.",
    "Lens 2.8mm, v1.2, 10.30 a.m., e.g. 4 x 2 TB",
    "মো. রহিম, ডা.করিম। ধন্যবাদ।",
  ])("nothing in %j", (text) => expect(found(text)).toEqual([]));

  it.each([
    ["Pay at https://other.example/pay?x=1.", "https://other.example/pay?x=1"],
    ["other.com", "other.com"],
    ["Pay (www.other.com)", "www.other.com"],
    ["OTHER.COM/a", "OTHER.COM/a"],
    ["//other.com", "other.com"],
    ["hxxp://other", "hxxp://other"],
    ["http://localhost/a", "http://localhost/a"],
    ["http://10.0.0.1/a", "http://10.0.0.1/a"],
    ["10.0.0.1/a", "10.0.0.1/a"],
    // Looks like the shop's own.
    ["https://shop.example.other.com", "https://shop.example.other.com"],
    ["https://shop.example@other.com/", "https://shop.example@other.com"],
    ["https://shop.example\\@other.com", "https://shop.example\\@other.com"],
    ["https://myshop.example", "https://myshop.example"],
    ["shop.example,other.com", "other.com"],
    ["ftp://shop.example", "ftp://shop.example"],
    // Written another way.
    ["other\u200b.com", "other.com"],
    ["other。com", "other.com"],
    ["ｏｔｈｅｒ．ｃｏｍ", "other.com"],
    ["দোকান.বাংলা", "দোকান.বাংলা"],
    ["xn--abc.xn--p1ai", "xn--abc.xn--p1ai"],
    // With a variable.
    ["{store_name}.com/{order_no}", "{store_name}.com/{order_no}"],
    ["https://{courier}/a", "https://{courier}/a"],
    ["https://other.com/?o={order_no}", "https://other.com/?o={order_no}"],
  ])("%j has %j", (text, address) => expect(found(text)).toEqual([address]));

  it("takes a long text without a stop", () => {
    const start = Date.now();
    for (const part of ["a", "a.", "a-", "https://", "{order_no}."]) found(part.repeat(4000));
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it("an address that is saved already stays usable, only there", () => {
    const sms = (en: string, event = "order_placed"): NotificationsSettings => ({
      templates: { [event]: { sms: { enabled: true, body: { en, bn: "" } } } },
    });
    const saved = sms("See https://other.com/a.");
    const check = (next: NotificationsSettings) => otherAddressesIn(next, HOSTS, saved);
    expect(check(saved)).toEqual([]);
    expect(check(sms("Hello. See https://other.com/a. Thanks"))).toEqual([]);
    expect(check(sms("No address"))).toEqual([]);
    expect(check(sms("See https://other.com/b"))).toEqual([
      { event: "order_placed", channel: "sms", address: "https://other.com/b" },
    ]);
    expect(check(sms("See https://other.com/a", "order_edited"))).toHaveLength(1);
    expect(otherAddressesIn(saved, HOSTS)).toHaveLength(1);
    expect(otherAddressesIn(null, HOSTS)).toEqual([]);
  });
});
