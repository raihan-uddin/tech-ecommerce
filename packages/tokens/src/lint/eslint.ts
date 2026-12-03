// ESLint flat-config plugin wrapping the same check (no eslint dependency).
//   import tokens from '@technova/tokens/eslint';
//   export default [...base, tokens.configs.recommended];
import { findHardcoded } from "./check.ts";

interface RuleContext {
  sourceCode?: { getText(): string };
  getSourceCode?: () => { getText(): string };
  report(d: { loc: { line: number; column: number }; message: string }): void;
}

export const noHardcodedValues = {
  meta: {
    type: "problem" as const,
    docs: {
      description:
        "Disallow hard-coded colours and arbitrary Tailwind values; use @technova/tokens.",
    },
    schema: [],
  },
  create(context: RuleContext) {
    return {
      "Program:exit"() {
        const code = context.sourceCode ?? context.getSourceCode?.();
        if (!code) return;
        for (const f of findHardcoded(code.getText())) {
          context.report({ loc: { line: f.line, column: f.column - 1 }, message: f.message });
        }
      },
    };
  },
};

const plugin = {
  meta: { name: "@technova/tokens" },
  rules: { "no-hardcoded-values": noHardcodedValues },
  configs: {} as Record<string, unknown>,
};
plugin.configs.recommended = {
  plugins: { tokens: plugin },
  rules: { "tokens/no-hardcoded-values": "error" },
};

export default plugin;
