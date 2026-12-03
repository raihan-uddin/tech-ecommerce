/**
 * Matrix keys that no backend route enforces yet (#296). Each is enforced elsewhere or by an
 * admin screen that does not exist at launch:
 *
 * - `content.edit`: Payload's admin (inside the storefront app, after launch). `content.view`
 *   already guards the redirects list (GET /admin/redirects).
 * - `theme.view`, `theme.edit`, `theme.publish`: the Theme & Layout screen (admin extension).
 * - `audit.export`: the audit CSV export (post-launch, see modules-and-apis.md).
 *
 * `route-table.unit.spec.ts` fails if a key listed here is used by a route rule, and
 * `rbac.spec.ts` fails if a matrix key is neither probed nor listed here. So adding a route for one
 * of these keys means moving it out of this list and into a probe in `rbac.spec.ts`.
 */
export const KEYS_WITHOUT_BACKEND_ROUTE = [
  "audit.export",
  "content.edit",
  "theme.edit",
  "theme.publish",
  "theme.view",
] as const;
