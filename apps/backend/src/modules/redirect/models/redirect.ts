import { model } from "@medusajs/framework/utils";

export const REDIRECT_TYPES = ["301", "410"] as const;
export type RedirectType = (typeof REDIRECT_TYPES)[number];

// One rule: an old site path and what it now answers (issue 261, 517). Both paths are locale-free
// site paths as `normalizeRedirectPath` (src/lib/redirects.ts) returns them. `type` 301 moves the
// path to `to_path`; `type` 410 says the page is gone for good and has no `to_path`.
export const Redirect = model
  .define("redirect", {
    id: model.id({ prefix: "redir" }).primaryKey(),
    from_path: model.text().unique(),
    to_path: model.text().nullable(),
    // Plain text, not an enum: Medusa builds a GraphQL enum from model.enum, and "301" is not a valid
    // GraphQL name. The check below holds the same two values.
    type: model.text().default("301"),
  })
  .checks([{ name: "redirect_type_check", expression: "type in ('301', '410')" }]);
