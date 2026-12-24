import { locationInUse, type LocationUse } from "../location-use";

const unused: LocationUse = {
  name: "Banani",
  only_selling: false,
  is_default: false,
  stock: 0,
  reservations: 0,
  parcels: 0,
  returns: 0,
  options: 0,
};

describe("a stock location that is still in use (#2027)", () => {
  it("nothing needs it: no refusal", () => {
    expect(locationInUse(unused)).toBeNull();
  });

  it("names only what applies, English / Bangla", () => {
    expect(locationInUse({ ...unused, reservations: 2, stock: 5 })).toBe(
      "“Banani” was not deleted: it is still in use. Reservations: 2 (pack, cancel or move). " +
        "Products with stock: 5 (move it or set it to 0). / " +
        "“Banani” মোছা হয়নি: এটি এখনো ব্যবহার হচ্ছে। রিজার্ভেশন: 2টি (প্যাক বা বাতিল করুন, অথবা সরান)। " +
        "স্টক আছে এমন পণ্য: 5টি (স্টক সরান বা 0 করুন)।",
    );
  });
});
