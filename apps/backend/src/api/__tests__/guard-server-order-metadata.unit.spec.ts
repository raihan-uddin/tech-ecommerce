import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { guardServerOrderMetadata } from "../middlewares";

// Issue 1563: POST /admin/orders/:id may not clear the order's metadata or write its server-owned
// keys, whatever the order of the guard and Medusa's body validator.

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

  it("refuses a __proto__-only metadata from the raw body alone (no validatedBody needed)", () => {
    const t = run(JSON.parse('{"metadata":{"__proto__":{}}}'));
    expect(t.status).toHaveBeenCalledWith(400);
    expect(t.next).not.toHaveBeenCalled();
  });

  it("fails closed when metadata is sent and there is no validatedBody", () => {
    const t = run({ metadata: { custom_key: "x" } });
    expect(t.status).toHaveBeenCalledWith(500);
    expect(t.next).not.toHaveBeenCalled();
  });

  it("__proto__ next to server-owned keys: metadata is dropped from both bodies", () => {
    const body = JSON.parse('{"metadata":{"__proto__":{},"cod_call":[]},"email":"a@b.test"}');
    const validated: Record<string, unknown> = { metadata: { cod_call: [] }, email: "a@b.test" };
    const t = run(body, validated);
    expect(t.next).toHaveBeenCalledTimes(1);
    expect(t.status).not.toHaveBeenCalled();
    expect(Object.hasOwn(body, "metadata")).toBe(false);
    expect(validated).toEqual({ email: "a@b.test" });
  });

  it("drops server-owned keys from both bodies and keeps the rest", () => {
    const validated: Record<string, unknown> = {
      metadata: {
        staff_notes: [],
        cod_call: [],
        tracking: {},
        stock_short_solved: {},
        use_reserved_pieces: {},
        custom_key: "x",
      },
    };
    const t = run(
      {
        metadata: {
          staff_notes: [],
          cod_call: [],
          tracking: {},
          stock_short_solved: {},
          use_reserved_pieces: {},
          custom_key: "x",
        },
      },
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

  it("leaves a body without metadata alone, with or without validatedBody", () => {
    expect(run({ email: "a@b.test" }).next).toHaveBeenCalledTimes(1);
    const validated = { email: "a@b.test" };
    const t = run({ email: "a@b.test" }, validated);
    expect(t.next).toHaveBeenCalledTimes(1);
    expect(validated).toEqual({ email: "a@b.test" });
  });
});
