import { cellKey, changedPoints, pointText, savedTexts } from "../reorder-points";

describe("reorder point boxes (issue 316)", () => {
  it("a box is empty (no point) or a whole number from 0 to 1,000,000", () => {
    expect(pointText("")).toEqual({ ok: true, value: null });
    expect(pointText(" 0 ")).toEqual({ ok: true, value: 0 });
    expect(pointText("1000000")).toEqual({ ok: true, value: 1_000_000 });
    for (const bad of ["1000001", "-1", "1.5", "five", "12345678"]) {
      expect([bad, pointText(bad).ok]).toEqual([bad, false]);
    }
  });

  it("only the changed boxes are sent; an emptied box clears the point", () => {
    const saved = savedTexts([
      { variant_id: "v1", location_id: null, quantity: 5 },
      { variant_id: "v1", location_id: "loc1", quantity: 2 },
    ]);
    expect(saved).toEqual({ "v1|": "5", "v1|loc1": "2" });
    const draft = {
      ...saved,
      [cellKey("v1", "loc1")]: "",
      [cellKey("v2", "loc2")]: "7",
      "v2|": "",
    };
    expect(changedPoints(saved, { ...saved, "v1|": "05" })).toEqual([]);
    expect(changedPoints(saved, draft)).toEqual([
      { variant_id: "v1", location_id: "loc1", quantity: null },
      { variant_id: "v2", location_id: "loc2", quantity: 7 },
    ]);
  });

  it("an invalid changed box stops the save", () => {
    expect(changedPoints({}, { "v1|": "abc" })).toBeNull();
  });
});
