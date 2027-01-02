import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FetchError } from "@medusajs/js-sdk";
import { moneyOfOrder, refundOpen } from "../../../lib/erase-refusals";
import * as notArrived from "../../../lib/not-arrived";
import { TOO_MANY_LEVELS, TOO_MANY_PARTS, UNREADABLE_TEXT } from "../../../lib/plain-path";
import { assertSaneTiers } from "../../../lib/quantity-prices";
import { assertCardFitsNewPrice } from "../../../workflows/pricing/set-variant-shop-price";
import {
  belowMarginMessage,
  BELOW_ZERO,
  FEWER_PIECES,
  MORE_PIECES,
  NEEDS_COST_VIEW,
  NOT_CONVERTED,
  ORDER_NEEDS_COST_VIEW,
  OTHER_CURRENCY,
  orderBelowMarginMessage,
  PHOTO_DELETED_MESSAGE,
  PHOTO_FILE_BUSY_MESSAGE,
  PHOTOS_BUSY_MESSAGE,
  PRICE_LIST_CHANGED_MESSAGE,
  PRICE_TWICE,
  PRODUCT_CHANGED_MESSAGE,
  PROMOTION_BUSY_MESSAGE,
  PROMOTION_CHANGED_MESSAGE,
  RULED_PRICE,
} from "../../../lib/price-margin-text";
import { specialPriceMessage } from "../../../lib/special-prices";
import { errorText, isBelowMargin, isMarginRefusal, isRoleRefusal, photosNotSaved } from "../sdk";

/** The source of the courier messages: a text we translate must be one it sends. */
const booking = readFileSync(join(__dirname, "../../../lib/courier-api/booking.ts"), "utf8");
const erase = readFileSync(join(__dirname, "../../../lib/personal-data.ts"), "utf8");

/** The refusals on a customer's page, with the sentences the source joins with `+`. */
const phonepass = readFileSync(join(__dirname, "../../../lib/phonepass.ts"), "utf8").replace(
  /" \+\n\s*"/g,
  "",
);

