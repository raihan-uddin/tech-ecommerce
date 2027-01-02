import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/**
 * Runs `change` and, right before Medusa writes the product's photos for it, `read`. So `read` sees
 * the product after everything that `change` does ahead of the photos.
 */
export async function beforePhotoWrite<A, B>(
  container: MedusaContainer,
  change: () => Promise<A>,
  read: () => Promise<B>,
): Promise<[A, B]> {
  const products = container.resolve(Modules.PRODUCT);
  let found: B | undefined;
  // One save and the library add write with the first, a batch with the second.
  const spies = (["updateProducts", "upsertProducts"] as const).map((name) => {
    const write = products[name].bind(products) as (...args: unknown[]) => Promise<never>;
    return jest.spyOn(products, name).mockImplementationOnce(async (...args: unknown[]) => {
      found = await read();
      return write(...args);
    });
  });
  try {
    const done = await change();
    if (found === undefined)
      throw new Error(
        `The change wrote no product: ${JSON.stringify((done as { data?: unknown }).data)}`,
      );
    return [done, found];
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}
