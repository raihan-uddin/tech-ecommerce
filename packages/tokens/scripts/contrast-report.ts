// Markdown contrast report for the shipped tokens (after code-side fixes).
//   node scripts/contrast-report.ts [--failures]
// For the raw Figma values use figma/contrast-report.mjs.
import { resolveAll } from "../src/model.ts";
import { checkContrast } from "../src/contrast.ts";

const failuresOnly = process.argv.includes("--failures");
console.log("| Theme | Appearance | Foreground | Background | Ratio | Min | Kind | Result | Use |");
console.log("|---|---|---|---|---|---|---|---|---|");
let gate = 0;
for (const th of resolveAll()) {
  for (const app of ["light", "dark"] as const) {
    const c = checkContrast(th.colors[app], app);
    gate += c.gate.length;
    for (const r of c.results) {
      if (failuresOnly && r.pass) continue;
      const res = r.pass ? "pass" : c.gate.includes(r) ? "**FAIL**" : "advisory";
      console.log(
        `| ${th.id} | ${app} | ${r.fg} ${r.fgValue} | ${r.bg} ${r.bgValue} | ${r.ratio} | ${r.min} | ${r.kind} | ${res} | ${r.use} |`,
      );
    }
  }
}
process.exit(gate ? 1 : 0);
