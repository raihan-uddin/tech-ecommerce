// Where an order is packed (issue 1779): what the order page shows and sends.

export type PackingLocations = {
  lines: {
    id: string;
    title: string;
    quantity: number;
    requires_shipping: boolean;
    location_ids: string[];
    /** Units that are not on the shelf any more, after a parcel was lost or damaged (issue 1965). */
    short: number;
  }[];
  /** `name: null`: the location was deleted. */
  locations: { id: string; name: string | null; editable: boolean }[];
  form_location_id: string | null;
  /** Packing it takes pieces reserved for another order: staff must allow it first (issue 2169). */
  takes_reserved: boolean;
  /** Titles of lines whose reserved pieces are not all there. */
  without_stock: string[];
};
/** The same words as the server's refusal (lib/packing-location.ts). */
export const shortText = (title: string, units: number) => ({
  en: `Not enough in stock: "${title}" is ${units} short. Add stock first, lower the quantity on the order, or cancel the order.`,
  bn: `যথেষ্ট স্টক নেই: "${title}" ${units}টি কম আছে। আগে স্টক যোগ করুন, অথবা অর্ডারে পরিমাণ কমান, অথবা অর্ডারটি বাতিল করুন।`,
});
/** Moving stock needs rights that staff of one location do not have. Follows the steps for them. */
export const ASK_OWNER = {
  en: "If you don't have permission for this, ask the Owner.",
  bn: "এই কাজের অনুমতি না থাকলে মালিককে বলুন।",
};
type Text = { en: string; bn: string };
/** The steps on the item's page in Inventory; the names in quotes are the ones on that page. */
const MOVE: Text[] = [
  {
    en: "If the new location is not in the “Locations” list, add it with “Manage locations”.",
    bn: "নতুন লোকেশনটি “Locations” তালিকায় না থাকলে “Manage locations” দিয়ে যোগ করুন।",
  },
  {
    en: "In that list, choose “Edit” in the menu of the new location. Raise “In stock” by the number you move, then save.",
    bn: "ওই তালিকায় নতুন লোকেশনের মেনু থেকে “Edit” বেছে নিন। যতটি সরাচ্ছেন, “In stock” ততটি বাড়িয়ে সেভ করুন।",
  },
  {
    en: "In the “Reservations” list on the same page, find this order by its “Order ID” (shown below). Choose “Edit” in its menu, change “Location” to the new one, then save.",
    bn: "একই পেজের “Reservations” তালিকায় “Order ID” (নিচে দেওয়া আছে) মিলিয়ে এই অর্ডারটি খুঁজুন। এর মেনু থেকে “Edit” বেছে নিয়ে “Location” ঘরে নতুন লোকেশনটি দিন, তারপর সেভ করুন।",
  },
];
/** A set whose parts are reserved at two locations; `deleted`: one of them does not exist now. */
export const splitSetHelp = (at: { en: string[]; bn: string[] }, deleted: boolean) => ({
  intro: {
    en: `Cannot be packed yet: its stock is reserved at ${at.en.join(" and ")}. First bring all its parts to one location. Do this for each part that must move:`,
    bn: `এখনো প্যাক করা যাবে না: এর স্টক সংরক্ষিত আছে এখানে: ${at.bn.join(" ও ")}। আগে এর সব অংশ এক লোকেশনে আনুন। যে অংশগুলো সরাতে হবে, প্রতিটির জন্য এই ধাপগুলো করুন:`,
  },
  steps: [
    { en: "In Inventory, open the part.", bn: "ইনভেন্টরিতে অংশটি খুলুন।" },
    ...MOVE,
    ...(deleted
      ? []
      : [
          {
            en: "In the “Locations” list, lower “In stock” at the old location by the same number.",
            bn: "“Locations” তালিকায় পুরোনো লোকেশনের “In stock” ততটিই কমান।",
          },
        ]),
  ],
});
/** Medusa cannot pack at a deleted location. The server's refusal: lib/packing-location.ts. */
export const DELETED_LOCATION = {
  intro: {
    en: "This stock is reserved at a deleted location. Move it to a location you use now. Do this for each item:",
    bn: "এই স্টক মুছে ফেলা একটি লোকেশনে সংরক্ষিত। এটি এখনকার একটি লোকেশনে সরান। প্রতিটি আইটেমের জন্য এই ধাপগুলো করুন:",
  },
  steps: [
    { en: "In Inventory, open the item.", bn: "ইনভেন্টরিতে আইটেমটি খুলুন।" },
    ...MOVE,
    {
      en: "When all items are moved, come back to this page and pack the order.",
      bn: "সব আইটেম সরানো হলে এই পেজে ফিরে এসে অর্ডারটি প্যাক করুন।",
    },
  ],
};
/** Who can do these steps: `stock.edit`, and no limit to one stock location. */
export const mayMoveStock = (canEditStock: boolean, { locations }: PackingLocations) =>
  canEditStock && locations.every((l) => l.editable);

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
