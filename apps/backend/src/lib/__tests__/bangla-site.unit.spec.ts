import type { MedusaContainer } from "@medusajs/framework/types";
import { banglaSiteEnabled, linkLocale } from "../bangla-site";
import { loadClient } from "../client";

jest.mock("../client", () => ({
  loadClient: jest.fn(async () => ({ features: { bangla: true } })),
}));

/** A container whose shop settings hold `theme`. */
const withTheme = (theme: unknown) =>
  ({ resolve: () => ({ getSetting: async () => theme }) }) as unknown as MedusaContainer;

describe("Bangla site switch (issue 1435)", () => {
  it("follows the published theme's bangla_site; a theme without it keeps Bangla on", async () => {
    expect(await banglaSiteEnabled(withTheme({ flags: { bangla_site: false } }))).toBe(false);
    expect(await banglaSiteEnabled(withTheme({ flags: { bangla_site: true } }))).toBe(true);
    expect(await banglaSiteEnabled(withTheme({ flags: {} }))).toBe(true);
    expect(await banglaSiteEnabled(withTheme(null))).toBe(true);
  });

  it("a client built without Bangla is never on, whatever the theme says", async () => {
    jest.mocked(loadClient).mockResolvedValueOnce({ features: { bangla: false } } as never);
    expect(await banglaSiteEnabled(withTheme({ flags: { bangla_site: true } }))).toBe(false);
  });

  it("links stay in English while the Bangla site is off", async () => {
    const off = withTheme({ flags: { bangla_site: false } });
    const on = withTheme({ flags: { bangla_site: true } });
    expect(await linkLocale(off, "bn")).toBe("en");
    expect(await linkLocale(on, "bn")).toBe("bn");
    expect(await linkLocale(on, "en")).toBe("en");
  });
});
