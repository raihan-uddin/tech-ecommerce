// Generates dist/base.css, dist/themes/<id>.css, dist/payload-admin/<id>.css (the CMS admin
// theme, issue 589), dist/tokens.css (the shipped
// themes in one file, for Storybook and tests), dist/tailwind.css and dist/tokens.json.
//
// One client per installation: with CLIENT=<id> only clients/<id>/theme.json is
// built. TN_INCLUDE_TEMPLATES=1 adds the template themes (theme showcase).
// Without CLIENT (local dev, Storybook) every defined theme is built.
// Fails the build if any shipped theme breaks a WCAG AA text pair (#41).
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  resolveAll,
  loadFigma,
  loadThemeDefs,
  selectThemeDefs,
  unmappedModes,
} from "../src/model.ts";
import { baseCss, payloadAdminCss, themeCss, tailwindCss } from "../src/css.ts";
import { checkContrast } from "../src/contrast.ts";
import { COLOR_TOKENS } from "../src/semantic.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
mkdirSync(`${dist}themes`, { recursive: true });
mkdirSync(`${dist}payload-admin`, { recursive: true });

const figma = loadFigma();
const allDefs = loadThemeDefs();
const missing = unmappedModes(figma, allDefs);
if (missing.length)
  console.warn(
    `warning: Figma modes with no theme file in this checkout (not built): ${missing.join(", ")}`,
  );
const client = process.env.CLIENT || undefined;
if (!client) console.warn("warning: CLIENT is not set; building every defined theme (dev mode)");
const themes = resolveAll(
  figma,
  selectThemeDefs(allDefs, { client, includeTemplates: process.env.TN_INCLUDE_TEMPLATES === "1" }),
);

let gate = 0;
let advisory = 0;
for (const th of themes) {
  for (const app of ["light", "dark"] as const) {
    const c = checkContrast(th.colors[app], app);
    for (const f of c.gate)
      console.error(
        `CONTRAST FAIL ${th.id} ${app}: ${f.fg} ${f.fgValue} on ${f.bg} ${f.bgValue} = ${f.ratio} (< ${f.min}, ${f.use})`,
      );
    gate += c.gate.length;
    advisory += c.advisory.length;
  }
}
if (gate) {
  console.error(
    `${gate} text pair(s) fail WCAG AA. Fix the theme overrides (scripts/propose-fixes.ts) before building.`,
  );
  process.exit(1);
}

const base = baseCss();
writeFileSync(`${dist}base.css`, base);
const themeFiles = themes.map((th) => {
  const css = themeCss(th);
  writeFileSync(`${dist}themes/${th.id}.css`, css);
  writeFileSync(`${dist}payload-admin/${th.id}.css`, payloadAdminCss(th));
  return css;
});
writeFileSync(`${dist}tokens.css`, [base, ...themeFiles].join("\n"));
writeFileSync(`${dist}tailwind.css`, tailwindCss());
writeFileSync(
  `${dist}tokens.json`,
  JSON.stringify(
    {
      figmaExport: figma.fnv1a,
      tokens: COLOR_TOKENS.map(({ name, tailwind, use, note }) => ({
        name,
        cssVar: `--tn-${name}`,
        tailwind,
        use,
        note,
      })),
      themes: themes.map(({ id, label, figmaMode, source, colors }) => ({
        id,
        label,
        figmaMode,
        source,
        colors,
      })),
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `tokens: ${themes.length} themes x 2 appearances, ${COLOR_TOKENS.length} colour tokens; contrast gate passed (${advisory} advisory pairs)`,
);
