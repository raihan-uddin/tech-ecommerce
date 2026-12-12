import { categoryPaths } from "../storefront-revalidate";

const handles: Record<string, string> = {
  top: "cctv-camera",
  mid: "ip-camera",
  deep: "bullet",
};

describe("category pages of a product (#23)", () => {
  it("lists the category page and its parent's, as the storefront's two-level tree has them", () => {
    expect(
      categoryPaths(
        [
          { id: "top", mpath: "top" },
          { id: "mid", mpath: "top.mid" },
          { id: "deep", mpath: "top.mid.deep" },
        ],
        (id) => handles[id],
      ),
    ).toEqual(["/cctv-camera", "/cctv-camera/ip-camera"]);
  });

  it("works when mpath leaves out the category itself or is missing", () => {
    expect(categoryPaths([{ id: "mid", mpath: "top" }], (id) => handles[id])).toEqual([
      "/cctv-camera",
      "/cctv-camera/ip-camera",
    ]);
    expect(categoryPaths([{ id: "top" }], (id) => handles[id])).toEqual(["/cctv-camera"]);
    expect(categoryPaths([{ id: "gone" }], (id) => handles[id])).toEqual([]);
  });
});