describe("prices below the minimum margin (issue 2435)", () => {
  const sent = (message: string) => new FetchError(message, "Conflict", 409);

  it("knows the server's own sentence, names the products in both languages", () => {
    const err = sent(belowMarginMessage("Dome camera (CAM-A), Bullet and 4 more"));
    expect(isBelowMargin(err)).toBe(true);
    expect(isMarginRefusal(err)).toBe(true);
    expect(errorText(err).bn).toContain("Dome camera (CAM-A), Bullet এবং আরও 4টি।");
  });

  it("knows the sentence for a price typed on an order, in both languages", () => {
    const err = sent(orderBelowMarginMessage("Dome camera (CAM-A), Bullet and 4 more"));
    expect(isBelowMargin(err)).toBe(false);
    expect(isMarginRefusal(err)).toBe(true);
    expect(errorText(err).bn).toContain("Dome camera (CAM-A), Bullet এবং আরও 4টি।");
  });

  it("adds what to do for more and for fewer pieces, in both languages", () => {
    const more = "আরও পিস দিতে চাইলে";
    const fewer = "কম পিস দিতে চাইলে";
    for (const message of [orderBelowMarginMessage("Dome"), ORDER_NEEDS_COST_VIEW]) {
      for (const [help, added] of [
        ["", []],
        [` ${MORE_PIECES}`, [more]],
        [` ${FEWER_PIECES}`, [fewer]],
        [` ${MORE_PIECES} ${FEWER_PIECES}`, [more, fewer]],
      ] as const) {
        const err = sent(message + help);
        expect(isMarginRefusal(err)).toBe(true);
        const { bn } = errorText(err);
        expect([more, fewer].filter((text) => bn.includes(text))).toEqual(added);
        expect(bn).toMatch(/^[\u0980-\u09ff][^A-Z]*(Dome[^A-Z]*)?$/);
      }
    }
  });

  it.each([
    BELOW_ZERO,
    NOT_CONVERTED,
    OTHER_CURRENCY,
    NEEDS_COST_VIEW,
    ORDER_NEEDS_COST_VIEW,
    RULED_PRICE,
    PRICE_TWICE,
  ])("knows a refusal that the Owner's reason does not help: %s", (message) => {
    const err = sent(message);
    expect(isBelowMargin(err)).toBe(false);
    expect(isMarginRefusal(err)).toBe(true);
    expect(errorText(err).bn).toMatch(/^[\u0980-\u09ff]/);
  });

  it("names the products whose special price would go, in both languages", () => {
    const err = sent(specialPriceMessage("Dome camera (CAM-A), No. 5. Cable and 2 more"));
    expect(isBelowMargin(err)).toBe(false);
    expect(isMarginRefusal(err)).toBe(true);
    expect(errorText(err).en).toContain("of: Dome camera (CAM-A), No. 5. Cable and 2 more.");
    expect(errorText(err).bn).toContain("মুছে যেত: Dome camera (CAM-A), No. 5. Cable এবং আরও 2টি।");
  });

  // Issue 2429: Medusa's own pages meet the first one only; they send no version.
  it("says in both languages that a promotion or a price list is being saved or changed", () => {
    expect(isMarginRefusal(sent(PROMOTION_BUSY_MESSAGE))).toBe(true);
    for (const message of [
      PROMOTION_BUSY_MESSAGE,
      PROMOTION_CHANGED_MESSAGE,
      PRICE_LIST_CHANGED_MESSAGE,
    ]) {
      expect(errorText(sent(message)).bn).toMatch(/^[\u0980-\u09ff]/);
    }
  });

  it("says in both languages that photos were not saved (issue 2482)", () => {
    const changed = photosNotSaved(sent(PRODUCT_CHANGED_MESSAGE));
    expect(changed?.en).toMatch(/Load the page again.*They disappear when you load the page again/);
    expect(changed?.bn).toMatch(/^[\u0980-\u09ff]/);
    expect(errorText(sent(PRODUCT_CHANGED_MESSAGE)).bn).toMatch(/^[\u0980-\u09ff]/);
  });

  it("says in both languages that the product's photos are being changed (issue 2480)", () => {
    expect(isMarginRefusal(sent(PHOTOS_BUSY_MESSAGE))).toBe(true);
    expect(isMarginRefusal(sent(PHOTO_DELETED_MESSAGE))).toBe(true);
    expect(isMarginRefusal(sent(PHOTO_FILE_BUSY_MESSAGE))).toBe(true);
    expect(errorText(sent(PHOTO_FILE_BUSY_MESSAGE)).bn).toMatch(
      /আরেকটি সেভে বা ইমপোর্টে.*পেজটি খোলা রাখুন/,
    );
    expect(errorText(sent(PHOTO_DELETED_MESSAGE)).bn).toMatch(/^কিছু সেভ হয়নি: .*মুছে ফেলা হয়েছে/);
    for (const text of [PHOTOS_BUSY_MESSAGE, PHOTO_FILE_BUSY_MESSAGE, PHOTO_DELETED_MESSAGE]) {
      expect(photosNotSaved(sent(text))).toEqual(errorText(sent(text)));
    }
    expect(errorText(sent(PHOTOS_BUSY_MESSAGE)).bn).toMatch(/^কিছু সেভ হয়নি: .*আবার লোড করুন/);
  });

  it("leaves other refusals alone", () => {
    expect(photosNotSaved(sent("Nothing was saved."))).toBeNull();
    expect(isMarginRefusal(sent("Nothing was saved."))).toBe(false);
  });
});

