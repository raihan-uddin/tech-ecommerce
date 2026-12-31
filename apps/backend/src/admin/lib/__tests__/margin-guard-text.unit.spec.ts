import { marginGuardText } from "../margin-guard-text";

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
