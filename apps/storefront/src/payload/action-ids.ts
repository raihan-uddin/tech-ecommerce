import { readFileSync } from "node:fs";
import { join } from "node:path";

// Which server actions the CMS container may run (security review of #1308). Next runs any
// action id it knows on any page, so a shop action posted to /cms would run inside the CMS
// container. Its proxy lets a `Next-Action` through only when the id belongs to Payload's code
// (our (payload) route group or @payloadcms/*), read once from the build's action manifest.
// No manifest = no actions (fails closed, logged).

type Manifest = { node?: Record<string, { filename?: string }> };

/** The ids of Payload's own server actions in a build's server-reference manifest. */
export function payloadActionIds(manifest: Manifest): Set<string> {
  return new Set(
    Object.entries(manifest.node ?? {})
      .filter(([, v]) => /\/\(payload\)\/|[\\/]@payloadcms[\\/]/.test(v.filename ?? ""))
      .map(([id]) => id),
  );
}

let cached: Set<string> | undefined;

/** Payload's action ids in this build (`.next/server/server-reference-manifest.json`). */
export function cmsActionIds(): Set<string> {
  if (!cached) {
    try {
      const file = join(process.cwd(), ".next", "server", "server-reference-manifest.json");
      cached = payloadActionIds(JSON.parse(readFileSync(file, "utf8")) as Manifest);
    } catch (error) {
      console.error("CMS: cannot read the server action manifest; refusing every action", error);
      cached = new Set();
    }
  }
  return cached;
}
