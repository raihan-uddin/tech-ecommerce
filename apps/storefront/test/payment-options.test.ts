import { describe, expect, it, vi } from "vitest";
import { site } from "../src/lib/site.ts";

// The payment step's methods (issue 1115): an uploaded gateway logo reaches the form only when it
// is on the media host (media.<domain>, where uploads live); otherwise the method keeps its icon.
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({}) }));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));

const { paymentOptions } = await import("../src/lib/checkout-data.ts");

const method = (code: string, logo?: unknown) => ({
  provider_id: `pp_${code}`,
  code,
  name: code,
  districts: [],
  fee_percent: 0,
  ...(logo === undefined ? {} : { logo }),
});

describe("paymentOptions logos", () => {
  const media = `https://media.${site.domains[0]}/media-bkash.png`;

  it("passes an uploaded logo on the media host with its size; none or null keeps the icon", () => {
    const logo = { url: media, width: 300, height: 100 };
    const options = paymentOptions([
      method("bkash", logo),
      method("cod", null),
      method("showroom"),
    ] as never);
    expect(options.map((o) => [o.code, o.logo])).toEqual([
      ["bkash", logo],
      ["cod", undefined],
      ["showroom", undefined],
    ]);
  });

  it("drops a logo from anywhere else, the shop's own other hosts included", () => {
    for (const url of [
      `https://${site.domains[0]}/x.png`,
      `https://cdn.${site.domains[0]}/x.png`,
      "https://evil.example/x.png",
      `http://media.${site.domains[0]}/x.png`,
      "javascript:alert(1)",
    ]) {
      const [o] = paymentOptions([method("bkash", { url, width: 1, height: 1 })] as never);
      expect([url, o!.logo]).toEqual([url, undefined]);
    }
  });
});
