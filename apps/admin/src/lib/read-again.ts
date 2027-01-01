import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Read again after a save. A read that started before it is dropped, its first one too
 * (`refetch()` joins a first read still on its way): its answer is from before the save.
 */
export async function readAgain(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey });
}
