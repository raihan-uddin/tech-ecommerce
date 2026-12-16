---
description: Review a PR against its issue and the project rules (read-only)
---

Input: a PR number. Don't edit code; report only.

1. `gh pr view <n>` and `gh pr diff <n>`. Open the linked issue (`Closes #…`).
2. Check, in order:
   1. Each acceptance criterion is met, with evidence (test, screenshot or code).
   2. Correctness: bugs, edge cases, error handling, races, migrations.
   3. Security: permissions on the server, input validation, no secrets, webhook signatures, cost price never exposed.
   4. Project rules (`.agents/rules/`): works for tmebd and arvex with no client code; tokens only; contact details from settings; EN + বাংলা; audit log; no design exports or large binaries.
   5. Tests cover the behaviour and CI is green (`gh pr checks <n>`).
   6. No unrequested scope, speculative abstractions or unrelated changes.
3. Output a verdict (approve / changes needed), then findings ranked by severity with `file:line` and a concrete fix. No style nitpicks unless they break a rule.
