// Jest for Medusa (@medusajs/test-utils). Integration tests create and drop their own
// throwaway database (name prefixed "medusa-integration-"), never the dev DB.
const path = require("node:path");
const { loadEnv } = require("@medusajs/framework/utils");

loadEnv("development", path.resolve(__dirname, "../.."));

module.exports = {
  transform: {
    "^.+\\.[jt]sx?$": [
      "@swc/jest",
      { jsc: { parser: { syntax: "typescript", decorators: true } } },
    ],
  },
  // Jest's Node environment; for integration specs with a time limit per file in CI.
  testEnvironment:
    process.env.TEST_TYPE === "integration" ? "./integration-tests/file-time-limit.js" : "node",
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["dist/", "<rootDir>/.medusa/"],
  setupFiles: ["./integration-tests/setup.js"],
  setupFilesAfterEnv: ["./integration-tests/setup-after-env.js"],
  // Which spec runs in which CI job (--shard): by measured time.
  ...(process.env.TEST_TYPE === "integration" && {
    testSequencer: "./integration-tests/shard-by-time.js",
  }),
  testMatch:
    process.env.TEST_TYPE === "integration"
      ? ["**/integration-tests/**/*.spec.[jt]s", "**/src/**/__tests__/**/*.spec.[jt]s"]
      : ["**/src/**/__tests__/**/*.unit.spec.[jt]s"],
  testPathIgnorePatterns:
    process.env.TEST_TYPE === "integration"
      ? ["\\.unit\\.spec\\.[jt]s$", "/node_modules/"]
      : ["/node_modules/"],
};
