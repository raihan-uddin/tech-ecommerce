from gen_C_lib import sub, epic

S0, S4 = "S0 · Foundation", "S4 · Cart, checkout & accounts"
AD, BE, CMS = "area:admin", "area:backend", "area:cms"
P0, P1 = "priority:p0", "priority:p1"
FEAT, CHORE = "type:feature", "type:chore"
SPEC = "docs/admin-panel-spec.md"
WF = "docs/WORKFLOW.md §2"
HO = "docs/HANDOFF.md §2 item 9"

MATRIX = """| Role | Catalogue | Prices | Cost price & margin | Stock | Orders | Refunds | Customers + export | Promotions | Theme | Content (Payload) | Settings | Payment / courier keys |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Owner** | Edit | Edit | View + edit | Edit (all locations) | Edit | Edit | View + export | Edit | Edit + publish | Edit + publish | Edit | Edit |
| **Manager** | Edit | Edit | View | Edit (all locations) | Edit | Edit (up to limit set by Owner) | View + export | Edit | View | Edit + publish | View | — |
| **Sales / Showroom** | View | View | **— (never)** | Edit own location | Create + edit | — | View, **no export (never)** | View | — | — | — | — |
| **Warehouse / Stock** | View | View | — | Edit (all locations), transfers, stock count | View + pack / fulfil | — | — (name + address on orders only) | — | — | — | — | — |
| **Accounts** | View | View | View | View | View | Edit | View + export | View | — | — | View | View status only (no secrets) |
| **Content editor** | Edit content fields only (text, specs, media, SEO, Bangla) | — | — | View | — | — | — | View | — | Edit (draft; publish if granted) | — | — |
| **Support (read-only)** | View | View | — | View | View | — | View, no export | View | View | View | — | — |
| **Developer / our support** | Edit | Edit | View | Edit | Edit | — | View, no export | Edit | Edit + publish | Edit + publish | Edit | Edit |

Rules that apply on top of the table:
- **Developer / our support** is disabled by default and only works during a break-glass grant approved by the Owner (time-boxed, logged).
- Sales / Showroom never see cost price or margin anywhere (API, UI, CSV, search index) and never export customers.
- Only Owner can manage staff and roles (`staff.manage`). Manager can invite Sales / Showroom and Warehouse / Stock only.
- Every write in every column is audited."""

