import { describe, expect, it } from "vitest";
import { builderLink, whatsappShareHref } from "../src/lib/builder/share.ts";
import { decodeState, type BuilderState } from "../src/lib/builder/state.ts";

// The builder's WhatsApp share (issue 1519): no `window` during server render; the message
// still ends with the link to the customer's current package.

const state: BuilderState = {
  answers: { place: "office", cameras: { indoor: 6, outdoor: 2 } },
  picks: { recorder: { variant_id: "v_rec", quantity: 1 } },
  step: 5,
} as BuilderState;

describe("builderLink", () => {
  it("is the page URL with this state's ?p=, which decodes back to the state", () => {
    const link = builderLink("https://shop.test/bn/package-builder/cctv", state);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe("https://shop.test/bn/package-builder/cctv");
    const back = decodeState(url.searchParams.get("p"));
    expect(back.step).toBe(5);
    expect(back.answers).toMatchObject(state.answers);
    expect(back.picks.recorder).toEqual({ variant_id: "v_rec", quantity: 1 });
  });
});

describe("whatsappShareHref", () => {
  it("carries the lines and, last, the current builder link", () => {
    const link = builderLink("https://shop.test/package-builder/cctv", state);
    const href = whatsappShareHref(
      "https://wa.me/8801700000000",
      ["My package", "Total: ৳10"],
      link,
    );
    expect(href.startsWith("https://wa.me/8801700000000?text=")).toBe(true);
    const text = new URL(href).searchParams.get("text")!;
    expect(text.split("\n")).toEqual(["My package", "Total: ৳10", link]);
  });
});
