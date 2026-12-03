---
name: run-local-demo
description: Run the full store locally (backend + Medusa admin + production storefront with the real catalogue) so the owner can browse it or a QA pass can test it. Use when asked to run, start, demo or screenshot the app.
---

# Run the local demo

Follow `tools/local-demo/README.md` exactly:

1. Work in a clean worktree of `origin/main` (`.claude/worktrees/demo`), never in a feature-branch checkout.
2. Find the newest `catalogue_merged.json` (git-ignored; `ls -t .claude/worktrees/*/data/<client>/.out/catalogue_merged.json`), or build it with `packages/catalogue-import`.
3. `CATALOGUE=<path> tools/local-demo/setup.sh` (once), then `tools/local-demo/start.sh`.
4. Check the smoke output (all 200), then give the user: storefront `http://localhost:3200` (Bangla `/bn`), admin `http://localhost:9200/app`, and the admin login from `.env`.
5. `tools/local-demo/stop.sh` when done.

Use Homebrew Node (`export PATH=/opt/homebrew/bin:$PATH`). Ports 3000 and 9000 are taken on this Mac. No product photos locally (R2), and no emails unless the email connector is set in admin.
