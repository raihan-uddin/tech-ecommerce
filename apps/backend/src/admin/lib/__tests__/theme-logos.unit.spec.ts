import { LOGO_NAMES, LOGO_SLOTS, sameTheme } from "../theme";

// Theme & Layout logo slots (issue 357), admin side.
describe("logo slots", () => {
  const base = {
    palette: "p1",
    hero: "a" as const,
    flags: { installation: true, shopper_dark_mode: false },
  };
  const logo = (url: string) => ({ url, width: 200, height: 48 });

  it("a logo is part of the look; no logos and empty logos are the same look", () => {
    expect(sameTheme(base, { ...base, logos: {} })).toBe(true);
    expect(sameTheme(base, { ...base, logos: { dark: logo("https://m/x.png") } })).toBe(false);
    expect(
      sameTheme(
        { ...base, logos: { dark: logo("https://m/x.png") } },
        { ...base, logos: { dark: logo("https://m/y.png") } },
      ),
    ).toBe(false);
    // The square mark (issue 1423) is part of the look too.
    const mark = { url: "https://m/mark.png", width: 512, height: 512 };
    expect(sameTheme(base, { ...base, logos: { mark } })).toBe(false);
  });

  it("every slot is named in English and Bangla, with Latin digits only", () => {
    expect(LOGO_SLOTS).toEqual(["light", "dark", "footer", "mark"]);
    for (const slot of LOGO_SLOTS) {
      const n = LOGO_NAMES[slot];
      for (const text of [n.label, n.help]) {
        expect(text.en).toBeTruthy();
        expect(text.bn).toBeTruthy();
        expect(text.bn).not.toMatch(/[০-৯]/);
      }
    }
  });
});
