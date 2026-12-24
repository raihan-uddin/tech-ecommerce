import { named } from "../personal-data";

// Issue 1585 (L1): alerts, requests, contact tickets and builder leads store "01XXXXXXXXX".
describe("personal data: the phone a customer is matched by", () => {
  const who = { id: "cus_1", email: "a@example.test" };

  it("uses the stored form for a customer saved as +880… or with spaces", () => {
    for (const phone of ["+8801712345678", "8801712345678", "01712-345678", "০১৭১২৩৪৫৬৭৮"]) {
      expect(named({ ...who, phone }).phone).toBe("01712345678");
    }
  });

  it("keeps a number that is not a Bangladesh mobile, and no phone", () => {
    expect(named({ ...who, phone: "+14155550100" }).phone).toBe("+14155550100");
    expect(named({ ...who, phone: null })).toEqual({ ...who, phone: null });
    expect(named({ id: "cus_2", email: null, phone: null }).email).toBeNull();
  });

  // Issue 1614: erased rows hold "" (leads, product requests), so "" must never be bound.
  it("binds null for an empty or whitespace-only phone or email", () => {
    for (const blank of ["", " ", " \t\n"]) {
      expect(named({ ...who, phone: blank }).phone).toBeNull();
      expect(named({ id: "cus_3", email: blank, phone: null }).email).toBeNull();
    }
  });
});
