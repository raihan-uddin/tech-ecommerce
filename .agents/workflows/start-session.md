---
description: Start a session on this repo: load context and check project status
---

1. Read `docs/HANDOFF.md` (the newest `## 0-…` sections at the top first), then `docs/WORKFLOW.md`.
2. Run `export PATH=/opt/homebrew/bin:$PATH && python3 tools/status/status.py` and read the output: milestones, open PRs, blocked and in-progress issues.
3. Run `git status` and `git worktree list`. Confirm you are in your own worktree on a feature branch, not on `main` or another agent's branch.
4. Report back in a few lines: what the project is doing now, and which issue you were asked to work on (if none, ask; don't pick one yourself).
