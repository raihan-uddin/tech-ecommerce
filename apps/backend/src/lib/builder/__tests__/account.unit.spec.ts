import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { savedFields } from "../account";

const line = (role: string, i: number, quantity: number, unit_price: number) => ({
  role,
  product_id: `prod_${i}`,
  variant_id: `variant_${i}`,
  title: `Part ${i}`,
  path: `/part-${i}`,
  thumbnail: null,
  sku: null,
  quantity,
  unit_price,
  total: quantity * unit_price,
  auto: true,
});

const result = (lines: ReturnType<typeof line>[]) =>
  ({
    status: "ok",
    lines,
    totals: { currency: "BDT", items: 0, installation: null, total: 9000 },
  }) as unknown as BuildResult;

const answers = {
  place: "office" as const,
  cameras: { indoor: 4, outdoor: 0 },
  system: "ip" as const,
};

describe("saved package fields (#607)", () => {
  it("keeps the parts the engine chose, and not the browser's seen prices", () => {
    const saved = savedFields(
      { answers, seen_prices: { variant_1: 1 } },
      result([line("camera", 1, 4, 2000), line("recorder", 2, 1, 1000)]),
    );
    expect(saved.request).toEqual({
      answers,
      picks: {
        cameras: [{ variant_id: "variant_1", quantity: 4 }],
        recorder: { variant_id: "variant_2", quantity: 1 },
      },
    });
    expect(saved.total_at_save).toBe(9000);
  });

  it("keeps 'no PoE switch' (poe_switch: null), so pricing again does not add one (review I2)", () => {
    const lines = [line("camera", 1, 4, 2000), line("recorder", 2, 1, 1000)];
    const removed = savedFields({ answers, picks: { poe_switch: null } }, result(lines));
    expect(removed.request.picks).toMatchObject({ poe_switch: null });
    // Not chosen: the engine decides, as before.
    expect(savedFields({ answers }, result(lines)).request.picks).not.toHaveProperty("poe_switch");
    // A switch in the package wins over an old null.
    const withSwitch = savedFields(
      { answers, picks: { poe_switch: null } },
      result([...lines, line("poe_switch", 3, 1, 3000)]),
    );
    expect(withSwitch.request.picks).toMatchObject({
      poe_switch: { variant_id: "variant_3", quantity: 1 },
    });
  });

  it("keeps every PoE switch of a package that takes several (issue 1353)", () => {
    const saved = savedFields(
      { answers },
      result([line("camera", 1, 32, 2000), line("poe_switch", 3, 3, 9300)]),
    );
    expect(saved.request.picks).toMatchObject({
      poe_switch: { variant_id: "variant_3", quantity: 3 },
    });
  });
});
