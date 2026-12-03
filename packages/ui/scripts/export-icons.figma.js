/* global figma */
// Read-only Figma Plugin API script (run with the Figma MCP `use_figma` tool).
// Exports every `icon/*` component on the Design System page (47:19608) as an
// SVG string. Run it twice (SLICE = [0, 35] then [35]) because one use_figma
// return is capped at 48 KB; merge the two `out` objects and pass them to
// scripts/icons-from-figma.ts to rewrite src/icons/icons.json.
const SLICE = [0, 35];
const page = await figma.getNodeByIdAsync("47:19608");
await figma.setCurrentPageAsync(page);
const icons = page
  .findAllWithCriteria({ types: ["COMPONENT"] })
  .filter((n) => n.name.startsWith("icon/"))
  .sort((a, b) => (a.name < b.name ? -1 : 1));
const out = {};
for (const n of icons.slice(...SLICE)) {
  const svg = await n.exportAsync({
    format: "SVG_STRING",
    svgIdAttribute: false,
    svgOutlineText: true,
    svgSimplifyStroke: true,
  });
  out[n.name.slice(5)] = svg.replace(/\n/g, "").replace(/\s+/g, " ");
}
return { total: icons.length, out };
