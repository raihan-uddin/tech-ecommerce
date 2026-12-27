import path from "node:path";
import { JobLoader } from "@medusajs/framework/jobs";

type Job = { path: string; config: { name: string; schedule: unknown } };
type Loader = { register(this: object, job: Job): void };

/**
 * Tests only (issue 2084). The test app runs the shop's scheduled jobs too, on the real clock: a
 * spec that was running on a quarter of an hour got the courier status job in the middle of it,
 * and a test that counted the calls to the courier failed by chance. Here the jobs of the app
 * (`src/jobs` and Medusa's own) get no schedule; specs call the job functions themselves. A job
 * a spec loads from the test folders (event-retries.spec.ts) is registered as always.
 *
 * The shop is not affected: only integration-tests/setup.js calls this.
 */
export function noSchedules() {
  const loader = JobLoader.prototype as unknown as Loader;
  const { register } = loader;
  const tests = path.resolve(__dirname, "..") + path.sep;
  loader.register = function (job) {
    if (path.resolve(job.path).startsWith(tests)) register.call(this, job);
  };
  return () => void (loader.register = register);
}
