# CLAUDE.md

White-label e-commerce platform for Bangladeshi CCTV/tech shops. First client: TMEBD (The Mihan Engineer’s). Second: Arvex Technologies.

**Start every session by reading `docs/HANDOFF.md`.** It has the decisions, Figma map, data, code, gotchas and open items.

Key rules:
- Each client is independent: own installation, and no ERP sync (one-time import only).
- One template for all clients; differences come from theme and presets only.
- Use Homebrew Node (`export PATH=/opt/homebrew/bin:$PATH`); the nvm Node 14 binary is broken on this Mac.
- In Figma, move frames between pages with `appendChild`. Never clone across pages: it drops tint opacity and breaks links.
- Never bypass website bot protection. Never use TMEBD’s current (dummy) website as a data source.
- Commit only when the user asks.
