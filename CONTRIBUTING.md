# Contributing

Read `docs/HANDOFF.md` (decisions) and `docs/WORKFLOW.md` (how we work) first. This page is the short version.

## Setup

- Homebrew Node 26: `export PATH=/opt/homebrew/bin:$PATH` (the nvm Node 14 on the dev Mac is broken).
- Once per clone: `bash tools/guardrails/install.sh` (git hooks). Then follow the README "First run".

## Work

- Work comes from GitHub issues. Set `status:in-progress` when you start, `status:blocked` when stuck, `status:in-review` when the PR is open.
- Branch: `feat|fix|chore|docs|test|refactor|perf|ci/<issue#>-<slug>`, from `main`.
- Commits: Conventional Commits with the issue, e.g. `feat(store): category filters (#42)`. Small commits; push after each deliverable.
- PR to `main` with the template filled and `Closes #n`. **Never commit to or merge into `main` yourself; the lead merges after guardrails, CI and review pass.**
- Simplest code that meets the issue; no unrequested scope (WORKFLOW §9).

## Code rules

- One template for every client: no client names or client-specific branches in code. Per-client values live in `clients/<id>/`; a unit test fails otherwise.
- Styles only from `packages/tokens`: no copied hex or px values.
- Business details (phone, address, email) come from admin settings, not code.
- Every change builds for **both** clients: `CLIENT=tmebd pnpm build` and `CLIENT=arvex pnpm build`.

## Never commit

- Secrets or env files (only `.env.example`, with dummy values). Integration keys go in admin settings; server secrets in the server env file (owner keeps an encrypted offline copy).
- Design exports (`.fig`, PDFs, image exports, zips): they go on GitHub Releases (WORKFLOW §8).
- Files over 5 MB.

The git hooks and the `guardrails` CI check enforce these; `main` only accepts PRs with a green `guardrails` check.
