import { describe, expect, it } from "vitest";
import { canonicalHandle, canonicalProblem } from "../src/canonical-target.ts";

describe("canonicalHandle (issue 1324)", () => {
  it("names the product handle of a one-segment path, with or without /bn", () => {
    expect(canonicalHandle("/dahua-ipc-hfw1230s")).toBe("dahua-ipc-hfw1230s");
    expect(canonicalHandle("/bn/dahua-ipc-hfw1230s")).toBe("dahua-ipc-hfw1230s");
    expect(canonicalHandle("/dahua-ipc-hfw1230s/")).toBe("dahua-ipc-hfw1230s");
  });

  it("leaves the home page, deeper paths and the shop's own pages unjudged", () => {
    for (const path of [
      "/",
      "/bn",
      "/cctv-camera/dahua",
      "/about",
      "/bn/warranty",
      "/price-list",
    ]) {
      expect(canonicalHandle(path), path).toBeNull();
    }
  });
});

describe("canonicalProblem (issue 1324)", () => {
  it("is null for a published, indexable page", () => {
    expect(canonicalProblem({ exists: true })).toBeNull();
    expect(canonicalProblem({ exists: true, redirected: false, noindex: false })).toBeNull();
  });

  it("names a missing page first, then a redirect, then noindex", () => {
    expect(canonicalProblem({ exists: false, noindex: true })).toBe("missing");
    expect(canonicalProblem({ exists: true, redirected: true, noindex: true })).toBe("redirected");
    expect(canonicalProblem({ exists: true, noindex: true })).toBe("noindex");
  });
});
