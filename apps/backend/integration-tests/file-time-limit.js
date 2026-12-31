const fs = require("node:fs");
const { createRequire } = require("node:module");
// Jest's own Node environment, which only Jest depends on.
const { TestEnvironment } = createRequire(require.resolve("jest"))("jest-environment-node");

const LIMIT_MS = Number(process.env.SPEC_FILE_LIMIT_MS ?? 8 * 60 * 1000);

/**
 * Jest has time limits for each test, but none for a file. A spec that hangs (also while it cleans
 * up) used to hold its CI job until the job's own limit, without its name in the log. In CI a file
 * now stops after eight minutes and is named; split one that takes more than five (see the
 * online-payments files). Not on a developer's machine, which can be much slower.
 */
module.exports = class FileTimeLimit extends TestEnvironment {
  constructor(config, context) {
    super(config, context);
    this.testPath = context.testPath;
  }

  async setup() {
    await super.setup();
    if (!process.env.CI) return;
    this.limit = setTimeout(() => {
      fs.writeSync(2, `\nSTOPPED: ${this.testPath} did not end within ${LIMIT_MS / 1000} s\n`);
      // Not process.exit: Jest would start the same file again, three more times.
      process.kill(process.pid, "SIGKILL");
    }, LIMIT_MS);
  }

  async teardown() {
    clearTimeout(this.limit);
    await super.teardown();
  }
};
