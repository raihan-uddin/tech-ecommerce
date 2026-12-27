import { mayMoveStock, packingGroups, type PackingLocations } from "../packing";

const locations = [
  { id: "a", name: "Showroom", editable: true },
  { id: "b", name: "Branch", editable: false },
];
const line = (id: string, ...location_ids: string[]) => ({
  id,
  title: id,
  quantity: 1,
  requires_shipping: true,
  location_ids,
  short: 0,
});
const digital = (id: string, ...location_ids: string[]) => ({
  ...line(id, ...location_ids),
  requires_shipping: false,
});
const data = (...lines: PackingLocations["lines"]): PackingLocations => ({
  lines,
  locations: locations
    .filter((l) => lines.some((x) => x.location_ids.includes(l.id)))
    .map((l) => ({ ...l })),
  form_location_id: "a",
  takes_reserved: false,
  without_stock: [],
});

it("moving stock needs the right to edit it at every location of the order (issue 1779)", () => {
  const here = data(line("x", "a"));
  expect([mayMoveStock(true, here), mayMoveStock(false, here)]).toEqual([true, false]);
  expect(mayMoveStock(true, data(line("set", "a", "b")))).toBe(false);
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

  it("marks a deleted location, in a group and in a split set", () => {
    const shown = data(line("x", "b"), line("set", "a", "b"));
    shown.locations.find((l) => l.id === "b")!.name = null;
    const found = packingGroups(shown)!;
    expect(found.groups.map((g) => [g.location.id, g.location.name])).toEqual([["b", null]]);
    expect(found.blocked[0]!.names).toEqual(["Showroom", null]);
  });

  it("shows nothing when the form has no first location: Medusa's form asks for it", () => {
    for (const lines of [[line("x", "b")], [line("x", "a"), line("y", "b")]]) {
      expect(packingGroups({ ...data(...lines), form_location_id: null })).toBeNull();
    }
  });

  it("never puts products with and without delivery in one group", () => {
    const ids = (...lines: PackingLocations["lines"]) =>
      packingGroups(data(...lines))!.groups.map((g) => [g.location.id, g.lines.map((l) => l.id)]);
    expect(ids(line("x", "b"), digital("y", "b"))).toEqual([
      ["b", ["x"]],
      ["b", ["y"]],
    ]);
    // Without a reservation: with the first group of its kind, else left to Medusa's form.
    expect(ids(line("x", "b"), digital("licence"))).toEqual([["b", ["x"]]]);
    expect(ids(line("x", "a"), digital("y", "b"), digital("licence"), line("z"))).toEqual([
      ["a", ["x", "z"]],
      ["b", ["y", "licence"]],
    ]);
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
