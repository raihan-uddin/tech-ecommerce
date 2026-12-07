import { describe, expect, it } from "vitest";
import {
  requestName,
  waitingCount,
  type OwnAlert,
  type OwnRequest,
} from "../src/lib/own-demand.ts";

const alert = (status: OwnAlert["status"]): OwnAlert => ({
  id: status,
  status,
  created_at: "2026-12-01T00:00:00Z",
  notified_at: null,
  product: null,
});

const request = (over: Partial<OwnRequest>): OwnRequest => ({
  id: "preq_1",
  product_text: null,
  quantity: 1,
  status: "open",
  created_at: "2026-12-01T00:00:00Z",
  product: null,
  ...over,
});

describe("own demand (issue 925)", () => {
  it("the badge counts only alerts still waiting for stock", () => {
    expect(waitingCount([])).toBe(0);
    expect(
      waitingCount([alert("active"), alert("sending"), alert("notified"), alert("failed")]),
    ).toBe(1);
  });

  it("a request is named by its product, else by the shopper's words", () => {
    const product = { title: "Dome camera", handle: "dome", thumbnail: null };
    expect(requestName(request({ product, product_text: "ignored" }))).toBe("Dome camera");
    expect(requestName(request({ product_text: "64-port switch" }))).toBe("64-port switch");
    expect(requestName(request({}))).toBeNull();
  });
});
