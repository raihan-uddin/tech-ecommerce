import type { MedusaContainer } from "@medusajs/framework/types";
import { withVariantPriceLock } from "../../src/lib/variant-price-lock";

/** Takes the price lock of a variant or price list, as another save would; `release` gives it back. */
export async function holdPriceLock(container: MedusaContainer, id: string) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let holding!: Promise<void>;
  await new Promise<void>((locked) => {
    holding = withVariantPriceLock(container, id, () => {
      locked();
      return released;
    });
  });
  return {
    release: async () => {
      release();
      await holding;
    },
  };
}
