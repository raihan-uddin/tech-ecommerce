// A scheduled job that always fails, for event-retries.spec.ts. Never loaded by the app: jobs
// are read from src/jobs only.
export default async function alwaysFails() {
  throw new Error("fixture job failed");
}

// 1 January, once a year: the spec runs it by hand.
export const config = { name: "fixture-always-fails", schedule: "0 0 1 1 *" };