describe("errorText (server errors in the chosen language)", () => {
  it("translates a known server message", () => {
    const err = new FetchError("Only the Owner can do this.", "Forbidden", 403);
    expect(errorText(err)).toEqual({
      en: "Only the Owner can do this.",
      bn: "শুধু মালিক এটি করতে পারেন।",
    });
  });

  it.each([
    "The email was not changed: this customer has an account, so only the customer can change it. They do that in the shop, under Profile & Security.",
    "The email was not added: this customer has an account, so only the customer can add it. They do that in the shop, under Profile & Security. Did they forget the password? Then the Owner uses the card “Forgot the password, no email” on this customer's page.",
    "The email was not changed: this customer signs in with Google, and the email comes from there.",
    "This customer signs in with this mobile number, so it cannot be changed here. Ask the customer to register again with the new number, or contact a developer.",
  ])("translates a refused change of a customer's sign-in details: %s", (en) => {
    expect(phonepass).toContain(en);
    expect(errorText(new FetchError(en, "Bad Request", 400)).bn).toMatch(/^[\u0980-\u09ff]/);
  });

  it("translates the answer to a text with a NUL character (issue 2142)", () => {
    expect(errorText(new FetchError(UNREADABLE_TEXT, "Bad Request", 400)).bn).toMatch(/^লেখায়/);
  });

  it.each([
    [TOO_MANY_LEVELS, /^তথ্যে/],
    [TOO_MANY_PARTS, /^একবারে অনেক বেশি তথ্য/],
  ])("translates the answer to too much data: %s", (en, bn) => {
    expect(errorText(new FetchError(en, "Bad Request", 400)).bn).toMatch(bn);
  });

  it("translates why bulk prices are refused, as the server words it (issue 2415)", () => {
    const bn = (base: number | null, ...tiers: [number, number][]) => {
      try {
        assertSaneTiers(
          tiers.map(([min_quantity, amount]) => ({ min_quantity, amount })),
          base,
        );
      } catch (err) {
        return errorText(new FetchError((err as Error).message, "Bad Request", 400)).bn;
      }
      return undefined;
    };
    expect(bn(null, [5, 2800])).toMatch(/^পাইকারি দাম দিতে সাধারণ দাম লাগে/);
    expect(bn(3000, [5, 2800], [5, 2700])).toMatch(/^দুটি পাইকারি দাম একই পরিমাণ থেকে/);
    expect(bn(2400.5, [5, 2800])).toMatch(
      /আপনি ৳2,800 দিয়েছেন, কিন্তু এটি ৳2,400\.50?-এর চেয়ে কম হতে হবে।$/,
    );
  });

  it("translates the sentence for a conflict (issue 2031)", () => {
    const source = readFileSync(join(__dirname, "../../../lib/plain-path.ts"), "utf8");
    const en =
      "Someone else, or the shop itself, is working on this right now. Wait a moment and reload the page. Is it already done? Then do not do it again. If not, try again.";
    expect(source).toContain(en);
    expect(errorText(new FetchError(en, "Conflict", 409)).bn).toMatch(/^এই মুহূর্তে অন্য কেউ/);
  });

  it("translates every reason an erase is refused, as the server words it", () => {
    const reasons = [...erase.matchAll(/^export const [A-Z_]+ =\s+"([^"]+\.)";$/gm)].map(
      (m) => m[1]!,
    );
    expect(reasons).toHaveLength(5);
    for (const en of reasons) {
      expect(errorText(new FetchError(en, "Bad Request", 400)).bn).toMatch(/[\u0980-\u09FF]/);
    }
  });

  it("translates every reason a parcel cannot be closed as came back or lost (issue 1965)", () => {
    const reasons = Object.values(notArrived).filter((v) => typeof v === "string");
    expect(reasons).toHaveLength(7);
    for (const en of reasons) {
      expect(errorText(new FetchError(en, "Conflict", 409)).bn).toMatch(/[\u0980-\u09FF]/);
    }
  });
  it.each([moneyOfOrder(1042), moneyOfOrder(1042, false), refundOpen(1042), refundOpen(null)])(
    "translates an erase refused for online money or a refund, with the order's number: %s",
    (en) => {
      const { bn } = errorText(new FetchError(en, "Bad Request", 400));
      expect(bn).toMatch(/^কিছুই মোছা হয়নি।/);
      expect(bn.includes("#1042")).toBe(en.includes("#1042"));
      expect(bn.includes("15 মিনিট")).toBe(en.includes("15 minutes"));
      expect(bn.includes("10 মিনিট")).toBe(en.includes("10 minutes"));
    },
  );

  it("translates a booking found when a parcel is shipped by hand, keeping its number", () => {
    const en =
      "This parcel is already booked with a courier (DD241226ABC123). Mark it shipped with exactly that tracking number. To send it another way, cancel it on the courier's website, cancel this parcel here and pack it again.";
    const { bn } = errorText(new FetchError(en, "Bad Request", 400));
    expect(bn).toContain("(DD241226ABC123)");
    expect(bn).toMatch(/^এই পার্সেলটি/);
  });

  it.each([
    [
      "SteadFast did not answer.",
      " The parcel may still have been booked: check the courier portal for reference ",
    ],
    ["", "An earlier booking got no clear answer. Check the courier portal for reference "],
  ])("keeps the parcel's reference in বাংলা: %s%s", (reason, fixed) => {
    // The fixed part is what booking.ts sends, with the reference in the middle.
    expect(booking.split(fixed)[1]).toMatch(/^\$\{\w+\.reference\} before booking again\.`/);
    const en = `${reason}${fixed}1042-2 before booking again.`;
    const text = errorText(new FetchError(en, "Bad Request", 400));
    expect(text.en).toBe(en);
    expect(text.bn).toContain("কুরিয়ার পোর্টালে 1042-2 রেফারেন্সটি");
  });

  it.each([
    ["This parcel is already shipped or cancelled.", "আগেই কুরিয়ারে দেওয়া হয়েছে"],
    [
      "The delivery address has no valid mobile number. Book this parcel by hand.",
      "সঠিক মোবাইল নম্বর নেই",
    ],
    ["This courier is not set up for booking from here. Book by hand.", "বুক করার জন্য সেট করা হয়নি"],
    [
      "This courier cannot cancel a parcel from here. Cancel it on its website.",
      "বাতিল করা যায় না",
    ],
  ])("translates a courier message the server really sends: %s", (en, bn) => {
    expect(booking).toContain(`"${en}"`);
    expect(errorText(new FetchError(en, "Bad Request", 400)).bn).toContain(bn);
  });

  it.each(["Pathao", "Steadfast", "RedX", "eCourier"])(
    "translates the refusal of %s and keeps its reason, but not over an unclear answer",
    (courier) => {
      const file = join(__dirname, `../../../lib/courier-api/${courier.toLowerCase()}.ts`);
      const source = readFileSync(file, "utf8");
      // RedX and eCourier build it as `<courier> ${what}. <reason>`.
      expect(source).toMatch(/did not book the parcel(\. \$|", res)/);
      const no = `${courier} did not book the parcel. The area is wrong.`;
      expect(errorText(new Error(no)).bn).toBe(
        `${courier} পার্সেলটি বুক করেনি। কারণ: The area is wrong.`,
      );
      const unclear = `${no} The parcel may still have been booked: check the courier portal for reference 1042-2 before booking again.`;
      expect(errorText(new Error(unclear)).bn).toMatch(/বুক হয়েও থাকতে পারে.*1042-2/);
      const keys = new RegExp(`"(${courier} did not accept the saved [^"]+)"`).exec(source)![1];
      expect(errorText(new Error(keys)).bn).toContain(`${courier}-এ ঢোকা যাচ্ছে না`);
    },
  );

  it("translates what eCourier cannot book, and a parcel that is gone", () => {
    const en =
      "eCourier's API books only parcels with an amount to collect. Book this one in the eCourier panel and enter its tracking number by hand.";
    const file = join(__dirname, "../../../lib/courier-api/ecourier.ts");
    expect(readFileSync(file, "utf8")).toContain(`"${en}"`);
    expect(errorText(new Error(en)).bn).toContain("eCourier-এর ওয়েবসাইটে বুক করুন");
    expect(booking).toContain('"Fulfilment not found"');
    expect(errorText(new Error("Fulfilment not found")).bn).toContain("পাওয়া যায়নি");
  });

  it("gives বাংলা by status when the message is new, keeping the server's English", () => {
    const err = new FetchError("Your role (writer) does not allow this.", "Forbidden", 403);
    expect(errorText(err)).toEqual({
      en: "Your role (writer) does not allow this.",
      bn: "আপনার রোলে এটি করা যায় না।",
    });
    expect(isRoleRefusal(err)).toBe(true);
    expect(isRoleRefusal(new FetchError("Boom", "Forbidden", 403))).toBe(false);
    expect(errorText(new FetchError("Boom", "Server Error", 502)).bn).toMatch(/সার্ভারে/);
  });

  it("translates a message that names a product and what it must be (issue 606)", () => {
    const en =
      'Door button is not marked as "Exit button". Set its "Part of a door" value first, or choose another product.';
    const { bn } = errorText(new FetchError(en, "Bad Request", 400));
    expect(bn).toMatch(/^Door button-এর "দরজার অংশ" ঘরে "এক্সিট বাটন" দেওয়া নেই/);
  });

  it("translates the card price refusal of a shop price save, as the server words it (issue 2350)", () => {
    let en = "";
    try {
      assertCardFitsNewPrice(6000, 5000, 3000);
    } catch (e) {
      en = (e as Error).message;
    }
    const { bn } = errorText(new FetchError(en, "Bad Request", 400));
    expect(bn).toBe(
      "এই দামে কার্ডে দাম (6000) 3000–4500 সীমার (নগদ দামের 1 থেকে 1.5 গুণ) বাইরে চলে যায়। আগে কার্ডে দাম বদলান বা মুছুন, তারপর এই দাম সেভ করুন।",
    );
  });

  it("falls back to the server's English for anything else", () => {
    const err = new FetchError("SKU already exists", "Bad Request", 400);
    expect(errorText(err)).toEqual({ en: "SKU already exists", bn: "SKU already exists" });
  });

  it("has a generic message when there is none", () => {
    expect(errorText(undefined)).toEqual({
      en: "Something went wrong. Try again.",
      bn: "কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।",
    });
  });
});
