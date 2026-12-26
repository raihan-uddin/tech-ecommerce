import type { MedusaContainer } from "@medusajs/framework/types";
import {
  categoryPaths,
  priceListPaths,
  REVALIDATE_DELAY_MS,
  revalidateProducts,
} from "../storefront-revalidate";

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

describe("price lists of a product's categories (#1098)", () => {
  it("has one per category page, by the category's own handle", () => {
    expect(priceListPaths(["/cctv-camera", "/cctv-camera/ip-camera"])).toEqual([
      "/price-list/cctv-camera",
      "/price-list/ip-camera",
    ]);
    expect(priceListPaths([])).toEqual([]);
  });
});

describe("many changes in a moment become one call (#737)", () => {
  const container = {
    resolve: (key: string) =>
      key === "product"
        ? { listProducts: async ({ id }: { id: string[] }) => id.map((handle) => ({ handle })) }
        : { warn: jest.fn(), info: jest.fn() },
  } as unknown as MedusaContainer;
  const savedEnv = { ...process.env };
  let sent: string[][];

  beforeEach(() => {
    jest.useFakeTimers();
    delete process.env.STOREFRONT_URL; // no IndexNow ping
    process.env.STOREFRONT_INTERNAL_URL = "http://storefront.test";
    process.env.REVALIDATE_SECRET = "test-revalidate-secret";
    sent = [];
    jest.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sent.push((JSON.parse(String(init?.body)) as { tags: string[] }).tags);
      return new Response("{}");
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    process.env = { ...savedEnv };
  });

  it("changes within the delay of the first one share its call, each product once", async () => {
    await revalidateProducts(container, ["cam-a"]);
    await jest.advanceTimersByTimeAsync(REVALIDATE_DELAY_MS / 2);
    await revalidateProducts(container, ["cam-b"]);
    await revalidateProducts(container, ["cam-a"]);
    await jest.advanceTimersByTimeAsync(REVALIDATE_DELAY_MS / 2 - 1);
    expect(sent).toEqual([]);
    // Long after the delay too: a second call would show here.
    await jest.advanceTimersByTimeAsync(10 * REVALIDATE_DELAY_MS);
    expect(sent).toEqual([["listing", "product:cam-a", "product:cam-b"]]);
  });

  it("a change after the call has gone gets a call of its own", async () => {
    await revalidateProducts(container, ["cam-a"]);
    await jest.advanceTimersByTimeAsync(REVALIDATE_DELAY_MS);
    await revalidateProducts(container, ["cam-b"]);
    await jest.advanceTimersByTimeAsync(REVALIDATE_DELAY_MS);
    expect(sent).toEqual([
      ["listing", "product:cam-a"],
      ["listing", "product:cam-b"],
    ]);
  });
});
