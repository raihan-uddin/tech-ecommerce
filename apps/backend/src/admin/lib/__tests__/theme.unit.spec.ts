import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { SWATCH_VARIABLES, swatches, themeAccess } from "../theme";

const ROOT = path.resolve(__dirname, "../../../../../..");
const figma = JSON.parse(
  readFileSync(path.join(ROOT, "packages/tokens/figma/variables.json"), "utf8"),
);
/** Every palette of every client (names stay in clients/<id>/). */
const palettes = readdirSync(path.join(ROOT, "clients"))
  .map((id) => path.join(ROOT, "clients", id, "theme.json"))
  .filter((file) => existsSync(file))
  .flatMap(
    (file) => JSON.parse(readFileSync(file, "utf8")).themes as { id: string; figmaMode: string }[],
  );

describe("palette swatches", () => {
  it("covers several palettes", () => expect(palettes.length).toBeGreaterThan(2));
  it.each(palettes.map((p) => [p.id, p.figmaMode]))(
    "%s: every swatch is a colour from the Figma export",
    (_id, mode) => {
      const s = swatches(figma, mode);
      expect(Object.keys(s ?? {})).toEqual(Object.keys(SWATCH_VARIABLES));
      for (const value of Object.values(s!)) expect(value).toMatch(/^#[0-9A-Fa-f]{6}$/);
    },
  );
  it("a mode that is not in the export has no swatches", () => {
    expect(swatches(figma, "No such mode")).toBeNull();
  });
});

describe("themeAccess", () => {
  const me = (permissions: string[]) => ({ role: "custom", permissions });
  it("viewing needs theme.view; publishing needs theme.edit and theme.publish", () => {
    expect(themeAccess(undefined)).toEqual({ view: false, publish: false });
    expect(themeAccess(me(["theme.view"]))).toEqual({ view: true, publish: false });
    expect(themeAccess(me(["theme.view", "theme.edit"])).publish).toBe(false);
    expect(themeAccess(me(["theme.view", "theme.edit", "theme.publish"])).publish).toBe(true);
  });
});
