import { FetchError } from "@medusajs/js-sdk";
import { STOCK_BUSY_MESSAGE } from "../../../lib/stock-lock";
import { errorText } from "../sdk";
import { transferQuantity } from "../stock-by-location";

describe("stock transfer: the quantity box (issue 317)", () => {
  it("takes a whole number from 1 to what can be moved", () => {
    expect(transferQuantity("1", 6)).toBe(1);
    expect(transferQuantity(" 6 ", 6)).toBe(6);
  });
  it("refuses zero, more than can be moved and anything that is not a whole number", () => {
    for (const bad of ["", "0", "7", "-1", "2.5", "abc"]) {
      expect([bad, transferQuantity(bad, 6)]).toEqual([bad, null]);
    }
    expect(transferQuantity("1", 0)).toBeNull();
  });
});

describe("stock transfer: the product is busy (issue 1622)", () => {
  it("shows the server's 409 as a try-again message, in English and বাংলা", () => {
    const shown = errorText(new FetchError(STOCK_BUSY_MESSAGE, "Conflict", 409));
    expect(shown.en).toBe("Someone else is changing this stock right now. Try again in a moment.");
    expect(shown.bn).toBe("এই মুহূর্তে অন্য কেউ এই স্টক পরিবর্তন করছেন। একটু পরে আবার চেষ্টা করুন।");
  });
});
