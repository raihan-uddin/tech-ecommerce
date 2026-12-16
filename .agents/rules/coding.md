---
trigger: always_on
---

# How we write code (WORKFLOW §9)

1. **Think before coding.** State your assumptions. If the issue can be read two ways, say so in the PR or ask; don't pick one silently.
2. **Simplicity first.** Write the minimum code the issue needs: no speculative features, abstractions or config nobody asked for.
3. **Surgical changes.** Every changed line traces to the issue. Don't reformat or "improve" neighbouring code; mention unrelated problems instead of fixing them.
4. **Goal-driven.** Turn the acceptance criteria into tests first, then make them pass.

Reviewers reject unrequested scope, speculative abstractions and unrelated changes.

## Code rules
- Styles come from `packages/tokens` and `packages/ui` only: no copied hex or px values.
- Never hard-code contact details. Business details come from admin settings (#367).
- Every user-facing string goes in English and বাংলা (`apps/storefront/messages/en.json` and `bn.json`). Bangla text and the ৳ sign use Hind Siliguri.
- Permissions are enforced on the server, and sensitive changes write to the audit log. Cost price is never exposed.
- Server-render by default; use client components only where interaction needs them.
- Accessibility: keyboard navigation, focus states, labels and contrast for new components.
- No test-only `E2E_*` switches in production code or build config. E2E data stays in `e2e/`.
