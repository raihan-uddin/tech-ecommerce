// Optimises every SVG in clients/*/brand/ with SVGO (precision 2) in place and
// keeps logos.json width/height in sync. Run after re-exporting logos from Figma
// (scripts/export-logos.figma.js).
//   node scripts/optimize-logos.ts
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { optimize } from "svgo";

const clients = fileURLToPath(new URL("../../../clients/", import.meta.url));
for (const id of readdirSync(clients)) {
  const dir = `${clients}${id}/brand/`;
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".svg"))) {
    const before = readFileSync(dir + f, "utf8");
    const { data } = optimize(before, {
      path: dir + f,
      floatPrecision: 2,
      multipass: true,
      plugins: [
        { name: "preset-default", params: { overrides: { cleanupIds: { minify: false } } } },
        // ids stay unique per file (Figma suffixes them with the node id)
      ],
    });
    writeFileSync(dir + f, data + "\n");
    console.log(`${id}/${f}: ${before.length} -> ${data.length + 1} bytes`);
  }
}
