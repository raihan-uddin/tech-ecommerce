import { valueLabel } from "../filter-pages";

const yesNo = (label: unknown) => ({ key: "k", label, type: "boolean", unit: null, options: null });

describe("the heading of a yes/no landing page (issue 1818)", () => {
  it.each([
    ["Audio", "অডিও", "অডিওসহ", "অডিও ছাড়া"],
    // A name that ends in a Latin letter or digit gets a hyphen.
    ["PoE", "PoE", "PoE-সহ", "PoE ছাড়া"],
    ["Storage 2", "স্টোরেজ 2", "স্টোরেজ 2-সহ", "স্টোরেজ 2 ছাড়া"],
    // No Bangla: the standard word, else the English name.
    ["Colour at night", "", "কালার নাইট ভিশনসহ", "কালার নাইট ভিশন ছাড়া"],
    ["Siren", undefined, "Siren-সহ", "Siren ছাড়া"],
  ])("%s / %j", (en, bn, yes, no) => {
    expect(valueLabel(yesNo({ en, bn }), "true")).toEqual({ en, bn: yes });
    expect(valueLabel(yesNo({ en, bn }), "false")).toEqual({ en: `No ${en}`, bn: no });
  });

  it("an option without Bangla keeps its English label, in both languages", () => {
    const signal = {
      ...yesNo({ en: "Signal" }),
      type: "enum",
      options: [{ value: "hd_analog", label: { en: "HD analog" } }],
    };
    expect(valueLabel(signal, "hd_analog")).toEqual({ en: "HD analog", bn: "HD analog" });
  });
});
