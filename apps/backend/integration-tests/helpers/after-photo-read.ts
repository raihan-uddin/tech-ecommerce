import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/** Time for a request to finish, or to come to a lock that it waits for. */
const A_MOMENT = 1000;

/**
 * Stops `first` right after it has read the photos of product `id`, runs `second` in the meantime,
 * as far as it gets, and lets `first` go on. So a read and a write that are not done as one always
 * have another write in between. Jobs that run after a product was made read it too, but not its
 * photos: they are not stopped.
 */
export async function afterPhotoRead<A, B>(
  container: MedusaContainer,
  id: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
): Promise<[A, B]> {
  const products = container.resolve(Modules.PRODUCT);
  const list = products.listProducts.bind(products);
  let hasRead!: () => void;
  let goOn!: () => void;
  const read = new Promise<void>((r) => (hasRead = r));
  const gate = new Promise<void>((r) => (goOn = r));
  let stopped = false;
  const spy = jest.spyOn(products, "listProducts").mockImplementation(async (...args) => {
    const found = await list(...args);
    const photos = args[1]?.relations?.includes("images") && found.some((p) => p.id === id);
    if (photos && !stopped) {
      stopped = true;
      hasRead();
      await gate;
    }
    return found;
  });
  try {
    const one = first();
    await Promise.race([read, one]);
    if (!stopped) throw new Error("`first` ended without reading the product's photos");
    const two = second();
    await Promise.race([two, new Promise((r) => setTimeout(r, A_MOMENT))]);
    goOn();
    return await Promise.all([one, two]);
  } finally {
    spy.mockRestore();
  }
}
