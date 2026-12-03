## Summary

<!-- What changed and why, in 2–4 lines. -->

Closes #

## Figma

<!-- Frame links (283:1159 desktop, 283:1160 / 47:19611 mobile). Screenshots: desktop + mobile next to the Figma frame. "none" for non-UI work. -->

## Assumptions and choices

<!-- WORKFLOW §9: anything the issue allowed two readings of, and which one you picked. -->

## Tests run

<!-- Commands and results. -->

- [ ] `pnpm lint` · `pnpm typecheck` · `pnpm test`
- [ ] `CLIENT=tmebd pnpm build` and `CLIENT=arvex pnpm build`
- [ ] End-to-end / integration tests (if touched)

## Definition of done (WORKFLOW §7)

- [ ] Acceptance criteria met on desktop + mobile, EN and বাংলা where in scope
- [ ] Works for both clients with no client-specific code (values in `clients/<id>/`)
- [ ] Styles from `packages/tokens` only (no copied hex/px); business details from admin settings
- [ ] Keyboard and contrast checked for new components
- [ ] No secrets or design exports committed
- [ ] `docs/HANDOFF.md` updated if the next session needs to know

## Left open

<!-- Follow-ups, known gaps, owner questions. -->
