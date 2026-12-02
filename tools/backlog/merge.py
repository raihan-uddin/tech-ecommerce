import json, re
D = {a: json.load(open(f"{a}.json")) for a in "ABCD"}
FIG = "https://www.figma.com/design/XlHxTqtXj2tf95Hhx6WPWV/?node-id="
PH = {"A:erp-import":"A-09","A:i18n-framework":"A-08","A:medusa-backend":"A-01","A:medusa-region-bdt":"C-01",
      "A:meilisearch-service":"A-01","A:monorepo-and-storefront-app":"A-01","A:tokens-and-ui-base":"A-07",
      "C:categories-and-attributes":"C-04","C:demand-admin":"C-06","C:filter-attributes-whitelist":"C-04",
      "C:home-hero-admin":"C-08","C:promotions-medusa":"C-13","D:bn-routing":"D-14","D:courier-tracking-feed":"D-04",
      "D:couriers":"D-04","D:payload-cms":"D-12","D:payment-gateways":"D-02"}
def fix(t):
    return re.sub(r"\b[ABCD]:[a-z0-9-]+\b", lambda m: PH.get(m.group(0), m.group(0)), t)

epics = []
for a in "ABCD":
    for e in D[a]["epics"]:
        e["body"] = fix(e["body"]); e["depends_on"] = [PH.get(x, x) for x in e.get("depends_on", [])]
        for s in e["subs"]: s["body"] = fix(s["body"])
        epics.append(e)
E = {e["id"]: e for e in epics}

# Dedupe
E["D-14"]["subs"] = [s for s in E["D-14"]["subs"] if s["title"] != "Bangla: /bn route segment and locale resolution"]
E["D-14"]["body"] += "\n\n> Merge note: `/bn` locale routing itself is in A-08 (i18n framework)."
E["B-21"]["subs"] = [s for s in E["B-21"]["subs"] if not s["title"].startswith("SEO: robots.txt")]
E["B-21"]["body"] += "\n\n> Merge note: robots.txt generation and AI-bot switches are in D-08 (SEO Center)."

NOTE = "\n\n> Merge note: C-06 owns the demand data module (notify-me, product requests) and the back-in-stock sending workflow; C-05 owns Expected restock dates. This epic is the storefront UI and calls those APIs. Do not build a second store or sender."
E["B-08"]["body"] += NOTE
for s in E["B-08"]["subs"]:
    if s["title"].startswith(("Stock: stock state service", "Stock: notify me", "Stock: request this product")): s["body"] += NOTE
# Access additions (owner request, 3 Dec 2026)
L = ["type:feature", "area:admin", "area:backend", "priority:p0"]
A17 = f"- [A17 · Staff & Roles]({FIG}146-1126) (146:1126)"
def sub(title, summary, details, ac, ms="S1 · Catalogue import & Home"):
    return {"title": title, "milestone": ms, "labels": L,
            "body": f"## Summary\n{summary}\n## Figma\n{A17}\n## Spec\n- docs/admin-panel-spec.md §1 Settings, §5.2\n- docs/WORKFLOW.md §2\n## Details\n{details}\n## Acceptance criteria\n" + "\n".join(f"- [ ] {x}" for x in ac) + "\n## Dependencies\n- C-02 RBAC module\n## Out of scope\n- B · Modern versions of these screens (P4, C-36)"}
