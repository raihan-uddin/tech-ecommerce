import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { JobLoader } from "@medusajs/framework/jobs";
import { noSchedules } from "../../../integration-tests/helpers/no-schedules";

// The integration tests start the app without the scheduled jobs (issue 2084,
// integration-tests/helpers/no-schedules.ts). This proves that nothing else does: Medusa's loader,
// as the shop starts it, registers every file in src/jobs with its own schedule.

type Job = { path: string; config: { name: string; schedule: unknown } };
const jobs = path.resolve(__dirname, "..");
const fixtures = path.resolve(__dirname, "../../../integration-tests/fixtures/jobs");
const container = { resolve: () => ({ debug: () => {}, info: () => {}, error: () => {} }) };

/**
 * What reaches Medusa's own `register`, which gives a job its schedule. It needs the running
 * workflow engine, so here it is only noted.
 */
const reached: string[] = [];
const loader = JobLoader.prototype as unknown as { register(job: Job): void };
const medusas = loader.register;
beforeAll(() => {
  loader.register = (job) => void reached.push(path.basename(job.path));
});
afterAll(() => void (loader.register = medusas));

/** The jobs of a folder that Medusa's loader registers. */
async function registered(dir: string) {
  reached.length = 0;
  await new JobLoader(dir, container as never).load();
  return [...reached].sort();
}

/**
 * Why Medusa could not run a job on this line, or null. Parsed as the shop's workflow engine does
 * it (BullMQ's cron parser, found through Medusa's packages; it is no dependency of ours). That
 * parser fills in fields that are missing, so the number of fields is checked here.
 */
function cronFault(line: string): string | null {
  if (line.trim().split(/\s+/).length !== 5) return "not five fields";
  const engine = [
    "@medusajs/medusa/workflow-engine-redis",
    "@medusajs/workflow-engine-redis",
    "bullmq",
  ].reduce((from, name) => createRequire(from.resolve(name)), require);
  const { CronExpressionParser } = engine("cron-parser") as {
    CronExpressionParser: { parse(line: string): unknown };
  };
  try {
    CronExpressionParser.parse(line);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

describe("scheduled jobs", () => {
  const files = readdirSync(jobs)
    .filter((f) => f.endsWith(".ts"))
    .sort();

  it("the shop registers every job in src/jobs, each with a name and a schedule", async () => {
    expect(files.length).toBeGreaterThan(10);
    expect(await registered(jobs)).toEqual(files);
    const names = files.map((f) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- every job file by name
      const { config } = require(path.join(jobs, f)) as Job;
      expect([f, typeof config.schedule]).toEqual([f, "string"]);
      return config.name;
    });
    expect(new Set(names).size).toBe(files.length);
  });

  it("every job's schedule is a cron line the server can run", () => {
    const faults = files.flatMap((f) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- every job file by name
      const { config } = require(path.join(jobs, f)) as Job;
      const fault = cronFault(String(config.schedule));
      return fault ? [`${f}: "${config.schedule}" ${fault}`] : [];
    });
    expect(faults).toEqual([]);
    // The check itself: too few fields, and values out of range.
    for (const wrong of ["* * * *", "61 * * * *", "0 25 * * *", "0 0 * * 9"]) {
      expect([wrong, cronFault(wrong)]).toEqual([wrong, expect.any(String)]);
    }
  });

  it("only the test switch leaves them out, and a spec's own job folder still loads", async () => {
    const undo = noSchedules();
    try {
      expect(await registered(jobs)).toEqual([]);
      expect(await registered(fixtures)).toEqual(["always-fails.ts"]);
    } finally {
      undo();
    }
    expect(await registered(jobs)).toEqual(files);
  });

  it("the switch is called from the integration test setup only", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- text search over the sources
    const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
    const root = path.resolve(__dirname, "../../..");
    const found = execFileSync(
      "grep",
      ["-rl", "noSchedules", "src", "integration-tests", "medusa-config.ts"],
      { cwd: root, encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .sort();
    expect(found).toEqual([
      "integration-tests/helpers/no-schedules.ts",
      "integration-tests/setup.js",
      "src/jobs/__tests__/job-schedules.unit.spec.ts",
    ]);
  });
});
