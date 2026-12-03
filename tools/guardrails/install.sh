#!/usr/bin/env bash
# One-time per clone: use the repo's git hooks (applies to all worktrees, so agents get them too).
cd "$(git rev-parse --show-toplevel)" && git config core.hooksPath .githooks && chmod +x .githooks/* tools/guardrails/*.sh && echo "✔ guardrail hooks active"
