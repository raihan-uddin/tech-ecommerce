import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const CONNECTOR_BUSY_MESSAGE =
  "Someone else is changing this integration right now. Nothing was saved. Try again in a moment.";

/** The lock could not be taken in time: nothing was written. Answered as 409 with its own text. */
export class ConnectorBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
  constructor() {
    super(CONNECTOR_BUSY_MESSAGE);
  }
}

/**
 * Runs `job` alone on one integration connector. A save reads the row and writes it back whole, so
 * two at the same moment would lose one. Every writer of the row runs its whole workflow in here,
 * so the undo is covered too. Throws ConnectorBusyError after waiting 10 s.
 */
export async function withConnectorLock<T>(
  container: MedusaContainer,
  slug: string,
  job: () => Promise<T>,
): Promise<T> {
  let started = false;
  const run = () => {
    started = true;
    return job();
  };
  try {
    return await container
      .resolve(Modules.LOCKING)
      .execute(`integration:${slug}`, run, { timeout: 10 });
  } catch (err) {
    throw started ? err : new ConnectorBusyError();
  }
}
