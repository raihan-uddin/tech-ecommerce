import { productNoindex } from "./products.ts";

// The photo grid on the sign-in pages' dark panel (owner request, 13 Dec 2026): real product
// photos from the shop, nothing invented. Only products the shop shows in search (published,
// indexable, with a photo), the home page's category strip first and one per category in turn,
// so the grid shows the range rather than eight cameras.

/** How many photos the panel shows (a 4 × 2 grid). */
export const PANEL_PHOTOS = 8;

export interface PanelProduct {
  handle: string;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
  categories?: { id: string }[] | null;
}

/**
 * Up to `max` photo URLs. `groups` are the preferred categories in order (each a top category's
 * id with its descendants, e.g. the home strip's tiles): one product from each group in turn,
 * then any other indexable product. Each product and each photo at most once; catalogue order
 * otherwise, so the grid does not change on every visit.
 */
export function pickPanelPhotos(
  products: readonly PanelProduct[],
  groups: readonly (readonly string[])[],
  max = PANEL_PHOTOS,
): string[] {
  const eligible = products.filter((p) => !productNoindex(p) && p.thumbnail);
  const picked: string[] = [];
  const used = new Set<string>();
  const take = (p: PanelProduct) => {
    if (picked.length >= max || used.has(p.handle) || picked.includes(p.thumbnail!)) return false;
    used.add(p.handle);
    picked.push(p.thumbnail!);
    return true;
  };
  const queues = groups.map((ids) => {
    const set = new Set(ids);
    return eligible.filter((p) => (p.categories ?? []).some((c) => set.has(c.id)));
  });
  // Round robin over the preferred categories until they run dry or the grid is full.
  for (let progress = true; progress && picked.length < max;) {
    progress = false;
    for (const queue of queues) {
      while (queue.length) {
        if (take(queue.shift()!)) {
          progress = true;
          break;
        }
      }
    }
  }
  for (const p of eligible) take(p);
  return picked;
}
