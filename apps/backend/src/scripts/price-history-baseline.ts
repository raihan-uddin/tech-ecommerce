import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { recordPricePoints } from "../lib/price-history";

const BATCH = 200;

/**
 * `pnpm --filter @technova/backend price-history:baseline` (issue 905): records today's price of
 * every variant that has no point yet, or whose price is not its last point's. Run once after
 * the first deploy and after a catalogue import, so a later price change has a starting point.
 * Idempotent: a second run writes nothing.
 */
export default async function priceHistoryBaseline({ container }: ExecArgs) {
  const products = container.resolve(Modules.PRODUCT);
  let written = 0;
  for (let skip = 0; ; skip += BATCH) {
    const page = await products.listProducts({}, { select: ["id"], skip, take: BATCH });
    written += await recordPricePoints(
      container,
      page.map((p) => p.id),
    );
    if (page.length < BATCH) break;
  }
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(`Price history: ${written} price points written`);
}
