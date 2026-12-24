// Where an order is packed (issue 1779): what the order page shows and sends.

export type PackingLocations = {
  lines: {
    id: string;
    title: string;
    quantity: number;
    requires_shipping: boolean;
    location_ids: string[];
  }[];
  /** `name: null`: the location was deleted. */
  locations: { id: string; name: string | null; editable: boolean }[];
  form_location_id: string | null;
  /** Packing it takes pieces reserved for another order: staff must allow it first (issue 2169). */
  takes_reserved: boolean;
  /** Titles of lines whose reserved pieces are not all there. */
  without_stock: string[];
};
/** Medusa cannot pack at a deleted location. The server's refusal (lib/packing-location.ts) says the same. */
export const DELETED_LOCATION = {
  en: "This stock is reserved at a deleted location. In Inventory, add the stock to a location you use. Then open Reservations, choose Edit in the menu of this order's reservation, and change the location. Then pack from there. If you don't have permission for this, ask the Owner.",
  bn: "এই স্টক মুছে ফেলা একটি লোকেশনে সংরক্ষিত। আপনারা এখন যে লোকেশন ব্যবহার করেন, ইনভেন্টরিতে সেখানে স্টক যোগ করুন। তারপর Reservations খুলুন, এই অর্ডারের রিজার্ভেশনের মেনু থেকে Edit বেছে নিয়ে লোকেশন বদলান। এরপর সেখান থেকে প্যাক করুন। এই কাজের অনুমতি না থাকলে Owner-কে বলুন।",
};

type Line = PackingLocations["lines"][number];
export type PackingGroups = {
  /** Lines to pack together: one location, and all with delivery or all without. */
  groups: { location: PackingLocations["locations"][number]; lines: Line[] }[];
  /** Lines (sets) whose stock is reserved at more than one location: not packable yet. */
  blocked: { line: Line; names: (string | null)[] }[];
};

/**
 * Null when Medusa's own "Create fulfillment" form is right: nothing reserved, everything at the
 * location the form starts with (always so in a shop with one stock location), or a form without
 * a first location (an order without a delivery option), where staff choose it themselves.
 *
 * Medusa refuses products with and without delivery in one parcel, so they never share a group.
 * A line without a reservation (not counted in stock) goes with the first group of its kind;
 * without such a group it is left to Medusa's form, where any location is right.
 */
export function packingGroups(data: PackingLocations): PackingGroups | null {
  const used = [...new Set(data.lines.flatMap((l) => l.location_ids))];
  if (!data.form_location_id || !used.length) return null;
  if (used.length === 1 && used[0] === data.form_location_id) return null;
  const groups = data.locations.flatMap((location) =>
    [true, false].flatMap((shipping) => {
      const lines = data.lines.filter(
        (l) =>
          l.requires_shipping === shipping &&
          l.location_ids.length === 1 &&
          l.location_ids[0] === location.id,
      );
      return lines.length ? [{ location, lines }] : [];
    }),
  );
  for (const line of data.lines.filter((l) => !l.location_ids.length)) {
    groups.find((g) => g.lines[0]!.requires_shipping === line.requires_shipping)?.lines.push(line);
  }
  const blocked = data.lines
    .filter((l) => l.location_ids.length > 1)
    .map((line) => ({
      line,
      names: line.location_ids.map((id) => data.locations.find((l) => l.id === id)?.name ?? null),
    }));
  return { groups, blocked };
}
