import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The saved-package card next to recently viewed (issue 1072): latestSavedPackage never
// redirects or throws; no session means no call at all; anything that goes wrong means no card.

vi.mock("server-only", () => ({}));
let session = true;
vi.mock("next/headers", () => ({
  cookies: async () => ({ has: () => session, get: () => (session ? { value: "t" } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("../src/lib/backend-headers.ts", () => ({
  AUTH_COOKIE: "tn_auth",
  backendClientHeaders: async () => ({ authorization: "Bearer t" }),
}));
const fetch = vi.fn();
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch } }) }));

const { latestSavedPackage } = await import("../src/lib/account.ts");

const pkg = (name: string) => ({ id: name, name });

describe("latestSavedPackage", () => {
  beforeEach(() => {
    session = true;
    fetch.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("signed out: no call, no card", async () => {
    session = false;
    expect(await latestSavedPackage()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the newest package (the list is newest first), read with a timeout", async () => {
    fetch.mockResolvedValue({ packages: [pkg("Newest"), pkg("Older")] });
    expect(await latestSavedPackage()).toMatchObject({ name: "Newest" });
    const [path, init] = fetch.mock.calls[0]!;
    expect(path).toBe("/store/customers/me/packages");
    expect((init as { signal?: AbortSignal }).signal).toBeInstanceOf(AbortSignal);
  });

  it("no package, session ended (401), builder off (404), a timeout or an error: no card", async () => {
    fetch.mockResolvedValueOnce({ packages: [] });
    expect(await latestSavedPackage()).toBeNull();
    for (const err of [
      new FetchError("Unauthorized", "Unauthorized", 401),
      new FetchError("Not found", "Not Found", 404),
      new DOMException("The operation timed out.", "TimeoutError"),
      new FetchError("boom", "Internal Server Error", 500),
    ]) {
      fetch.mockRejectedValueOnce(err);
      expect(await latestSavedPackage()).toBeNull();
    }
    // Only the unexpected failures are logged.
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
