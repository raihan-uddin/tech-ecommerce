import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/lib/api-state.ts";

const adminFetch = vi.fn();
vi.mock("../src/lib/admin-fetch.ts", () => ({ adminFetch }));
const { Stale, perhapsWritten, pricesIn, versionedWriter } =
  await import("../src/lib/versioned-write.ts");
const sent = () => adminFetch.mock.calls.map(([, init]) => init.body);

describe("versionedWriter (issue 2429)", () => {
  beforeEach(() => void adminFetch.mockReset());

  it("goes on from each answer", async () => {
    adminFetch.mockResolvedValueOnce({ version: "b" }).mockResolvedValueOnce({ version: "c" });
    const write = versionedWriter("a");
    await write("/admin/x", { one: 1 });
    await write("/admin/x", { two: 2 });
    expect(sent()).toEqual([
      { one: 1, expected_version: "a" },
      { two: 2, expected_version: "b" },
    ]);
    expect(write.known()).toBe("c");
  });

  it("sends nothing more after an answer without a version", async () => {
    adminFetch.mockResolvedValue({});
    const write = versionedWriter("a");
    await write("/admin/x", {}); // saved: as a last step it is a good save
    const err = await write("/admin/x", {}).catch((e: unknown) => e);
    expect(perhapsWritten(err)).toBe(true);
    expect(adminFetch).toHaveBeenCalledTimes(1);
    expect(write.known()).toBe("a");
  });

  it("without a version at all, writes as before", async () => {
    adminFetch.mockResolvedValue({});
    const write = versionedWriter(undefined);
    await write("/admin/x", {});
    await write("/admin/x", {});
    expect(sent()).toEqual([{}, {}]);
  });

  it.each([
    [new ApiError(409, null, "price_list_changed"), "stale"],
    [new ApiError(409), "refused"],
    [new ApiError(403), "refused"],
    [new ApiError(408), "perhaps"],
    [new ApiError(503), "perhaps"],
  ])("tells a refusal from a lost answer: %s %s", async (error, kind) => {
    adminFetch.mockRejectedValue(error);
    const err = await versionedWriter("a")("/admin/x", {}).catch((e: unknown) => e);
    expect(err instanceof Stale ? "stale" : perhapsWritten(err) ? "perhaps" : "refused").toBe(kind);
  });

  it("knows the part of a price list's version that is of its prices", () => {
    expect([pricesIn("a.b"), pricesIn("a"), pricesIn(undefined)]).toEqual([
      "b",
      undefined,
      undefined,
    ]);
  });
});
