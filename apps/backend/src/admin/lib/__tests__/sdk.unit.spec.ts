import { FetchError } from "@medusajs/js-sdk";
import { errorText } from "../sdk";

describe("errorText (server errors in the chosen language)", () => {
  it("translates a known server message", () => {
    const err = new FetchError("Only the Owner can do this.", "Forbidden", 403);
    expect(errorText(err)).toEqual({
      en: "Only the Owner can do this.",
      bn: "শুধু মালিক এটি করতে পারেন।",
    });
  });

  it("gives বাংলা by status when the message is new, keeping the server's English", () => {
    const err = new FetchError("Your role (writer) does not allow this.", "Forbidden", 403);
    expect(errorText(err)).toEqual({
      en: "Your role (writer) does not allow this.",
      bn: "আপনার রোলে এটি করা যায় না।",
    });
    expect(errorText(new FetchError("Boom", "Server Error", 502)).bn).toMatch(/সার্ভারে/);
  });

  it("translates a message that names a product and what it must be (issue 606)", () => {
    const en =
      'Door button is not marked as "Exit button". Set its "Part of a door" value first, or choose another product.';
    const { bn } = errorText(new FetchError(en, "Bad Request", 400));
    expect(bn).toMatch(/^Door button-এর "দরজার অংশ" ঘরে "এক্সিট বাটন" দেওয়া নেই/);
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
