import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { BAD_HANDLE, categoryHandleGuard } from "../category-handle";

/** The category in the database has the handle `old/one`. */
const graph = async ({ entity }: { entity: string }) => ({
  data: entity === "product_category" ? [{ handle: "old/one", parent_category_id: null }] : [],
});
const run = async (body: object, id?: string) => {
  const scope = { resolve: () => ({ graph }) };
  const req = { params: id ? { id } : {}, body, validatedBody: { ...body }, scope };
  const next = jest.fn();
  await categoryHandleGuard(req as unknown as MedusaRequest, {} as MedusaResponse, next);
  const error = next.mock.calls[0]?.[0] as Error | undefined;
  return { error: error?.message, handle: (req.validatedBody as { handle?: string }).handle };
};

describe("a category's handle", () => {
  it.each(["ip-cameras", "ip_cameras", "4K-cameras", "ক্যামেরা"])(
    "%s is saved as typed",
    async (handle) => {
      expect(await run({ name: "x", handle })).toEqual({ error: undefined, handle });
      expect(await run({ handle }, "pcat_1")).toEqual({ error: undefined, handle });
    },
  );

  it.each(["nvr/dvr", "a b", "a?b", "a#b", "a.b", "100%"])(
    "%s is refused, with the reason",
    async (handle) => {
      expect((await run({ name: "x", handle })).error).toBe(BAD_HANDLE);
      expect((await run({ handle }, "pcat_1")).error).toBe(BAD_HANDLE);
    },
  );

  it("made from the name without the signs a page address cannot hold", async () => {
    expect((await run({ name: "NVR / DVR" })).handle).toBe("nvr-dvr");
    expect((await run({ name: "Cables & Wires" })).handle).toBe("cables-wires");
    expect((await run({ name: "আইপি ক্যামেরা", handle: "" })).handle).toBe("আইপি-ক্যামেরা");
    expect((await run({ name: "///" })).error).toBe(BAD_HANDLE);
  });

  it("an update without a handle keeps the old one", async () => {
    expect(await run({ name: "NVR / DVR" }, "pcat_1")).toEqual({
      error: undefined,
      handle: undefined,
    });
  });

  it("the odd handle a category already has may stay, another odd one may not", async () => {
    const form = { name: "New name", handle: "old/one" };
    expect((await run(form, "pcat_1")).error).toBeUndefined();
    expect((await run({ ...form, handle: "old/two" }, "pcat_1")).error).toBe(BAD_HANDLE);
    expect((await run(form)).error).toBe(BAD_HANDLE);
  });
});
