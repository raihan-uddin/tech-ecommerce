// Generates dist/base.css, dist/themes/<id>.css, dist/tokens.css (all themes,
// for Storybook and tests), dist/tailwind.css and dist/tokens.json.
// Fails the build if any theme breaks a WCAG AA text pair (#41).
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveAll, loadFigma } from "../src/model.ts";
import { baseCss, themeCss, tailwindCss } from "../src/css.ts";
import { checkContrast } from "../src/contrast.ts";
import { COLOR_TOKENS } from "../src/semantic.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
mkdirSync(`${dist}themes`, { recursive: true });

const figma = loadFigma();
const themes = resolveAll(figma);

let gate = 0;
let advisory = 0;
for (const th of themes) {
  for (const app of ["light", "dark"] as const) {
    const c = checkContrast(th.colors[app]);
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
  `tokens: ${themes.length} themes x 2 appearances, ${COLOR_TOKENS.length} colour tokens; contrast gate passed (${advisory} advisory non-text pairs)`,
);
