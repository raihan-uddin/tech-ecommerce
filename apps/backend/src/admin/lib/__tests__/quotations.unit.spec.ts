import { linkDaysValue, quotationsErrors } from "../settings";
import { endNowQuestion, withdrawWarning } from "../quotations";

describe("quotation share links (issue 1786)", () => {
  it("the warning names the PDFs, and who else loses an older link", () => {
    const own = withdrawWarning({ other_quotations: null });
    expect(own.en).toContain("QR code on every PDF");
    expect(own.en).not.toContain("older link");
    expect(withdrawWarning({ other_quotations: 0 }).en).toMatch(/older link\. Shoppers/);
    expect(withdrawWarning({ other_quotations: 1 }).en).toContain("1 other quotation and its PDFs");
    const three = withdrawWarning({ other_quotations: 3 });
    expect(three.en).toContain("3 other quotations and their PDFs");
    expect(three.bn).toContain("3টি কোটেশন");
  });
  it("the question before links end at once names the number", () => {
    expect(endNowQuestion(1).title.en).toBe("End 1 link now?");
    expect(endNowQuestion(2).title).toEqual({
      en: "End 2 links now?",
      bn: "এখনই 2টি লিংক বন্ধ করবেন?",
    });
  });
  it("the period: empty = off, else whole days from 1 to 365", () => {
    expect(linkDaysValue(" ")).toEqual({ link_days: null });
    expect(linkDaysValue("30")).toEqual({ link_days: 30 });
    for (const good of ["", "1", "365"]) expect(quotationsErrors(linkDaysValue(good))).toEqual({});
    for (const bad of ["0", "366", "1.5", "x"]) {
      expect(Object.keys(quotationsErrors(linkDaysValue(bad)))).toEqual(["link_days"]);
    }
  });
});
