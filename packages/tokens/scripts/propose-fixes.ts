// Lists every failing contrast pair after the current overrides and proposes
// the nearest passing foreground (ensureContrast). Copy accepted values into
// the theme file's `overrides` (clients/<id>/theme.json or themes/templates.json).
//   node scripts/propose-fixes.ts
import { resolveAll } from "../src/model.ts";
import { checkContrast } from "../src/contrast.ts";
import { ensureContrast } from "../src/color.ts";

for (const th of resolveAll()) {
  for (const app of ["light", "dark"] as const) {
    const c = checkContrast(th.colors[app], app);
    for (const f of c.failures) {
      const bgs = c.results.filter((r) => r.fg === f.fg && r.kind === f.kind).map((r) => r.bgValue);
      console.log(
        [
          th.id,
          app,
          f.kind,
          `${f.fg} ${f.fgValue}`,
          `on ${f.bg} ${f.bgValue}`,
          f.ratio,
          `-> ${f.fg}: ${ensureContrast(f.fgValue, bgs, f.min)}`,
        ].join("\t"),
      );
    }
  }
}
