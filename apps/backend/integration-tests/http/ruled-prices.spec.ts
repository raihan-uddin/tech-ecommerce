import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";

jest.setTimeout(180 * 1000);

/** `medusa exec` of helpers/save-ruled-prices.ts on the test database, with a time limit. */
function savedRows(databaseUrl: string) {
  return new Promise<{ rows: Record<string, string[]>; end: unknown; output: string }>((done) => {
    const cwd = resolve(__dirname, "../..");
    const child = spawn(
      process.execPath,
      [
        "--max-old-space-size=512",
        resolve(cwd, "node_modules/@medusajs/cli/cli.js"),
        "exec",
        "./integration-tests/helpers/save-ruled-prices.ts",
      ],
      {
        cwd,
        env: { ...process.env, DATABASE_URL: databaseUrl, MEDUSA_WORKER_MODE: "server" },
        timeout: 120_000,
        killSignal: "SIGKILL",
      },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code, signal) =>
      done({
        rows: Object.fromEntries(
          [...output.matchAll(/^ROWS (.*)$/gm)].map((m) => JSON.parse(m[1]!)),
        ),
        end: signal ?? code,
        output,
      }),
    );
  });
}

// patches/@medusajs__pricing: Medusa's own pricing module, in a process of its own.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ dbConfig }) => {
    it("a price for one group or region keeps its row and its rule when it is saved again", async () => {
      const { rows, end, output } = await savedRows(dbConfig.clientUrl);
      const list = (everyone: number, group: number, region: number) =>
        [
          `${everyone} 0`,
          `${group} 1 customer.groups.id eq cusgroup_1`,
          `${region} 1 region_id eq reg_1`,
        ].sort();
      expect(rows).toEqual({
        "two at the same quantities, without their rules": list(2700, 1200, 700),
        "one with its rule": list(2700, 1200, 750),
        "added again": list(2700, 1300, 750),
        "its own price added again": ["3100 1 region_id eq reg_1"],
      });
      expect([end, end === 0 ? "" : output.slice(-2000)]).toEqual([0, ""]);
    });
  },
});