MATRIX = """Default roles seeded on every install. ✅ full, 👁 view only, — none. Plain-language description shown next to each role.

| Permission | Owner | Manager | Order manager | Showroom / Sales | Warehouse / Stock | Accounts | Content & SEO | Writer | Support (read-only) | Developer / our support |
|---|---|---|---|---|---|---|---|---|---|---|
| Catalogue (products, specs, media) | ✅ | ✅ | 👁 | 👁 | 👁 | 👁 | ✅ | ✅ products only | 👁 | 👁 |
| Selling prices | ✅ | ✅ | — | 👁 | — | 👁 | — | — | 👁 | — |
| **Cost price / margin** | ✅ | ✅ | — | — | — | ✅ | — | — | — | — |
| Stock | ✅ | ✅ | 👁 | ✅ own showroom | ✅ | 👁 | — | — | 👁 | 👁 |
| Orders | ✅ | ✅ | ✅ | ✅ create/edit own | 👁 | 👁 | — | — | 👁 | 👁 |
| Refunds | ✅ | ✅ | — | — | — | ✅ | — | — | — | — |
| Customers | ✅ | ✅ | ✅ | ✅ | — | 👁 | — | — | 👁 | 👁 |
| **Export customers** | ✅ | ✅ | — | — | — | — | — | — | — | — |
| Promotions / coupons | ✅ | ✅ | — | — | — | — | ✅ | — | 👁 | — |
| Theme & Layout | ✅ | ✅ | — | — | — | — | ✅ | — | — | ✅ |
| Content (Payload) | ✅ | ✅ | — | — | — | — | ✅ | ✅ | 👁 | — |
| Settings (store, legal, templates) | ✅ | ✅ | — | — | — | — | — | — | 👁 | ✅ |
| Payment / courier keys | ✅ | — | — | — | — | — | — | — | — | ✅ with consent |
| Staff & roles | ✅ | ✅ (not Owner) | — | — | — | — | — | — | — | — |
| Audit log | ✅ | ✅ | — | — | — | 👁 | — | — | — | 👁 |

The first account created on install is **Owner**. Roles from Figma A17 (Owner, Content & SEO, Order manager, Showroom staff, Writer) are included."""
if False: E["C-02"]["subs"] += [
 sub("Access: default role presets seeded on install",
     "The shop works out of the box with ready-made roles, so the client never builds permissions from scratch.",
     MATRIX + "\n\nSeeded by the install/seed script from a versioned preset file; idempotent on re-run.",
     ["Fresh install has exactly the roles in the matrix with these permissions", "First account is Owner", "Each role shows a one-line plain-language description", "Re-running the seed does not duplicate or overwrite customised roles"], "S0 · Foundation"),
 sub("Access: invite staff and pick a role, with permission preview",
     "Owner/Manager invites a person by phone or email and chooses a role from a list; no permission ticking.",
     "- Invite link expires in 72 h, single use\n- Role dropdown shows the description\n- Preview: \"This person can… / can't…\" generated from the permissions\n- Manager cannot invite or create an Owner\n- Showroom staff are tied to one location",
     ["Invite → accept → login works by phone or email", "Preview text matches the role's real permissions", "Expired/used links are rejected", "Manager cannot grant Owner"]),
 sub("Access: custom roles, protected defaults and last-Owner rule",
     "Clients can make their own role by duplicating a default one; defaults can't be broken.",
     "- Duplicate a default role → edit permissions → save as custom\n- Default roles cannot be deleted; 'Reset to default' restores their permissions\n- At least one active Owner must always exist (cannot demote/disable the last one)\n- Changing a role updates every user with it immediately (sessions re-checked)",
     ["Duplicate + edit works", "Delete is blocked on defaults", "Reset restores seed permissions", "Last Owner cannot be removed, demoted or disabled"]),
 sub("Access: per-client role presets in clients/<id>",
     "Each client folder can add or adjust preset roles, applied by the seed script.",
     "- `clients/<id>/roles.json` extends the base presets (e.g. Arvex 'Dealer sales' when dealer mode turns on)\n- Validation: unknown permission keys fail CI",
     ["Client preset roles appear after seeding for that client only", "Invalid preset fails CI"]),
 sub("Access: staff login security, sessions and offboarding",
     "Safe defaults for staff accounts and a clean way to remove someone.",
     "- Password policy (min length, breached-password check)\n- Lockout after repeated failed logins, with Owner unlock\n- Idle session timeout; 'sign out everywhere'\n- Disable user → all sessions and API tokens revoked at once; history kept in the audit log\n- Works with the 2FA sub in this epic",
     ["Lockout triggers and can be cleared by Owner", "Idle sessions expire", "Disabling a user ends active sessions within a minute", "All actions are in the audit log"]),
 sub("Access: break-glass support access with client consent",
     "Our team can help a client only with their consent, and everything is logged.",
     "- 'Developer / our support' role disabled by default\n- Owner grants time-boxed access (e.g. 24 h) from the admin; auto-expires\n- Banner in admin while support access is active; every action audit-logged and tagged\n- Owner can revoke at once",
     ["Access is off until Owner grants it", "Access expires automatically", "All support actions are tagged in the audit log", "Revoke works immediately"]),
 sub("Access: permission tests against the role matrix",
     "Automated tests prove each default role can do exactly what the matrix says.",
     "- Table-driven API tests: every role × every permission (allowed → 2xx, denied → 403)\n- Field tests: cost price/margin absent from API responses for roles without it\n- Export endpoint denied to everyone but Owner/Manager\n- Runs in CI for both clients",
     ["Every matrix cell has a test", "Cost price never appears in Showroom/Sales responses", "CI fails on any permission regression"]),
]
if False: E["C-36"]["subs"].append({"title": "B · Modern settings: staff, roles, invites and access screens", "milestone": "P4 · Admin growth",
  "labels": ["type:feature", "area:admin", "priority:p2", "phase:post-launch"],
  "body": f"## Summary\nB · Modern versions of staff list, invite, role editor (with matrix view), support-access grant and audit log.\n## Figma\n{A17}\n## Spec\n- docs/admin-panel-spec.md §1 Settings (A16–A18 reference)\n## Details\nReuses the RBAC module and APIs from C-02; no backend changes expected.\n## Acceptance criteria\n- [ ] Feature parity with the launch screens in C-02\n- [ ] Matrix view of role × permission\n## Dependencies\n- C-02, C-20\n## Out of scope\n- New permissions"})

