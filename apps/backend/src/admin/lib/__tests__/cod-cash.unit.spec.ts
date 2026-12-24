import { carrierKey, carriers, takaTyped, type CodCashRow } from "../cod-cash";

const row = (courier: string | null) => ({ courier, own_delivery: false }) as CodCashRow;
const own = (carried_by: string | null) =>
  ({ courier: "Own delivery", own_delivery: true, carried_by }) as CodCashRow;

describe("cash on delivery screen (issue 499)", () => {
  it("lists each courier and each own person once, with their orders", () => {
    const rows = [own("Test Carrier"), row("Pathao"), row(null), own(null), own("test  carrier ")];
    const found = carriers([...rows, row("Pathao"), own("Other Carrier")]);
    expect(found.map((c) => [c.label.en, c.count])).toEqual([
      ["Not written down", 1],
      ["Pathao", 2],
      ["Own delivery", 1],
      ["Own delivery · Other Carrier", 1],
      ["Own delivery · Test Carrier", 2],
    ]);
    expect(found[4]!.label.bn).toBe("নিজস্ব ডেলিভারি · Test Carrier");
    // Every row belongs to exactly one choice.
    expect(rows.every((r) => found.filter((c) => c.key === carrierKey(r)).length === 1)).toBe(true);
  });

  it("reads whole taka as staff type it, and nothing else", () => {
    expect(["12500", " 12,500 ", "৳1,18,500", "০", "১২৫০০"].map(takaTyped)).toEqual([
      12500, 12500, 118500, 0, 12500,
    ]);
    for (const bad of ["", "abc", "-5", "12.50", "1e4"]) expect(takaTyped(bad)).toBeNull();
  });
});
