import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { BAD_HANDLE, categoryHandleGuard } from "../category-handle";

const run = (body: object, id?: string) => {
  const req = { params: id ? { id } : {}, body, validatedBody: { ...body } };
  const next = jest.fn();
  categoryHandleGuard(req as unknown as MedusaRequest, {} as MedusaResponse, next);
  const error = next.mock.calls[0]?.[0] as Error | undefined;
  return { error: error?.message, handle: (req.validatedBody as { handle?: string }).handle };
};

describe("a category's handle", () => {
  it.each(["ip-cameras", "ip_cameras", "4K-cameras", "ক্যামেরা"])(
    "%s is saved as typed",
    (handle) => {
      expect(run({ name: "x", handle })).toEqual({ error: undefined, handle });
      expect(run({ handle }, "pcat_1")).toEqual({ error: undefined, handle });
    },
  );

  it.each(["nvr/dvr", "a b", "a?b", "a#b", "a.b", "100%"])(
    "%s is refused, with the reason",
    (handle) => {
      expect(run({ name: "x", handle }).error).toBe(BAD_HANDLE);
      expect(run({ handle }, "pcat_1").error).toBe(BAD_HANDLE);
    },
  );

  it("made from the name without the signs a page address cannot hold", () => {
    expect(run({ name: "NVR / DVR" }).handle).toBe("nvr-dvr");
    expect(run({ name: "Cables & Wires" }).handle).toBe("cables-wires");
    expect(run({ name: "আইপি ক্যামেরা", handle: "" }).handle).toBe("আইপি-ক্যামেরা");
    expect(run({ name: "///" }).error).toBe(BAD_HANDLE);
  });

  it("an update without a handle keeps the old one", () => {
    expect(run({ name: "NVR / DVR" }, "pcat_1")).toEqual({ error: undefined, handle: undefined });
  });
});