# Owner decisions issue
qs = []
for a in "ABCD":
    for q in D[a].get("open_questions", []): qs.append(f"- [ ] **{a}:** {fix(q)}")
qs += ["- [ ] **Merge:** Schedule of record: the slice milestones (S0–S8) here, or the Build Plan's 8 sprints? (Build Plan still lists the B · Modern shell and old repo folders in Sprint 0.)",
       "- [ ] **Merge:** Most mobile frames (M13–M44) exist only on the generic page 47:19611, not on TMEBD mobile 283:1160. Design TMEBD mobile versions, or build from the generic ones?"]
decisions = {"id": "Z-01", "title": "Owner decisions needed (from backlog drafting)", "milestone": "S0 · Foundation",
  "labels": ["type:research", "priority:p0"], "depends_on": [], "subs": [],
  "body": "## Summary\nQuestions raised while drafting the backlog. Tick each one when decided and record the answer in docs/HANDOFF.md.\n\n## Questions\n" + "\n".join(qs)}

MS = [("S0 · Foundation","2026-12-27"),("S1 · Catalogue import & Home","2027-01-10"),("S2 · Category, filters & search","2027-01-24"),
      ("S3 · Product page & stock states","2027-02-07"),("S4 · Cart, checkout & accounts","2027-02-21"),("S5 · Payments, couriers & orders","2027-03-07"),
      ("S6 · Theme & Layout","2027-03-28"),("S7 · CMS, content & Bangla","2027-04-11"),("S8 · Hardening & launch","2027-05-02"),
      ("P2 · CCTV Package Builder","2027-08-01"),("P3 · Security, Network & PC builders","2027-09-26"),("P4 · Admin growth",None),("Arvex rollout","2027-07-18")]
out = {"milestones": [{"title": t, "due": d, "description": "Soft launch 3 May 2027, public launch 25 May 2027." if t.startswith("S8") else ""} for t, d in MS],
       "epics": [decisions] + epics}
# Validate
names = {m["title"] for m in out["milestones"]}
bad = [(e["id"], s["title"]) for e in out["epics"] for s in [e] + e["subs"] if s["milestone"] not in names]
assert not bad, bad
left = sorted({m for e in out["epics"] for s in [e]+e["subs"] for m in re.findall(r"\b[ABCD]:[a-z0-9-]+\b", s["body"])})
ids = {e["id"] for e in out["epics"]}
dangling = sorted({m for e in out["epics"] for s in [e]+e["subs"] for m in re.findall(r"\b([A-D]-\d{2})\b", s["body"]) if m not in ids})
json.dump(out, open("merged.json", "w"), ensure_ascii=False, indent=1)
n = sum(1 + len(e["subs"]) for e in out["epics"])
print("epics", len(out["epics"]), "issues", n, "unmapped placeholders", left, "dangling ids", dangling, "questions", len(qs))
