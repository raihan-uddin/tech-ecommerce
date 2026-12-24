import { GET } from "../../../api/ready/route";
import { answerTypesReady, visibleFields } from "../answer-fields";

// No modules are loaded here, so Medusa has no types: nothing may be shown, and it must be loud.
describe("staff lists without Medusa's types", () => {
  it("GET /ready answers 503, names it, and logs an error", async () => {
    expect(answerTypesReady()).toBe(false);
    const error = jest.fn();
    const resolve = (key: string) => (key === "logger" ? { error } : { raw: async () => [] });
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    await GET({ scope: { resolve } } as never, { status } as never);
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "error", postgres: "ok", staff_lists: "down" }),
    );
    expect(error).toHaveBeenCalledWith(expect.stringContaining("staff lists do not work"));
  });

  it("shows no field", () => {
    expect(visibleFields("/admin/products", "id,title,*variants", () => true)).toBe("id");
  });
});
