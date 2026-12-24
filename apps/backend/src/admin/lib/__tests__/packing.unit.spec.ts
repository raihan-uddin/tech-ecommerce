import { packingGroups, type PackingLocations } from "../packing";

const locations = [
  { id: "a", name: "Showroom", editable: true },
  { id: "b", name: "Branch", editable: false },
];
const line = (id: string, ...location_ids: string[]) => ({
  id,
  title: id,
  quantity: 1,
  location_ids,
});
const data = (...lines: PackingLocations["lines"]): PackingLocations => ({
  lines,
  locations: locations.filter((l) => lines.some((x) => x.location_ids.includes(l.id))),
  form_location_id: "a",
});

describe("packingGroups (issue 1779)", () => {
  it("shows nothing while Medusa's form starts right", () => {
    expect(packingGroups(data())).toBeNull();
    expect(packingGroups(data(line("x")))).toBeNull();
    expect(packingGroups(data(line("x", "a"), line("y", "a"), line("z")))).toBeNull();
  });

  it("one group when everything is reserved at another location", () => {
    const found = packingGroups(data(line("x", "b"), line("service")))!;
    expect(found.groups.map((g) => [g.location.name, g.lines.map((l) => l.id)])).toEqual([
      ["Branch", ["x", "service"]],
    ]);
    expect(found.blocked).toEqual([]);
  });

  it("one group per location, and a split set on its own", () => {
    const found = packingGroups(data(line("x", "a"), line("y", "b"), line("set", "a", "b")))!;
    expect(found.groups.map((g) => [g.location.id, g.lines.map((l) => l.id)])).toEqual([
      ["a", ["x"]],
      ["b", ["y"]],
    ]);
    expect(found.blocked).toMatchObject([{ line: { id: "set" }, names: ["Showroom", "Branch"] }]);
  });
});
