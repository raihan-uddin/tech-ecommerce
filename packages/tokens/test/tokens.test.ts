import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadFigma, resolveAll, loadThemeDefs, createResolver } from "../src/model.ts";
import { COLOR_TOKENS } from "../src/semantic.ts";
import { TEXT } from "../src/scales.ts";
import { checkContrast } from "../src/contrast.ts";
import { baseCss, themeCss, tailwindCss } from "../src/css.ts";
import { contrastRatio } from "../src/color.ts";

const pkg = fileURLToPath(new URL("../", import.meta.url));
const figma = loadFigma();
const themes = resolveAll(figma);
// Client theme ids come from clients/<id>/theme.json; no client names in package code.
const clientDirs = [
  ...new Set(
    themes.filter((t) => t.source.startsWith("clients/")).map((t) => t.source.split("/")[1]!),
  ),
];
const client = themes.find((t) => t.id === clientDirs[0])!;

test("Figma export is intact (hash and counts)", () => {
  const out = execFileSync(process.execPath, ["figma/save-export.mjs", "--check"], {
    cwd: pkg,
    encoding: "utf8",
  });
  assert.match(out, /OK/);
  const theme = figma.collections.find((c) => c.name === "Theme Colors")!;
  assert.equal(theme.modes.length, 10);
  assert.equal(
    figma.collections.reduce((n, c) => n + c.variables.length, 0),
    63,
  );
});

test("every Figma mode is a theme, and both client themes exist", () => {
  const modes = figma.collections
    .find((c) => c.name === "Theme Colors")!
    .modes.map((m) => m.name)
    .sort();
  assert.deepEqual(themes.map((t) => t.figmaMode).sort(), modes);
  assert.ok(clientDirs.length >= 2, "at least two client theme files");
  for (const id of clientDirs)
    assert.ok(
      themes.some((t) => t.id === id),
      `clients/${id}/theme.json must define a theme with id "${id}"`,
    );
});

test("every theme resolves every token to a hex colour in light and dark", () => {
  for (const th of themes) {
    for (const app of ["light", "dark"] as const) {
      assert.deepEqual(
        Object.keys(th.colors[app]),
        COLOR_TOKENS.map((t) => t.name),
      );
      for (const [k, v] of Object.entries(th.colors[app]))
        assert.match(v, /^#[0-9A-F]{6}([0-9A-F]{2})?$/, `${th.id} ${app} ${k}`);
    }
  }
});

test("Figma-sourced tokens equal the Figma values unless a theme overrides them", () => {
  const r = createResolver(figma);
  const tm = client;
  assert.equal(
    tm.colors.light["brand-primary"],
    r.figmaColor("brand/primary", tm.figmaMode, "light"),
  );
  assert.equal(tm.colors.dark["surface-card"], r.figmaColor("surface/card", tm.figmaMode, "dark"));
  assert.equal(tm.colors.dark["brand-primary-text"], tm.overrides!.dark!["brand-primary-text"]);
});

test("WCAG AA: no text pair fails in any theme or appearance (#41)", () => {
  const failures: string[] = [];
  for (const th of themes) {
    for (const app of ["light", "dark"] as const) {
      for (const f of checkContrast(th.colors[app]).gate)
        failures.push(`${th.id} ${app} ${f.fg} on ${f.bg} = ${f.ratio}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("checkContrast flags a broken palette", () => {
  const tm = client;
  const broken = { ...tm.colors.light, "brand-on-primary": "#5A9BF0" };
  const res = checkContrast(broken);
  assert.ok(res.gate.some((f) => f.fg === "brand-on-primary"));
  assert.equal(Math.round(contrastRatio("#FFFFFF", "#000000")), 21);
});

test("type scale matches the Figma text styles", () => {
  for (const t of TEXT) {
    if (!t.figmaStyle) continue;
    const s = figma.textStyles.find((x) => x.name === t.figmaStyle);
    assert.ok(s, `Figma style ${t.figmaStyle}`);
    assert.equal(s.fontSize, t.size, t.name);
    assert.equal(s.lineHeight.value, t.leading, t.name);
  }
});

test("generators are deterministic and scope themes by data-theme / data-appearance", () => {
  const tm = client;
  assert.equal(
    themeCss(tm),
    themeCss(resolveAll(loadFigma(), loadThemeDefs()).find((t) => t.id === tm.id)!),
  );
  const css = themeCss(tm);
  const sel = `[data-theme="${tm.id}"]`;
  assert.ok(css.includes(`${sel} {`));
  assert.ok(css.includes(`${sel}[data-appearance="dark"] {`));
  assert.ok(css.includes(`(prefers-color-scheme: dark) {\n  ${sel}[data-appearance="system"]`));
  assert.equal(baseCss(), baseCss());
  assert.match(baseCss(), /--tn-font-sans: "Inter", "Hind Siliguri"/);
  assert.ok(baseCss().includes(":lang(bn) {\n  --tn-text-display-leading"));
});

test("Tailwind v4: token utilities resolve to theme variables; default palette is gone (#39)", async () => {
  const { compile } = await import("@tailwindcss/node");
  const compiler = await compile(`@import "tailwindcss";\n${tailwindCss()}`, {
    base: pkg,
    onDependency: () => {},
  });
  const out = compiler.build([
    "bg-brand-primary",
    "text-fg-muted",
    "rounded-card",
    "shadow-card",
    "text-body",
    "dark:bg-surface-card",
    "bg-blue-500",
    "max-w-page",
    "md:px-gutter",
  ]);
  assert.match(out, /\.bg-brand-primary \{\s*background-color: var\(--tn-brand-primary\)/);
  assert.match(out, /\.text-fg-muted \{\s*color: var\(--tn-text-muted\)/);
  assert.match(out, /border-radius: var\(--tn-radius-card\)/);
  assert.match(out, /line-height: var\(--tw-leading, var\(--tn-text-body-leading\)\)/);
  assert.match(out, /\[data-appearance="dark"\]/);
  assert.doesNotMatch(out, /\.bg-blue-500/);
  assert.match(out, /max-width: var\(--tn-container\)/);
});
