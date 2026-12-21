import { test } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  loadFigma,
  resolveAll,
  loadThemeDefs,
  createResolver,
  selectThemeDefs,
  unmappedModes,
} from "../src/model.ts";
import { COLOR_TOKENS } from "../src/semantic.ts";
import { TEXT } from "../src/scales.ts";
import { checkContrast, FIGMA_WINS, RAW_WINS } from "../src/contrast.ts";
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

test("each clients/<id>/theme.json defines a theme named after the client", () => {
  assert.ok(clientDirs.length >= 1, "at least one client theme file");
  for (const id of clientDirs)
    assert.ok(
      themes.some((t) => t.id === id),
      `clients/${id}/theme.json must define a theme with id "${id}"`,
    );
});

test("a Figma mode without a theme file is a warning, not a failure (one client per checkout)", () => {
  const defs = loadThemeDefs();
  const oneClient = defs.filter((d) => d.source !== `clients/${clientDirs[0]}/theme.json`);
  const missing = unmappedModes(figma, oneClient);
  assert.ok(missing.length > 0);
  assert.doesNotThrow(() => resolveAll(figma, oneClient));
});

test("CLIENT selects only that client's themes; templates only on request", () => {
  const defs = loadThemeDefs();
  const id = clientDirs[0]!;
  const own = selectThemeDefs(defs, { client: id });
  assert.ok(own.length > 0);
  assert.ok(own.every((d) => d.source === `clients/${id}/theme.json`));
  const withTemplates = selectThemeDefs(defs, { client: id, includeTemplates: true });
  assert.ok(withTemplates.some((d) => !d.source.startsWith("clients/")));
  assert.throws(() => selectThemeDefs(defs, { client: "no-such-client" }));
  assert.equal(selectThemeDefs(defs).length, defs.length);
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

test("text and status colours are Figma's exact values, light and dark (#933)", () => {
  const r = createResolver(figma);
  for (const th of themes) {
    for (const app of ["light", "dark"] as const) {
      const c = th.colors[app];
      const fig = (name: string) => r.figmaColor(name, th.figmaMode, app);
      assert.equal(c["text-muted"], fig("text/muted"));
      assert.equal(c["status-success"], fig("status/success"));
      assert.equal(c["status-success-text"], fig("status/success"));
      assert.equal(c["status-danger-text"], fig("status/danger"));
    }
  }
});

test("Figma values below AA are advisory; any other failing value blocks (#933)", () => {
  const r = createResolver(figma);
  const figmaName: Record<string, string> = {
    "text-muted": "text/muted",
    "status-success": "status/success",
    "status-success-text": "status/success",
    "status-danger-text": "status/danger",
  };
  assert.deepEqual(Object.keys(FIGMA_WINS), Object.keys(figmaName));
  for (const th of themes)
    for (const app of ["light", "dark"] as const)
      for (const [token, name] of Object.entries(figmaName))
        assert.equal(FIGMA_WINS[token]![app], r.figmaColor(name, th.figmaMode, app));

  const light = checkContrast(client.colors.light, "light");
  assert.ok(light.advisory.some((f) => f.fg === "status-success-text"));
  assert.ok(!light.gate.some((f) => f.fg === "status-success-text"));

  // Dark: Figma's value is advisory, a failing value that is not Figma's stays in the gate.
  const dark = checkContrast(client.colors.dark, "dark");
  assert.ok(dark.advisory.some((f) => f.fg === "status-danger-text"));
  assert.ok(!dark.gate.some((f) => f.fg === "status-danger-text"));
  const notFigma = checkContrast(
    { ...client.colors.dark, "status-danger-text": "#B91C1C" },
    "dark",
  );
  assert.ok(notFigma.gate.some((f) => f.fg === "status-danger-text"));
  // The light Figma value in the wrong appearance is not exempt either.
  const wrongMode = checkContrast({ ...client.colors.dark, "text-muted": "#64748B" }, "dark");
  assert.ok(wrongMode.gate.some((f) => f.fg === "text-muted"));
});

test("promo banners: only Figma's exact oranges are exempt below AA (198:242, #882)", () => {
  assert.deepEqual(RAW_WINS, { "promo-orange-from": "#F97316", "promo-orange-to": "#EA580C" });
  const onPromo = (r: ReturnType<typeof checkContrast>, kind: "gate" | "advisory", bg: string) =>
    r[kind].some((f) => f.fg === "text-inverse" && f.bg === bg);
  for (const app of ["light", "dark"] as const) {
    const figma = checkContrast(client.colors[app], app);
    assert.ok(onPromo(figma, "advisory", "promo-orange-from"));
    assert.ok(!onPromo(figma, "gate", "promo-orange-from"));
    assert.ok(!onPromo(figma, "gate", "promo-orange-to"));
  }
  // Any other failing value is gated: a lighter orange, or a teal too light for white text.
  const lighter = checkContrast(
    { ...client.colors.light, "promo-orange-from": "#FDBA74" },
    "light",
  );
  assert.ok(onPromo(lighter, "gate", "promo-orange-from"));
  const teal = checkContrast({ ...client.colors.light, "promo-teal-from": "#5EEAD4" }, "light");
  assert.ok(onPromo(teal, "gate", "promo-teal-from"));
});

test("WCAG AA: no text pair fails in any theme or appearance (#41)", () => {
  const failures: string[] = [];
  for (const th of themes) {
    for (const app of ["light", "dark"] as const) {
      for (const f of checkContrast(th.colors[app], app).gate)
        failures.push(`${th.id} ${app} ${f.fg} on ${f.bg} = ${f.ratio}`);
    }
  }
  assert.deepEqual(failures, []);
});

// Issue 1494: the light-surface ring (brand-primary-text) is about 2.4:1 on a dark brand palette's footer.
// Every dark surface needs a focus ring of at least 3:1 (WCAG 2.2 1.4.11 / 2.4.13).
test("focus ring on every dark surface is at least 3:1 in every palette and appearance (issue 1494)", () => {
  const darkSurfaces = ["surface-dark", "surface-dark-2", "brand-primary-dark", "surface-hero"];
  const failures: string[] = [];
  for (const th of themes) {
    for (const app of ["light", "dark"] as const) {
      const { results } = checkContrast(th.colors[app], app);
      for (const bg of darkSurfaces) {
        const r = results.find((x) => x.fg.startsWith("focus-ring") && x.bg === bg);
        if (!r) failures.push(`${th.id} ${app}: no focus ring pair on ${bg}`);
        else if (!r.pass) failures.push(`${th.id} ${app} ${r.fg} on ${bg} = ${r.ratio}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("checkContrast flags a broken palette", () => {
  const tm = client;
  const broken = { ...tm.colors.light, "brand-on-primary": "#5A9BF0" };
  const res = checkContrast(broken, "light");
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

test("card-phone radius follows the card radius, so a theme override reaches phone cards (issue 947)", () => {
  const css = baseCss();
  assert.match(css, /--tn-radius-card-phone: calc\(var\(--tn-radius-card\) \+ 0\.125rem\)/);
  // Default card radius is xl (12 px): 12 + 2 keeps today's 14 px.
  assert.match(css, /--tn-radius-card: var\(--tn-radius-xl\)/);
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
    "tap-target",
    "focus-inverse",
    "md:focus-inverse",
  ]);
  assert.match(out, /\.bg-brand-primary \{\s*background-color: var\(--tn-brand-primary\)/);
  assert.match(out, /\.text-fg-muted \{\s*color: var\(--tn-text-muted\)/);
  assert.match(out, /border-radius: var\(--tn-radius-card\)/);
  assert.match(out, /line-height: var\(--tw-leading, var\(--tn-text-body-leading\)\)/);
  assert.match(out, /\[data-appearance="dark"\]/);
  assert.doesNotMatch(out, /\.bg-blue-500/);
  // Issue 870: the page width adds the gutters to the content and grows up to the wide max.
  assert.match(
    out,
    /max-width: calc\(max\(var\(--tn-container\), min\(100vw - 2 \* var\(--tn-desktop-margin\), var\(--tn-container-max\)\)\) \+ 2 \* var\(--tn-gutter\)\)/,
  );
  // Issue 761: the 44 px hit area is a pseudo-element, so the control keeps its size.
  assert.match(out, /\.tap-target \{\s*position: relative;\s*&::after \{[^}]*inset: min\(/);
  // Issue 1494: inside a dark container, outline-focus-ring follows the inverse ring.
  assert.match(out, /\.focus-inverse \{\s*--tn-focus-ring: var\(--tn-focus-ring-inverse\)/);
  assert.match(out, /\.md\\:focus-inverse \{\s*--tn-focus-ring: var\(--tn-focus-ring-inverse\)/);
});

test("displayFont (#698): a theme sets --tn-font-display; none keeps Inter", () => {
  const figma = loadFigma();
  const all = resolveAll(figma, loadThemeDefs());
  const chosen = all.filter((t) => t.displayFont);
  assert.ok(chosen.length > 0, "at least one shipped theme picks a display font");
  const family = { poppins: "Poppins", montserrat: "Montserrat" } as const;
  for (const t of chosen)
    assert.match(themeCss(t), new RegExp(`--tn-font-display: "${family[t.displayFont!]}",`));
  const plain = all.find((t) => !t.displayFont)!;
  assert.doesNotMatch(themeCss(plain), /--tn-font-display/);
  assert.match(baseCss(), /--tn-font-display: var\(--tn-font-sans\)/);
});
