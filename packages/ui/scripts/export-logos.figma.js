/* global figma */
// Read-only Figma Plugin API script (run with the Figma MCP `use_figma` tool).
// Exports the header logo options A-D (light + dark) and the favicon of each
// client from the Design System page as SVG strings. One use_figma return is
// capped at 48 KB, so run it once per slice of IDS (2-4 logos per call) and
// write each `logoexport` entry to clients/<id>/brand/ as listed in
// clients/<id>/brand/logos.json (figmaNode = node id below).
const IDS = [
  // first client: options A-D light/dark (Logo set 17:5188), then favicon
  "72:682",
  "72:705",
  "72:728",
  "72:751",
  "72:775",
  "72:799",
  "72:817",
  "72:835",
  "69:672",
  // second client: options A-D light/dark, then favicon (logo mark, full colour)
  "72:849",
  "72:863",
  "72:876",
  "72:889",
  "72:900",
  "72:911",
  "72:917",
  "72:923",
  "61:1529",
];
const SLICE = [0, 2];
const page = await figma.getNodeByIdAsync("47:19608");
await figma.setCurrentPageAsync(page);
const out = {};
for (const id of IDS.slice(...SLICE)) {
  const n = await figma.getNodeByIdAsync(id);
  out[id] = await n.exportAsync({
    format: "SVG_STRING",
    svgIdAttribute: false,
    svgOutlineText: true,
    svgSimplifyStroke: true,
  });
}
return { logoexport: out };
