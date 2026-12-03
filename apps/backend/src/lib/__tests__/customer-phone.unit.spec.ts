import { phoneSearchTerm } from "../customer-phone";

describe("phoneSearchTerm (#333)", () => {
  it.each([
    ["01712345678", "01712345678"],
    ["+8801712345678", "01712345678"],
    ["8801712345678", "01712345678"],
    ["01712-345678", "01712345678"],
    ["1712345678", "01712345678"],
    ["+88017", "017"],
    ["880 1712", "01712"],
    ["০১৭১২৩৪৫৬৭৮", "01712345678"],
  ])("%s → %s", (q, expected) => {
    expect(phoneSearchTerm(q)).toBe(expected);
  });

  it.each(["Amina", "amina@example.test", "0171", "12", "+44 20 7946 0000", ""])(
    "leaves %j alone",
    (q) => {
      expect(phoneSearchTerm(q)).toBe(q);
    },
  );
});
