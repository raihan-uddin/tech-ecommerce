import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { editState } from "../cart-package";
import { EvaluateBody } from "../validators";

const line = (role: string, i: number, quantity: number) => ({
  role,
  product_id: `prod_${i}`,
  variant_id: `variant_${i}`,
  title: `Part ${i}`,
  path: `/part-${i}`,
  thumbnail: null,
  sku: null,
  quantity,
  unit_price: 1000,
  total: quantity * 1000,
  auto: true,
});
const result = (lines = [line("camera", 1, 4), line("recorder", 2, 1)]) =>
  ({ status: "ok", lines }) as unknown as BuildResult;
const answers = { place: "office", cameras: { indoor: 4, outdoor: 0 }, system: "ip" };
const decode = (p: string) => JSON.parse(Buffer.from(p, "base64url").toString());

describe('"Edit in builder" state (#594)', () => {
  it("keeps 'no PoE switch' (poe_switch: null) through the round trip (#607)", () => {
    const state = decode(
      editState(answers, result(), "pkg_0123456789abcdef", { poe_switch: null }),
    );
    expect(state).toEqual({
      answers,
      picks: {
        cameras: [{ variant_id: "variant_1", quantity: 4 }],
        recorder: { variant_id: "variant_2", quantity: 1 },
        poe_switch: null,
      },
      step: 7,
      replace: "pkg_0123456789abcdef",
    });
    // The state reopens as a valid builder request that still has no switch.
    const again = EvaluateBody.parse({ answers: state.answers, picks: state.picks });
    expect(
      decode(editState(again.answers, result(), "pkg_1", again.picks)).picks.poe_switch,
    ).toBeNull();
  });

  it("adds nothing when no switch was chosen; a switch in the package wins over an old null", () => {
    expect(decode(editState(answers, result(), "pkg_1")).picks).not.toHaveProperty("poe_switch");
    const withSwitch = result([line("camera", 1, 4), line("poe_switch", 3, 1)]);
    expect(
      decode(editState(answers, withSwitch, "pkg_1", { poe_switch: null })).picks,
    ).toMatchObject({
      poe_switch: { variant_id: "variant_3", quantity: 1 },
    });
  });

  it("keeps every PoE switch of a package that takes several (issue 1353)", () => {
    const state = decode(
      editState(answers, result([line("camera", 1, 32), line("poe_switch", 3, 3)]), "pkg_1"),
    );
    expect(state.picks.poe_switch).toEqual({ variant_id: "variant_3", quantity: 3 });
    expect(EvaluateBody.parse({ answers, picks: state.picks }).picks!.poe_switch).toEqual({
      variant_id: "variant_3",
      quantity: 3,
    });
  });

  // A quick-quote package stores the engine's resolved answers, where "not asked" is null; the
  // builder's request bodies take such an answer absent, never null (issue 1612).
  it("leaves out the answers that were not asked, so the state is a valid request", () => {
    const resolved = { ...answers, resolution_mp: null, recorder_channels: null };
    const state = decode(editState(resolved, result(), "pkg_1"));
    expect(state.answers).toEqual(answers);
    expect(EvaluateBody.safeParse({ answers: state.answers, picks: state.picks }).success).toBe(
      true,
    );
    // An answer that was given is kept.
    expect(
      decode(editState({ ...resolved, recorder_channels: 8 }, result(), "pkg_1")).answers,
    ).toEqual({ ...answers, recorder_channels: 8 });
  });
});
