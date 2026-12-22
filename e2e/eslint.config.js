import base from "@technova/config/eslint";

export default [
  ...base,
  { ignores: ["playwright-report/**", "test-results/**", "admin/.auth/**"] },
];
