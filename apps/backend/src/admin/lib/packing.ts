// Where an order is packed (issue 1779): what the order page shows and sends.

export type PackingLocations = {
  lines: { id: string; title: string; quantity: number; location_ids: string[] }[];
  locations: { id: string; name: string; editable: boolean }[];
  form_location_id: string | null;
};
type Line = PackingLocations["lines"][number];
export type PackingGroups = {
  /** Lines to pack together, per location. */
  groups: { location: PackingLocations["locations"][number]; lines: Line[] }[];
  /** Lines (sets) whose stock is reserved at more than one location: not packable yet. */
  blocked: { line: Line; names: string[] }[];
};

/**
 * Null when Medusa's own "Create fulfillment" form already starts right: nothing reserved, or
 * everything at the location the form starts with. A shop with one stock location always gets
 * null. Lines without a reservation (not counted in stock) go with the first group.
 */
export function packingGroups(data: PackingLocations): PackingGroups | null {
  const used = [...new Set(data.lines.flatMap((l) => l.location_ids))];
  if (!used.length || (used.length === 1 && used[0] === data.form_location_id)) return null;
  const groups = data.locations
    .map((location) => ({
      location,
      lines: data.lines.filter(
        (l) => l.location_ids.length === 1 && l.location_ids[0] === location.id,
      ),
    }))
    .filter((g) => g.lines.length);
  groups[0]?.lines.push(...data.lines.filter((l) => !l.location_ids.length));
  const name = (id: string) => data.locations.find((l) => l.id === id)?.name ?? id;
  const blocked = data.lines
    .filter((l) => l.location_ids.length > 1)
    .map((line) => ({ line, names: line.location_ids.map(name) }));
  return { groups, blocked };
}
