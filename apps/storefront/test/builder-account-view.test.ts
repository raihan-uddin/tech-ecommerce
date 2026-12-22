import { describe, expect, it } from "vitest";
import {
  cameraCount,
  defaultPackageName,
  deltaDirection,
  editHref,
  lineSummary,
  pieceCount,
  type PackageLine,
} from "../src/lib/builder/account-view.ts";
import { decodeState } from "../src/lib/builder/state.ts";

// Saved packages and quotations in the account (issue 925): the builder link, the summary line,
// the piece count and the "since saved" direction.

const line = (role: string, title: string, quantity: number): PackageLine => ({
  role,
  title,
  quantity,
  variant_id: `v_${title}`,
  product_id: `p_${title}`,
  unit_price: 100,
  total: 100 * quantity,
});

describe("editHref", () => {
  it("opens the builder on Review with the saved answers and parts, no PoE switch kept", () => {
    const request = {
      answers: { place: "office", cameras: { indoor: 6, outdoor: 2 } },
      picks: { recorder: { variant_id: "v_rec", quantity: 1 }, poe_switch: null },
    } as const;
    const link = editHref({ request: request as never });
    expect(link.startsWith("/package-builder/cctv?p=")).toBe(true);
    const state = decodeState(new URL(link, "https://shop.test").searchParams.get("p"));
    expect(state.step).toBe(7);
    expect(state.answers).toMatchObject(request.answers);
    expect(state.picks.recorder).toEqual({ variant_id: "v_rec", quantity: 1 });
    expect(state.picks.poe_switch).toBeNull();
  });
});

describe("lineSummary / pieceCount", () => {
  const lines = [
    line("camera", "Dome camera", 4),
    line("recorder", "8-ch recorder", 1),
    line("cable", "Cat6 cable", 100),
  ];
  it("names the parts with their count; a length sold by the metre gets no count", () => {
    expect(lineSummary(lines)).toBe("4 × Dome camera · 8-ch recorder · Cat6 cable");
  });
  it("counts pieces; a cable by the metre is one item", () => {
    expect(pieceCount(lines)).toBe(6);
    expect(pieceCount([])).toBe(0);
  });
});

describe("deltaDirection", () => {
  it("down when cheaper now, up when dearer, nothing when unchanged", () => {
    expect(deltaDirection(-200)).toBe("down");
    expect(deltaDirection(150)).toBe("up");
    expect(deltaDirection(0)).toBeNull();
  });
});

describe("cameraCount / defaultPackageName", () => {
  it("adds indoor and outdoor cameras, never below zero", () => {
    expect(cameraCount({ cameras: { indoor: 3, outdoor: 1 } })).toBe(4);
    expect(cameraCount({ cameras: { indoor: -2, outdoor: 1 } })).toBe(1);
  });
  it("names the package by place and cameras, else the fallback; at most 80 characters", () => {
    expect(defaultPackageName("Home / flat", "4 cameras", "CCTV package")).toBe(
      "Home / flat · 4 cameras",
    );
    expect(defaultPackageName(null, "2 cameras", "CCTV package")).toBe("2 cameras");
    expect(defaultPackageName(" ", null, "CCTV package")).toBe("CCTV package");
    expect(defaultPackageName("x".repeat(90), null, "CCTV package")).toHaveLength(80);
  });
});
