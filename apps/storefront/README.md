# apps/storefront

Next.js (App Router) + Tailwind + Payload CMS. Built from Figma 283:1159 (desktop) and 283:1160 / 47:19611 (mobile).

**Placeholder.** The storefront engineer scaffolds the app here. To plug into the monorepo:

- package name `@technova/storefront`, `"type": "module"`
- scripts `dev`, `build`, `lint`, `typecheck` (`tsc --noEmit`), `test` (Vitest) so Turborepo picks them up
- extend `@technova/config` (tsconfig, ESLint) and use `@technova/clients` / `@technova/ui` / `@technova/tokens` as `workspace:*` deps
- read the client with `loadClient()` from `@technova/clients` (`CLIENT=tmebd|arvex`)
