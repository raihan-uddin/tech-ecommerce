import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Profile save (#223) with the mobile number an account made with Google adds once (#920).

// A plain stub, not vi.fn(): a vi.fn() that rejects is reported by Vitest as an unhandled error.
let calls: unknown[][] = [];
let answer: () => Promise<unknown> = async () => ({});
const update = (...args: unknown[]) => {
  calls.push(args);
  return answer();
};
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ store: { customer: { update } } }) }));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

const { updateProfile } = await import("../src/lib/actions/account.ts");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const run = (fields: Record<string, string>) =>
  updateProfile({ status: "idle" }, form(fields)).then(
    (state) => ({ state, to: null as string | null }),
    (e: { to?: string }) => ({ state: null, to: e.to ?? null }),
  );

beforeEach(() => {
  calls = [];
  answer = async () => ({});
});

describe("updateProfile", () => {
  it("name only: no phone is sent", async () => {
    expect((await run({ first_name: "Karim", locale: "en" })).to).toBe("/account/profile?saved=1");
    expect(calls[0]![0]).toEqual({ first_name: "Karim", last_name: "" });
  });

  it("adds a normalised mobile number, then goes on to next", async () => {
    const { to } = await run({ first_name: "Karim", phone: "+880 1712-345678", next: "/bn/cart" });
    expect(calls[0]![0]).toMatchObject({ phone: "01712345678" });
    expect(to).toBe("/bn/cart");
  });

  it("an invalid number is refused before the backend", async () => {
    const { state } = await run({ first_name: "Karim", phone: "12345" });
    expect(state).toEqual({ status: "invalid", errors: { phone: "invalid" } });
    expect(calls).toHaveLength(0);
  });

  it("a number with another account: taken", async () => {
    answer = async () => {
      throw new FetchError("conflict", "Conflict", 409);
    };
    expect((await run({ first_name: "Karim", phone: "01712345678" })).state).toEqual({
      status: "taken",
    });
  });

  it("next must be a same-site path", async () => {
    const { to } = await run({ first_name: "Karim", phone: "01712345678", next: "//evil.test" });
    expect(to).toBe("/");
  });
});
