import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { reportError } from "../lib/error-tracking";

/**
 * `pnpm --filter @technova/backend error-tracking:test` (issue 30): sends one test event to the
 * service behind SENTRY_DSN and says whether it was accepted. Run it after setting the DSN.
 */
export default async function errorTrackingTest({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (!process.env.SENTRY_DSN) {
    logger.warn("Error tracking: SENTRY_DSN is not set, nothing was sent");
    return;
  }
  const accepted = await reportError(new Error("Error tracking test event"), {
    app: "backend",
    mode: "test",
  });
  if (accepted) logger.info("Error tracking: test event accepted, look for it in the dashboard");
  else throw new Error("Error tracking: the test event was not accepted (check SENTRY_DSN)");
}
