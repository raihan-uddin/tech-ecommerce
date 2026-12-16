---
description: Work one GitHub issue end to end (the slice loop) and open a PR
---

Input: an issue number. Follow `docs/WORKFLOW.md` §4.

1. `gh issue view <n> --comments`. Check that it has no `status:in-progress` label and no open PR (`gh pr list --search "<n>"`). If it does, stop and report.
2. Read the acceptance criteria and any linked spec in `docs/`. If the scope is unclear or conflicts with `docs/HANDOFF.md`, stop and report; don't guess.
3. Create a worktree and branch from fresh `main`: `git fetch origin && git worktree add ../tech-ecommerce-<n> -b feat/<n>-<slug> origin/main` (use `fix/` or `chore/` as fits). Run `pnpm install` there.
4. `gh issue edit <n> --add-label status:in-progress`.
5. Write a short plan: each acceptance criterion and the test that proves it.
6. Backend first (model, API, tests), then the frontend. Build UI from the Figma frames named in the issue, desktop and mobile, using `packages/ui` and tokens.
7. Check, and paste the results into your report:
   - `pnpm typecheck && pnpm lint && pnpm test`
   - the relevant `e2e/` Playwright specs (`pnpm test:e2e`)
   - builds for both clients: `CLIENT=tmebd pnpm build` and `CLIENT=arvex pnpm build`
8. Commit in small Conventional Commits referencing `#<n>`. Push after each step.
9. Open the PR with the template, `Closes #<n>`, and each acceptance checkbox marked with its evidence. Add `status:in-review` to the issue.
10. **Do not merge.** Finish with a short report: what changed, tests and results, anything left open.
