import { carriers, takaTyped, type CodCashRow } from "../cod-cash";

const row = (courier: string | null) => ({ courier }) as CodCashRow;

describe("cash on delivery screen (issue 499)", () => {
  it("lists each courier and person once, with their orders", () => {
    expect(carriers([row("Pathao"), row(null), row("Karim"), row("Pathao")])).toEqual([
      { name: "", count: 1 },
      { name: "Karim", count: 1 },
      { name: "Pathao", count: 2 },
    ]);
  });

  it("reads whole taka as staff type it, and nothing else", () => {
    expect(["12500", " 12,500 ", "৳1,18,500", "০", "১২৫০০"].map(takaTyped)).toEqual([
      12500, 12500, 118500, 0, 12500,
    ]);
    for (const bad of ["", "abc", "-5", "12.50", "1e4"]) expect(takaTyped(bad)).toBeNull();
  });
});
