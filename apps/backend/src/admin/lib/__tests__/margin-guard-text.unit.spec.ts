import { lowText, marginGuardText } from "../margin-guard-text";

it("the Builder rules page names the limit, also at 0% (issue 2167)", () => {
  expect(marginGuardText(0)).toEqual({
    en: "Never sell a package below its cost price",
    bn: "কেনা দামের চেয়ে কম দামে কোনো প্যাকেজ বিক্রি হয় না",
  });
  expect(marginGuardText(10)).toEqual({
    en: "Never sell a package with a margin below 10%",
    bn: "10%-এর কম মার্জিনে কোনো প্যাকেজ বিক্রি হয় না",
  });
  expect(marginGuardText(undefined).en).toContain("the minimum margin");
});

it("a price that is too low: at 0% the limit is the cost price, without a percentage", () => {
  expect(lowText(0, 800)).toEqual({
    en: "Below the cost price. The lowest price without a loss is ৳800.",
    bn: "কেনা দামের চেয়ে কম। লোকসান ছাড়া সর্বনিম্ন দাম ৳800।",
  });
  expect(lowText(20, 1000).en).toContain("the minimum margin (20%)");
});
