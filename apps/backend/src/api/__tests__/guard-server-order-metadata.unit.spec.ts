import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { guardServerOrderMetadata } from "../middlewares";

// Issue 1563: POST /admin/orders/:id may not clear the order's metadata or write its server-owned
// keys. Medusa's validator runs before the guard, so `validatedBody` is set when it runs.

function run(body: unknown, validatedBody?: Record<string, unknown>) {
  const req = { body, validatedBody } as unknown as MedusaRequest;
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const next = jest.fn();
  guardServerOrderMetadata(req, { status } as unknown as MedusaResponse, next);
  return { req, status, json, next };
}

describe("guardServerOrderMetadata", () => {
  it("refuses an empty metadata object (Medusa would write it as the whole object)", () => {
    const t = run({ metadata: {} }, { metadata: {} });
    expect(t.status).toHaveBeenCalledWith(400);
    expect(t.next).not.toHaveBeenCalled();
  });

  it("a __proto__-only metadata, which the validator parses to {}, never reaches the handler", () => {
    // JSON.parse makes "__proto__" an own key of the raw body, so the raw check passes it...
    const body = JSON.parse('{"metadata":{"__proto__":{"staff_notes":[]}},"email":"a@b.test"}');
    expect(Object.keys(body.metadata)).toEqual(["__proto__"]);
    // ...and the validator's output (what the handler writes) is an empty object.
    const validated: Record<string, unknown> = { metadata: {}, email: "a@b.test" };
    const t = run(body, validated);
    expect(t.next).toHaveBeenCalledTimes(1);
    expect(t.status).not.toHaveBeenCalled();
    expect(Object.hasOwn(validated, "metadata")).toBe(false);
    expect(validated.email).toBe("a@b.test");
  });

  it("drops server-owned keys from both bodies and keeps the rest", () => {
    const validated: Record<string, unknown> = {
      metadata: { staff_notes: [], cod_call: [], tracking: {}, custom_key: "x" },
    };
    const t = run(
      { metadata: { staff_notes: [], cod_call: [], tracking: {}, custom_key: "x" } },
      validated,
    );
    expect(t.next).toHaveBeenCalledTimes(1);
    expect((t.req.body as { metadata: unknown }).metadata).toEqual({ custom_key: "x" });
    expect(validated.metadata).toEqual({ custom_key: "x" });
  });

  it("removes metadata entirely when only server-owned keys were sent", () => {
    const validated: Record<string, unknown> = { metadata: { cod_call: [] }, email: "a@b.test" };
    const t = run({ metadata: { cod_call: [] }, email: "a@b.test" }, validated);
    expect(t.next).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(t.req.body as object, "metadata")).toBe(false);
    expect(validated).toEqual({ email: "a@b.test" });
  });

  it("leaves a body without metadata alone", () => {
    const validated = { email: "a@b.test" };
    const t = run({ email: "a@b.test" }, validated);
    expect(t.next).toHaveBeenCalledTimes(1);
    expect(validated).toEqual({ email: "a@b.test" });
  });
});
