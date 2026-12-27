import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Saved addresses: a backend failure goes back to the list with a message, never to the error
// page (issue 2141).

// Plain stubs, not vi.fn(): a vi.fn() that rejects is reported by Vitest as an unhandled error.
let fail: number | null = null;
const call = async () => {
  if (fail) throw new FetchError("failed", "Failed", fail);
  return { addresses: [] };
};
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: { customer: { deleteAddress: call, updateAddress: call, listAddress: call } },
  }),
}));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

const { deleteAddress, setDefaultAddress } = await import("../src/lib/actions/account.ts");

const form = (locale: string) => {
  const f = new FormData();
  f.set("id", "caddr_01JABCDEFGHJKMNPQRSTVWXYZ0");
  f.set("locale", locale);
  return f;
};
const to = (run: Promise<void>) =>
  run.then(
    () => null,
    (e: { to?: string }) => e.to ?? null,
  );

beforeEach(() => {
  fail = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("address actions when the backend fails", () => {
  it("delete and make default go back to the list with the failed mark", async () => {
    fail = 500;
    expect(await to(deleteAddress(form("en")))).toBe("/account/addresses?failed=1");
    expect(await to(setDefaultAddress(form("bn")))).toBe("/bn/account/addresses?failed=1");
  });

  it("as before: done, already gone (404) and signed out (401)", async () => {
    expect(await to(deleteAddress(form("en")))).toBe("/account/addresses?removed=1");
    expect(await to(setDefaultAddress(form("en")))).toBe("/account/addresses");
    fail = 404;
    expect(await to(setDefaultAddress(form("en")))).toBe("/account/addresses");
    fail = 401;
    expect(await to(deleteAddress(form("en")))).toBe("/account/login?next=%2Faccount%2Faddresses");
  });
});
