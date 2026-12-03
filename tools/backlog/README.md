# Backlog tooling

How the GitHub backlog (620 issues: 93 epics + 527 sub-issues) was made on 3 Dec 2026. Use it to rebuild or extend the backlog; day-to-day work happens in the GitHub issues themselves.

| File | What |
|---|---|
| `BRIEF.md` | Brief given to the 4 drafting agents: areas, milestones, labels, issue template |
| `drafts/A.json` … `D.json` | Each area's draft (A foundation/data/ops, B storefront, C admin, D integrations/CMS/SEO/builder) |
| `drafts/generators/` | Scripts the agents used to generate their drafts |
| `merge.py` | Merges the drafts: maps cross-area placeholders, removes duplicates, adds the owner-decisions issue → `merged.json` |
| `merged.json` | **Source of all issue text** (milestones + epics + subs) |
| `create_issues.py` | Creates labels, milestones, issues and sub-issue links on GitHub (idempotent; `--only=`, `--state=`, `--dry-run`) |
| `state_all.json` | Map from draft id (`C-02`, `C-02/3`) to GitHub issue number and id |
| `frames.json` | Every Figma frame referenced by an issue (node id → name) |
| `finalize.py` | Turns epic ids into issue links. Run with `--no-images`: design images must not live in GitHub/git (the image mode needs a hosting location and is kept only for reference) |

Index of epics → issues: `docs/BACKLOG.md`.
