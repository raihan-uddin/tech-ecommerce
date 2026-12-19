import { describe, expect, it } from "vitest";
import { parseState } from "../src/lib/builder/state.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// Step 6 add-ons (#1341): kept in the shared link, known ones only; copy in EN and বাংলা.

describe("builder add-ons", () => {
  it("a link keeps rack and monitor once each and drops anything else", () => {
    const s = parseState({
      answers: {
        place: "home",
        cameras: { indoor: 2, outdoor: 2 },
        addons: ["rack", "rack", "monitor", "printer", 7],
      },
    });
    expect(s.answers.addons).toEqual(["rack", "monitor"]);
    const none = parseState({ answers: { place: "home", cameras: { indoor: 1, outdoor: 0 } } });
    expect(none.answers.addons).toBeUndefined();
  });

  it("add-on texts exist in both languages, Latin digits only, no install wording", () => {
    for (const key of [
      "addonsTitle",
      "addon_rack",
      "addon_monitor",
      "addonOut",
      "autoAdded",
    ] as const) {
      expect(en.builder[key]).toBeTruthy();
      expect(bn.builder[key]).toBeTruthy();
      expect(bn.builder[key]).not.toMatch(/[০-৯]/);
      expect(en.builder[key]).not.toMatch(/install/i);
    }
  });
});
