import { model } from "@medusajs/framework/utils";

// One 301 rule: an old site path and where it goes now (issue 261). Both are locale-free site
// paths as `normalizeRedirectPath` (src/lib/redirects.ts) returns them.
export const Redirect = model.define("redirect", {
  id: model.id({ prefix: "redir" }).primaryKey(),
  from_path: model.text().unique(),
  to_path: model.text(),
});
