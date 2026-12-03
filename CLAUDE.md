# CLAUDE.md

White-label e-commerce platform for Bangladeshi CCTV/tech shops. First client: TMEBD (The Mihan Engineer’s). Second: Arvex Technologies.

**Start every session by reading `docs/HANDOFF.md`, then `docs/WORKFLOW.md`.** HANDOFF has the decisions, Figma map, data, gotchas and open items; WORKFLOW has the team (agents in `.claude/agents/`), slice loop, git and issue rules; `docs/TECH-STACK.md` lists the stack.

Key rules:
- Each client is independent: own installation, and no ERP sync (one-time import only).
- One template for all clients; differences come from theme and presets only.
- Use Homebrew Node (`export PATH=/opt/homebrew/bin:$PATH`); the nvm Node 14 binary is broken on this Mac.
- In Figma, move frames between pages with `appendChild`. Never clone across pages: it drops tint opacity and breaks links.
- Never bypass website bot protection. Never use TMEBD’s current (dummy) website as a data source.
- Master design: Figma 283:1159. Admin at launch: Medusa admin + extensions; custom B · Modern admin (142:2) after launch.
- Agents may commit and open PRs on feature branches; never commit to `main`; only the user merges.
- Work comes from GitHub issues (epics → sub-issues). Don't start build work until the user says so.
