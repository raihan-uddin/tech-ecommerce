import { FetchError } from "@medusajs/js-sdk";
import { STOCK_BUSY_MESSAGE } from "../../../lib/stock-lock";
import { errorText } from "../sdk";
import { changeTransfer, newTransfer, transferQuantity } from "../stock-by-location";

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

describe("stock transfer: the answer got lost (issue 2018)", () => {
  const sent = changeTransfer(changeTransfer(newTransfer(), { to: "sloc_1", text: "2" }), {
    note: "For the showroom",
  });
  it("keeps the id while the drawer is open, so trying again is the same transfer", () => {
    const again = changeTransfer(sent, { note: "" });
    expect(again).toEqual({ id: sent.id, to: "sloc_1", text: "2", note: "" });
  });
  it("starts empty with another id when the drawer was closed", () => {
    const next = newTransfer();
    expect(next).toEqual({ id: expect.any(String), to: "", text: "", note: "" });
    expect(next.id).not.toBe(sent.id);
    expect(transferQuantity(next.text, 6)).toBeNull();
  });
});

describe("stock transfer: the server's refusals in both languages (issue 1726)", () => {
  it.each([
    ["Only 6 can be moved from this location (stocked minus reserved).", "6টি"],
    ["Only 0 can be moved from this location (stocked minus reserved).", "0টি"],
    ["One stock change can name at most 500 products. Send it in smaller parts.", "500টি"],
  ])("%s: বাংলা with the same number", (en, number) => {
    const shown = errorText(new FetchError(en, "Bad Request", 400));
    expect(shown.en).toBe(en);
    expect(shown.bn).toContain(number);
    expect(shown.bn).not.toMatch(/[A-Za-z]/);
  });
  it("a message that only looks like one of them keeps the server's English", () => {
    const en = "Only some can be moved from this location (stocked minus reserved).";
    expect(errorText(new FetchError(en, "Bad Request", 400))).toEqual({ en, bn: en });
  });
});

describe("stock transfer: the product is busy (issue 1622)", () => {
  it("shows the server's 409 as a try-again message, in English and বাংলা", () => {
    const shown = errorText(new FetchError(STOCK_BUSY_MESSAGE, "Conflict", 409));
    expect(shown.en).toBe("Someone else is changing this stock right now. Try again in a moment.");
    expect(shown.bn).toBe("এই মুহূর্তে অন্য কেউ এই স্টক পরিবর্তন করছেন। একটু পরে আবার চেষ্টা করুন।");
  });
});
