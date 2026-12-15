import type { MedusaContainer } from "@medusajs/framework/types";
import { needTileCategoryProblem } from "../shop-by-need";

// Shop by need tiles (issue 1271): every tile's category must exist when the setting is saved.

function fake(handles: string[]) {
  const listProductCategories = jest.fn(async (filter: { handle: string[] }) =>
    handles.filter((h) => filter.handle.includes(h)).map((handle) => ({ handle })),
  );
  return {
    container: { resolve: () => ({ listProductCategories }) } as unknown as MedusaContainer,
    listProductCategories,
  };
}

describe("shop by need categories exist", () => {
  it("no tiles (unsaved or hidden): nothing to check, no lookup", async () => {
    const { container, listProductCategories } = fake([]);
    expect(await needTileCategoryProblem(container, undefined)).toBeNull();
    expect(await needTileCategoryProblem(container, [])).toBeNull();
    expect(listProductCategories).not.toHaveBeenCalled();
  });

  it("all known: accepted, one lookup for the distinct handles", async () => {
    const { container, listProductCategories } = fake(["ip-camera", "ups-power"]);
    const tiles = [{ category: "ip-camera" }, { category: "ups-power" }, { category: "ip-camera" }];
    expect(await needTileCategoryProblem(container, tiles)).toBeNull();
    expect(listProductCategories).toHaveBeenCalledTimes(1);
    expect(listProductCategories.mock.calls[0]![0]).toEqual({
      handle: ["ip-camera", "ups-power"],
    });
  });

  it("names the first tile whose category is unknown", async () => {
    const { container } = fake(["ip-camera"]);
    expect(
      await needTileCategoryProblem(container, [{ category: "ip-camera" }, { category: "nope" }]),
    ).toBe('tiles.1.category: no category with the handle "nope"');
  });
});
