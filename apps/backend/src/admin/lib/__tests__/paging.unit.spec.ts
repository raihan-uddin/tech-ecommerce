import { reachableOffset } from "../paging";

describe("the page shown when a list gets shorter", () => {
  it("goes to the last page that has rows", () => {
    expect(reachableOffset(50, 50, 50)).toBe(0); // the only row of page 2 is gone
    expect(reachableOffset(100, 100, 50)).toBe(50);
    expect(reachableOffset(150, 51, 50)).toBe(50); // several pages are gone
    expect(reachableOffset(50, 0, 50)).toBe(0);
  });

  it("stays on a page that has rows, and on the first page of an empty list", () => {
    expect(reachableOffset(50, 51, 50)).toBe(50);
    expect(reachableOffset(0, 30, 50)).toBe(0);
    expect(reachableOffset(0, 0, 50)).toBe(0);
  });
});
