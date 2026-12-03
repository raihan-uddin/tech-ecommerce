import base from "@technova/config/eslint";
import globals from "globals";

export default [
  ...base,
  // Medusa's jest config and setup are CommonJS.
  {
    files: ["**/*.js"],
    languageOptions: { sourceType: "commonjs", globals: { ...globals.node } },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  { languageOptions: { globals: { ...globals.jest } } },
];
