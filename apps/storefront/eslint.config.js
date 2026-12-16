import base from "@technova/config/eslint";
import tokens from "@technova/tokens/eslint";

// tokens.configs.recommended blocks hard-coded colours and arbitrary Tailwind values (#42).
// Payload writes the import map, the types and the migrations (issue 1303).
export default [
  ...base,
  tokens.configs.recommended,
  {
    ignores: [
      "next-env.d.ts",
      "src/payload-types.ts",
      "src/payload/migrations/**",
      "src/app/(payload)/cms/importMap.ts",
    ],
  },
];
