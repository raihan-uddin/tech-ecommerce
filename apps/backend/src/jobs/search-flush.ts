import type { MedusaContainer } from "@medusajs/framework/types";
import { flushSearch } from "../lib/search/gather";

/**
 * Every minute: writes the products still marked for the search index (issue 2105). Normally
 * there are none, because the gatherer starts right after an event; this run takes what a
 * failed write, a restart or a deploy left behind. After a failure the gatherer itself waits
 * (one minute, doubling up to an hour), so a server that is down is not asked every minute.
 */
export default async function searchFlushJob(container: MedusaContainer) {
  await flushSearch(container);
}

export const config = { name: "search-flush", schedule: "* * * * *" };
