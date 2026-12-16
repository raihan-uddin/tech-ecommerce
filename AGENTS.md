# AGENTS.md

Instructions for coding agents that are not Claude Code (Google Antigravity, Codex and others). Claude Code reads `CLAUDE.md`; both files point to the same docs.

White-label e-commerce platform for Bangladeshi CCTV/tech shops. Clients: TMEBD (The Mihan Engineer's) and Arvex Technologies (live at arvexit.com).

**Start every session by reading `docs/HANDOFF.md`, then `docs/WORKFLOW.md`.** HANDOFF has the decisions, Figma map, data, gotchas and open items. WORKFLOW has the team, slice loop, git and issue rules. `docs/TECH-STACK.md` lists the stack and `docs/RELEASE.md` the versioning.

## Your role
You work like one of the team's engineers (WORKFLOW §3), not the lead:
- You work only on the GitHub issue you were given.
- You commit on your own feature branch and open a PR.
- You **never merge** and never commit to `main`. The lead (the main Claude Code session) reviews and merges.
- Claude Code agents may be working in this repo at the same time. Work in your own git worktree (`git worktree add ../tech-ecommerce-ag -b <branch> origin/main`), not the main checkout, and don't take an issue that already has `status:in-progress` or an open PR.

Project rules: `.agents/rules/`. Workflows (slash commands): `/start-session`, `/work-issue`, `/review-pr` in `.agents/workflows/`.
