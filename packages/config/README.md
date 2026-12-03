# @technova/config

Shared tooling config for every workspace.

| Export                                | Use                                                                  |
| ------------------------------------- | -------------------------------------------------------------------- |
| `@technova/config/tsconfig/base.json` | `"extends"` in each `tsconfig.json` (strict, NodeNext, no emit)      |
| `@technova/config/eslint`             | ESLint flat config: `export default [...base]` in `eslint.config.js` |
| `@technova/config/prettier`           | Prettier config (used by the root `package.json`)                    |

Apps with their own framework presets (Next.js, Medusa) extend these and add their own rules.
