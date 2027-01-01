import { describe, expect, it } from "vitest";
import {
  otherAddresses,
  otherAddressesIn,
  unlinked,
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

  it.each([
    // The browser reads another website than the eye, or not every app the same one.
    ...["\\", "\\x", "\\@x", "|", ",x", "\u201dx", '"', "<", ")x", "&", ";", "_", "%2e"].map(
      (c) => `https://other.com${c}.shop.example/pay`,
    ),
    ...[
      "\u200b",
      "\u2060",
      "\u0001",
      "\u0085",
      "\u202e",
      "\uff0f",
      "\u2044",
      "\uff3c",
      "\u2100",
    ].map((c) => `https://other.com${c}.shop.example`),
    "https://a:b@other.com\\.shop.example",
    "other.com\u200b.shop.example",
    "https://{store_name}.shop.example",
    "https://shop.example%2eother.com",
    "https://shop.example:other.com",
    "https://shop.example:443@other.com",
    "https://shop.example,a@other.com",
    "https:other.com",
    "https:/other.com",
    "https:\\\\other.com",
    "https:///other.com",
    "https://3232235777/",
    "https://[::1]/",
    // A second address after the shop's own.
    "shop.example:https://other.com/pay",
    "shop.example:other.com",
    "shop.example/>other.com",
    ...["<", '"', "|", ",", ")", "\u0964", "\u200b", "\u2192", ""].map(
      (c) => `https://shop.example/${c}https://other.com/pay`,
    ),
    "https://shop.example,https://other.com",
    "https://shop.example:80https://other.com",
    "https://shop.example/#https://other.com",
    "https://shop.example{store_name}",
    "shop.example.{store_name}",
    // Something attached to a name.
    ...[
      "-এ",
      "এ",
      "_",
      "-",
      "\ufe0f",
      "\u034f",
      "\u3164",
      "\u0981/pay",
      "\u200d/pay",
      "{courier}",
    ].map((c) => `other.com${c}`),
    ...[
      ".\u{1F4A9}.la",
      ".中国",
      "দোকান",
      "-рф",
      ",.рф",
      "&.рф",
      "+.рф",
      "-এ",
      "*.other.com",
      "$x.other.com",
      ":80.рф",
      ":@other.com",
    ].map((c) => `https://shop.example${c}/pay`),
    "shop.example.\u{1F4A9}.la",
    "shop.example.рф",
    "other.com²",
    "i❤.ws",
    "💩.la/pay",
    "other💩.la",
    "1️⃣.ws",
    ...["💩", "→", "—", "।", "”", "…", "•"].map((c) => `shop.example${c}.la/pay`),
    "https://💩.la/pay",
    "ধন্যবাদ।shop.example",
    "other.ভাৰত/pay",
    "shop.example.ভাৰত",
    "other\u2065.com",
    "www.{store_name}",
    "10.0.0.1এ",
    // Other scripts, and what only looks like an email address.
    "other.онлайн/pay",
    "other.рф",
    "other.中国",
    "other.ভারত",
    "other.c\u043em",
    "x@other.com/pay",
    "@other.com/pay",
    "//x@other.com/pay",
    "mailto:x@other.com?body={order_no}",
    "other.com@shop.example/pay",
  ])("refuses %j", (text) => expect(found(text)).toHaveLength(1));

  it.each([
    "৳1.500",
    "e.g.",
    "10.30am",
    "10.30-5.30",
    "মো.রহিম",
    "01.02.2027",
    "shop.example-এ",
    "shop.exampleএ যান।",
    "https://shop.example। ধন্যবাদ, (https://shop.example), https://shop.example:443/a",
    "shop.example.ধন্যবাদ",
    "shop.example-এ যান",
    "ধন্যবাদ ❤ shop.example",
    "ধন্যবাদ ❤. ৳1.500",
    "ক্যামেরা—2.8 মিমি। পণ্য—নতুন",
    "“shop.example” — shop.example। shop.example💩 shop.example…",
    "info@shop.example-এ লিখুন, or info@shop.example? Yes: info@shop.example: now",
    "https://shop.example/track?u=https://other.com",
    "https://shop.example/{order_no}",
    "অর্ডার {order_no}.ধন্যবাদ",
    "Order no.{order_no}, {store_name}.",
    "ক্\u200dষ ☎\ufe0f \u{1F468}\u200d\u{1F467} 24/7 U.S.A Ph.D v1.2.3.4",
    "https://",
  ])("takes %j", (text) => expect(found(text)).toEqual([]));

  it("takes a long text without a stop", () => {
    const parts = [
      "a",
      "a.",
      "a-",
      "a@",
      "a.b@",
      "bb.",
      "1.",
      "é.",
      "💩",
      "💩.",
      "—",
      "...",
      "https://",
      "https:",
    ];
    parts.push(
      "{order_no}.",
      "https://shop.example/,",
      "shop.example,",
      "a@b.co,",
      "\u200b",
      "ক্\u200d",
    );
    for (const part of parts) {
      const text = part.repeat(100_000 / part.length);
      for (const check of [found, unlinked]) {
        const start = performance.now();
        check(text);
        expect([part, performance.now() - start < 1500]).toEqual([part, true]);
      }
    }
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

describe("names and addresses in an email", () => {
  /** Nothing is lost: the same letters, digits and signs, only spaces more. */
  const same = (text: string) => text.replace(/\s/g, "");

  it.each([
    ["S.M.Karim", "S.M. Karim"],
    ["A.K.M.Rahim", "A.K.M. Rahim"],
    ["Engr.Md.Rahim", "Engr. Md. Rahim"],
    ["Md.Abdul.Karim", "Md. Abdul. Karim"],
    ["Most.Fatema", "Most. Fatema"],
    ["Mohd.Ali", "Mohd. Ali"],
    ["Sk.Jamal", "Sk. Jamal"],
    ["Rahim.Uddin", "Rahim. Uddin"],
    ["মো.Rahim", "মো. Rahim"],
    ["12/A R.K.Mission Road", "12/A R.K. Mission Road"],
    ["House-12,Road-5.Dhanmondi", "House-12,Road-5. Dhanmondi"],
    ["B.B.Road", "B.B. Road"],
    ["P.O.Savar", "P.O. Savar"],
    ["Vill.Rampur", "Vill. Rampur"],
    ["Near St.Joseph School", "Near St. Joseph School"],
    ["Rd.No.5", "Rd. No.5"],
    ["S.A.Paribahan", "S.A. Paribahan"],
    ["M.2.NVMe ½ ™ ²", "M.2. NVMe ½ ™ ²"],
    ["3½.Road", "3½. Road"],
    ["Cable²/Rd.No", "Cable²/Rd. No"],
    ["other.com²", "other. com²"],
    ["ｏｔｈｅｒ．ｃｏｍ", "ｏｔｈｅｒ. ｃｏｍ"],
    ["other.com/pay", "other. com/pay"],
    ["i❤.ws 💩.la/pay", "i❤. ws 💩. la/pay"],
    ["https://💩.la/pay", "https: //💩. la/pay"],
    ["other.ভাৰত", "other. ভাৰত"],
    ["M/S S.M.Traders C/O Karim, Sales @ Shop", "M/S S.M. Traders C/O Karim, Sales @ Shop"],
    ["https://other.com/pay", "https: //other. com/pay"],
    ["https://other．com/pay", "https: //other. com/pay"],
    ["oth\u200ber\u2065.com", "other. com"],
    ["10.0.0.1/pay", "10.0.0. 1/pay"],
    ["x@other.com/pay", "x other. com/pay"],
    ["র\u200d্যাব.com", "র\u200d্যাব. com"],
  ])("%j is written %j", (text, written) => expect(unlinked(text)).toBe(written));

  it.each([
    "মো.রহিম",
    "ডা. করিম, বাড়ি নং ১২/ক, রোড ৫, ধানমন্ডি",
    "ক্\u200dষ ½ ™ ² ২.৮ মিমি, 2.8mm, Cat 6, CCTV @ home",
    "A. K. M. Fazlul Haque",
    "House 12, Road 5, Block C",
  ])("%j stays", (text) => expect(unlinked(text)).toBe(text));

  it("loses nothing of many usual names and addresses", () => {
    const titles =
      "Md. Mst. Most. Mohd. Engr. Dr. Adv. Prof. Alhaj. Sk. S.M. A.K.M. A.B.M. মো. মোছা. ডা. এ.কে.এম. শেখ.";
    const names =
      "Rahim Karim Uddin Islam Hossain Begum Akter Chowdhury Sarkar রহিম করিম হোসেন বেগম";
    const before =
      "Vill. P.O. P.S. Dist. Rd. R.K. B.B. Flat-4B. H.No.12, House-7,Road-3. Near.St. গ্রাম. পোঃ.";
    const places = "Dhanmondi Mirpur Savar Rampur Sadar Cumilla Road Sarani সাভার মিরপুর রোড";
    const texts = (first: string, last: string) =>
      first
        .split(" ")
        .flatMap((a) => last.split(" ").flatMap((b) => [`${a}${b}`, `${a} ${b}`, `${a}${b}.${b}`]));
    for (const text of [...texts(titles, names), ...texts(before, places)]) {
      const written = unlinked(text);
      expect(same(written)).toBe(same(text));
      expect(otherAddresses(written, [])).toEqual([]);
    }
  });

  it("leaves no address, however it is written", () => {
    const dots = [
      "．",
      "。",
      "｡",
      "\u2024",
      "﹒",
      "\u200b.",
      ".\u2065",
      ".\u00ad",
      ".\u034f",
      ".\ufe0f",
    ];
    for (const dot of dots) {
      for (const text of [
        `other${dot}com/pay`,
        `https://other${dot}com`,
        `https：／／other${dot}com`,
      ]) {
        const written = unlinked(text);
        expect(written.normalize("NFKC")).toMatch(/other\. com/);
        expect(otherAddresses(written, [])).toEqual([]);
      }
    }
  });
});