ACCESS = epic(
    "C-02", "Admin and access: staff accounts, roles, permissions and audit log", S0, ["type:epic", AD, BE, P0], ["C-01"],
    summary="Staff log in safely, get a ready-made role with clear permissions per module, see only the fields their role allows, and every "
            "important change is logged. The client never builds permissions from scratch; our support team gets access only with the client's consent.",
    figma=["A17", "A18", "A16"],
    spec=[SPEC + " §1 Settings (staff & roles, 2FA, audit log)", SPEC + " §5.2 (roles and audit log are mandatory)", HO, WF],
    details="Medusa v2 admin has users, invites and email/password login, but **no roles or permissions** (every admin user can do everything; verify on the pinned version), "
            "no 2FA, no lockout policy and no audit log. Payload has its own users and collection-level access control. We add:\n"
            "- an `rbac` module (roles, permissions, user ↔ role, location scope) with **seeded default roles**;\n"
            "- API middleware that enforces permissions on every `/admin/*` route (deny by default), plus field-level stripping for cost/margin and export blocks;\n"
            "- login security (password policy, lockout, session timeout, TOTP 2FA), offboarding, break-glass access;\n"
            "- the same roles in Payload via a shared identity;\n"
            "- an append-only `audit` module and screens.\n\n"
            "### Role matrix (single source of truth: `apps/backend/src/modules/rbac/matrix.ts`)\n\n" + MATRIX + "\n\n"
            "Done = a fresh install has these roles, the first account is Owner, staff are invited by picking a role, the matrix is enforced by the server "
            "and proven by tests, and the activity log answers who changed what and when.",
    ac=["Fresh install seeds the 8 default roles with descriptions; first account is Owner",
        "Every cell of the matrix is enforced by the API and covered by an automated test",
        "Sales / Showroom never receive cost price or margin and cannot export customers (tests on API, CSV and search)",
        "Price, stock, refund, settings and role changes appear in the activity log with user, time, before and after; log filters and CSV export work",
        "Same roles govern Payload content access",
        "Disabling a user ends all their sessions immediately",
        "Break-glass access needs Owner consent, expires, and is logged"],
    deps=["C-01", "Area A: Redis (sessions), email sending for invites", "Area D: Payload CMS setup (for the Payload roles sub)"],
    oos=["B · Modern staff & roles screens (P4 sub in C-20)", "Server/SSH/database access for our team (area A ops runbook)"],
    subs=[
        sub("Access: permission keys and role matrix as code", S0, [FEAT, BE, P0],
            summary="Define every permission key and the default role matrix in one typed file that drives seeding, enforcement, UI previews and tests.",
            figma=["A17"], spec=[SPEC + " §5.2"],
            details="- Permission keys per module: `catalogue.view|edit|edit_content`, `prices.view|edit`, `cost.view|edit`, `stock.view|edit|edit_own_location|transfer|count`, `orders.view|create|edit|fulfil`, `refunds.create` (+ optional amount limit), `customers.view|export|delete`, `promotions.view|edit`, `theme.view|edit|publish`, `content.view|edit|publish`, `settings.view|edit`, `integrations.keys.view_status|edit`, `staff.manage`, `staff.invite_limited`, `audit.view|export`, `reviews.moderate`, `demand.view`, `breakglass.grant`.\n"
                    "- `matrix.ts` maps each default role to its keys exactly as in the epic table, with a plain-language description and 'can / can't' sentences per role (EN + বাংলা).\n"
                    "- Exported for backend, admin extensions and Payload.",
            ac=["Matrix file matches the epic table (snapshot test)", "Each role has EN and বাংলা descriptions and can/can't lists"],
            deps=["C-01"]),
        sub("Access: rbac module and seeded default roles", S0, [FEAT, BE, P0],
            summary="Custom `rbac` module; the install/seed script creates the eight default roles and makes the first account Owner.",
            figma=["A17"], spec=[SPEC + " §5.2"],
            details="- Models: `role` (key, name, description, is_default, base_role_key for custom copies), `role_permission`, link `user ↔ role` (one role per user), `user_location_scope`.\n"
                    "- Seed: Owner, Manager, Sales / Showroom, Warehouse / Stock, Accounts, Content editor, Support (read-only), Developer / our support (disabled until break-glass).\n"
                    "- First admin account created by install is Owner.\n"
                    "- Re-running the seed updates default roles to the current matrix but never touches custom roles.\n"
                    "- Service `can(userId, key, {locationId?, amount?})`.",
            ac=["Fresh DB + seed → 8 roles with descriptions, first user Owner", "Seed is idempotent and leaves custom roles alone", "Unit tests for `can()` incl. location scope and refund limit"],
            deps=["Previous sub"]),
        sub("Access: per-client role presets in clients/<id>/", S0, [CHORE, BE, P0],
            summary="Let a client add or adjust roles through `clients/<id>/roles.json`, applied by the install/seed script.",
            spec=[WF + " (clients/<id>/)", HO],
            details="- File format: `extends` a default role key, add/remove permission keys, name, descriptions.\n- Example kept in docs: Arvex adds **Dealer sales** later (dealer mode) based on Sales / Showroom plus dealer price lists.\n- Validation: unknown permission keys fail the seed.\n- tmebd and arvex start with the defaults only.",
            ac=["A preset file adds a role on seed for that client only", "Invalid key fails seed with a clear message", "No client-specific code paths"],
            deps=["Previous sub"]),
        sub("Access: permission enforcement middleware on admin APIs", S0, [FEAT, BE, P0],
            summary="Middleware that maps every admin route (Medusa core and ours) to permission keys, deny by default.",
            spec=[SPEC + " §5.2"],
            details="- Route table `METHOD path → key` in `apps/backend/src/api/middlewares.ts`, covering core product, price, inventory, order, fulfillment, payment/refund, customer, promotion, user/invite, store routes and all custom routes.\n"
                    "- Unmapped `/admin/*` routes → Owner only; CI check fails when a new custom route has no mapping.\n"
                    "- Location scope for `stock.edit_own_location`; refund amount limit for Manager.\n- 403 responses carry a readable reason for the UI.",
            ac=["Unmapped route denied (test)", "CI check catches an unmapped custom route", "Location scope and refund limit enforced (tests)"],
            deps=["rbac module sub"]),
        sub("Access: field-level rules for cost price, margin and customer export", S0, [FEAT, BE, P0],
            summary="Make sure cost price and margin never leave the server for roles without `cost.view`, and customer export is blocked without `customers.export`.",
            spec=[SPEC + " §5.2 (showroom staff never see cost prices or export customers)"],
            details="- Cost/margin live only in our `variant_cost` module (C-03); responses that join them pass through a serializer that drops fields without `cost.view`.\n"
                    "- Also covered: product CSV export, admin search index (Meilisearch admin index has no cost fields), PDFs, logs, error messages, Copilot context later.\n"
                    "- Customer export endpoints and bulk list sizes above a threshold require `customers.export`; Medusa native customer list paging is capped for roles without it.",
            ac=["Sales / Showroom: no cost or margin in any API response, CSV or search result (tests)", "Sales / Showroom and Support get 403 on customer export", "Audit entry for every export"],
            deps=["Enforcement middleware sub", "C-03 cost module"]),
        sub("Access: staff invite by email or phone with role pick and preview", S4, [FEAT, AD, BE, P0],
            summary="Invite a person by email or phone, choose a role from the list (no permission ticking), and see 'this person can / can't…' before sending.",
            figma=["A17"], spec=[SPEC + " §1 Settings"],
            details="- Form: name, email or phone, role (dropdown of default + custom roles with descriptions), location (for Sales / Showroom and Warehouse / Stock).\n"
                    "- Preview panel lists can/can't sentences from the matrix.\n"
                    "- Email: invite link via Medusa invite + our role assignment on accept. Phone: copyable invite link + WhatsApp share (SMS once a gateway exists); login identifier is still email at launch (see open questions).\n"
                    "- Invite expires in 72 h; pending invites can be resent or revoked. Manager can invite only Sales / Showroom and Warehouse / Stock.\n- Invites audited.",
            ac=["Owner invites a Sales / Showroom user with location in one step", "Preview text matches the matrix", "Expired/revoked invite cannot be accepted (test)"],
            deps=["rbac module sub"]),
        sub("Access: roles screen with duplicate, custom roles and reset to default", S4, [FEAT, AD, BE, P0],
            summary="Admin UI route `Settings → Staff & roles` listing staff and roles; custom roles are made by duplicating a default role.",
            figma=["A17"], spec=[SPEC + " §1 Settings"],
            details="- Staff table (A17): Name, Role, Location, Last active, 2FA; actions change role, change location, disable.\n"
                    "- Roles list: default roles (locked, cannot be deleted; 'Reset to default' restores matrix permissions) and custom roles (duplicate of a default, editable toggles grouped by module, deletable when no user has it).\n"
                    "- Guard: at least one active Owner must always exist (cannot demote/disable the last Owner).\n- Only Owner (`staff.manage`) can edit roles. All changes audited with before/after.",
            ac=["Default roles cannot be deleted (API + UI)", "Reset to default restores the matrix (test)", "Last Owner cannot be removed or demoted (test)", "Role changes appear in the activity log"],
            deps=["Invite sub"]),
        sub("Access: login security (password policy, lockout, session timeout)", S4, [FEAT, BE, P0],
            summary="Harden Medusa email/password login for staff.",
            figma=["A17"], spec=[SPEC + " §5.2"],
            details="- Password policy: min 12 characters, block common/breached passwords (local list), no reuse of last 5.\n"
                    "- Lockout: 5 failed attempts → 15 min lock per account + per-IP rate limit; Owner can unlock; lock events audited.\n"
                    "- Sessions: idle timeout 30 min, absolute 12 h (settings), stored in Redis with a per-user session version so revoke is instant.\n- Password reset by email link, expires in 1 h.\n- Login success/failure logged (IP, user agent).",
            ac=["6th wrong password within window is refused (test)", "Idle session expires (test with fake clock)", "Weak password rejected"],
            deps=["Area A: Redis"]),
        sub("Access: two-step login (TOTP) for staff", S4, [FEAT, BE, AD, P0],
            summary="TOTP 2FA (authenticator app) for staff, required for all staff as A17 shows, with recovery codes.",
            figma=["A17"], spec=[SPEC + " §1 Settings (2FA)"],
            details="- Custom Medusa auth step after emailpass: enrol (QR + secret), verify, 10 one-time recovery codes.\n- Setting 'Require 2FA for all staff' (on by default); users without 2FA are forced to enrol on next login.\n- Owner can reset a user's 2FA (audited).\n- Fallback if a custom auth step proves impractical: Cloudflare Access in front of the admin (decide early, record in issue).",
            ac=["Staff without 2FA cannot reach admin APIs once required (test)", "Recovery code works once only", "2FA column on staff table reflects status"],
            deps=["Login security sub"]),
        sub("Access: offboarding (disable user and revoke sessions)", S4, [FEAT, BE, AD, P0],
            summary="Disabling a staff member blocks login and ends every active session at once.",
            figma=["A17"], spec=[SPEC + " §5.2"],
            details="- `Disable` action: sets user inactive, bumps session version (all tokens invalid), revokes pending invites they sent, clears 2FA trusted devices.\n- Their audit history and authored notes stay.\n- Open assignments (orders, claims) listed for reassignment.\n- Re-enable possible by Owner. Payload session revoked too.",
            ac=["Disabled user's existing session gets 401 on the next request (test)", "Payload access also ends", "Action audited"],
            deps=["Login security sub", "Payload roles sub"]),
        sub("Access: break-glass access for our support team", S4, [FEAT, BE, AD, P0],
            summary="Our support can get time-boxed access only after the client's Owner consents; everything is logged.",
            spec=[SPEC + " §5.2", HO + " (one installation per client)"],
            details="- Developer / our support accounts exist but are disabled.\n- Request: our support asks (in admin or by email); Owner clicks 'Grant support access' choosing duration (1 h / 24 h / 72 h) and a reason → consent record (who, when, duration, reason).\n"
                    "- During the grant: banner in admin, every action tagged `breakglass` in the audit log; Owner can end it any time. Auto-expiry revokes sessions.\n"
                    "- Email to Owner on start and end with a summary of actions.\n- Emergency without Owner reachable: not allowed in the app; handled by contract/ops (area A runbook).",
            ac=["Support account cannot log in without an active grant (test)", "Grant expires automatically and sessions end (test)", "All break-glass actions filterable in the activity log"],
            deps=["rbac module sub", "Audit module sub"]),
        sub("Access: same roles in Payload admin for content", S4, [FEAT, CMS, P0],
            summary="Staff use one identity and one role for Medusa admin and Payload (content) at launch.",
            spec=[WF + " (Payload runs inside the storefront app)", SPEC + " §5.2"],
            details="- Payload custom auth strategy that accepts the Medusa admin session/JWT (or a short-lived token exchanged from it) and loads the user's role and permissions from the backend.\n"
                    "- Collection/global access: `content.view` read; `content.edit` create/update drafts; `content.publish` publish; hero (C-08) and pages/blog follow the same keys; theme stays in Medusa (C-14).\n"
                    "- No separate Payload passwords; Payload admin link from Medusa admin.\n- Payload changes written to the same audit log via a hook.",
            ac=["Content editor can edit drafts in Payload; Support (read-only) can only view; Sales / Showroom has no Payload access (tests)", "Disabling a user in Medusa blocks Payload", "Payload edits appear in the activity log"],
            deps=["Area D: Payload setup", "rbac module sub"]),
        sub("Access: hide restricted Medusa admin UI per role", S4, [FEAT, AD, P1],
            summary="Our widgets and routes respect permissions; document which native Medusa pages stay visible (and return 403) per role.",
            spec=[SPEC + " §5.2"],
            details="- `usePermission(key)` hook from `/admin/me/permissions`.\n- Widgets render nothing or 'no access'.\n- Best-effort: hide native sidebar items if Medusa allows; otherwise list them in the staff guide.",
            ac=["Cost widget never renders for Sales / Showroom", "Native-page visibility per role documented"],
            deps=["Enforcement middleware sub"]),
        sub("Audit log: append-only module and capture of changes", S0, [FEAT, BE, P0],
            summary="Record who changed what and when for prices, stock, refunds, settings, roles, logins and break-glass.",
            spec=[SPEC + " §5.2"],
            details="- `audit_entry`: actor_user_id, actor_role, breakglass flag, action, entity_type, entity_id, before, after, ip, user_agent, source (`medusa` | `payload` | `system`), created_at. Append-only; no update/delete API.\n"
                    "- Capture: middleware on non-GET `/admin/*` + subscribers for price, inventory level, refund/payment, order cancel, promotion, settings, theme publish, role/permission changes, invites, disable, login success/failure/lockout, exports.\n- Secrets masked.",
            ac=["Each listed action type produces an entry with before/after (tests)", "No API can modify entries", "Secrets never stored"],
            deps=["C-01"]),
        sub("Audit log: activity log screen with filters and export", S4, [FEAT, AD, P0],
            summary="Admin UI route `Settings → Activity log` plus a History widget on product, order and inventory pages.",
            figma=["A17"], spec=[SPEC + " §5.2"],
            details="- Filters: user, role, action type (price, stock, refund, settings, role, login, export, break-glass), entity, date range; search by SKU/order no.\n- Row expands to a before/after diff (৳ formatted).\n- Export CSV of the filtered view (`audit.export`, Owner + Accounts).\n- Widgets show the last 20 entries for that entity.",
            ac=["Filters combine correctly (tests)", "CSV export matches the filtered view", "Support (read-only) and Sales / Showroom cannot open the log"],
            deps=["Audit module sub"]),
        sub("Access: matrix-driven tests for every default role", S4, [CHORE, BE, P0],
            summary="Automated tests generated from `matrix.ts` that prove each default role can do exactly what the matrix says, no more and no less.",
            spec=[SPEC + " §5.2", "docs/WORKFLOW.md §7"],
            details="- For each role × permission key: one representative API call expecting 2xx or 403.\n- Dedicated tests: cost price and margin absent for Sales / Showroom in product detail, list, CSV export and search; customer export 403.\n- Payload access tests per role.\n- Playwright smoke per role on the admin (login, sees allowed menu items).\n- Runs in CI on every PR touching rbac, middleware or routes.",
            ac=["Test suite covers 100% of matrix cells", "Fails if a route mapping or matrix entry changes unexpectedly", "Green in CI"],
            deps=["All previous subs"]),
    ])
