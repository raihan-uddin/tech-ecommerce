import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { BD_DIVISIONS } from "./bd-geo.ts";
import { BD_AREAS, areasFor } from "./bd-areas.ts";
import { AddressFields } from "../AddressFields.tsx";

const districtIds = BD_DIVISIONS.flatMap((d) => d.districts.map((x) => x.id));
const all = Object.values(BD_AREAS).flat();
const upazilas = (id: string) => (BD_AREAS[id] ?? []).filter((a) => a.kind === "upazila");
const cities = (id: string) => (BD_AREAS[id] ?? []).filter((a) => a.kind === "city");

// Upazilas per district in the source (bangladesh-geocode @ c4b950b5, BBS geocodes).
const SOURCE_COUNTS: Record<string, number> = {
  bagerhat: 9,
  bandarban: 7,
  barguna: 6,
  barishal: 10,
  bhola: 7,
  bogura: 12,
  brahmanbaria: 9,
  chandpur: 8,
  chapainawabganj: 5,
  chattogram: 15,
  chuadanga: 4,
  "coxs-bazar": 9,
  cumilla: 17,
  dhaka: 5,
  dinajpur: 13,
  faridpur: 9,
  feni: 6,
  gaibandha: 7,
  gazipur: 5,
  gopalganj: 5,
  habiganj: 9,
  jamalpur: 7,
  jashore: 8,
  jhalokati: 4,
  jhenaidah: 6,
  joypurhat: 5,
  khagrachhari: 9,
  khulna: 9,
  kishoreganj: 13,
  kurigram: 9,
  kushtia: 6,
  lakshmipur: 5,
  lalmonirhat: 5,
  madaripur: 5,
  magura: 4,
  manikganj: 7,
  meherpur: 3,
  moulvibazar: 7,
  munshiganj: 6,
  mymensingh: 13,
  naogaon: 11,
  narail: 3,
  narayanganj: 5,
  narsingdi: 6,
  natore: 7,
  netrokona: 10,
  nilphamari: 6,
  noakhali: 9,
  pabna: 9,
  panchagarh: 5,
  patuakhali: 8,
  pirojpur: 7,
  rajbari: 5,
  rajshahi: 9,
  rangamati: 10,
  rangpur: 8,
  satkhira: 7,
  shariatpur: 6,
  sherpur: 5,
  sirajganj: 9,
  sunamganj: 12,
  sylhet: 13,
  tangail: 12,
  thakurgaon: 5,
};

describe("BD_AREAS data", () => {
  it("covers exactly the 64 district ids of bd-geo", () => {
    expect(districtIds).toHaveLength(64);
    expect(Object.keys(BD_AREAS).sort()).toEqual([...districtIds].sort());
    for (const id of districtIds) expect(BD_AREAS[id]!.length).toBeGreaterThan(0);
  });

  it("has 495 upazilas with the source count per district", () => {
    expect(all.filter((a) => a.kind === "upazila")).toHaveLength(495);
    for (const id of districtIds)
      expect([id, upazilas(id).length]).toEqual([id, SOURCE_COUNTS[id]]);
    expect(upazilas("barguna").map((a) => a.en)).toEqual([
      "Amtali",
      "Bamna",
      "Barguna Sadar",
      "Betagi",
      "Patharghata",
      "Taltali",
    ]);
  });

  it("uses unique, stable ASCII ids and non-empty names", () => {
    const ids = all.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of all) {
      expect(a.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.en.trim()).toBe(a.en);
      expect(a.en).not.toBe("");
      expect(a.bn.trim()).toBe(a.bn);
      expect(a.bn).toMatch(/^\p{Script=Bengali}[\p{Script=Bengali} ()-]*$/u);
    }
  });

  it("lists metropolitan city thanas for all 8 active metropolitan police areas", () => {
    const dhaka = cities("dhaka").map((a) => a.en);
    expect(dhaka).toHaveLength(50);
    expect(dhaka).toEqual(
      expect.arrayContaining([
        "Mirpur Model",
        "Dhanmondi",
        "Uttara East",
        "Uttara West",
        "Gulshan",
        "Motijheel",
      ]),
    );
    expect(cities("chattogram").map((a) => a.en)).toEqual(
      expect.arrayContaining(["Panchlaish", "Double Mooring", "Kotwali", "Patenga"]),
    );
    expect(cities("chattogram")).toHaveLength(15);

    const metro: [string, number, string][] = [
      ["khulna", 8, "Sonadanga"],
      ["rajshahi", 11, "Boalia"],
      ["sylhet", 5, "Jalalabad"],
      ["barishal", 4, "Kotwali Model"],
      ["rangpur", 6, "Tajhat"],
      ["gazipur", 8, "Tongi East"],
    ];
    for (const [id, count, sample] of metro) {
      const list = cities(id);
      expect([id, list.length]).toEqual([id, count]);
      expect(list.map((a) => a.en)).toContain(sample);
    }
    expect(all.filter((a) => a.kind === "city")).toHaveLength(107);
    expect(cities("mymensingh")).toHaveLength(0);
    expect(cities("barguna")).toHaveLength(0);
  });

  it("puts city thanas first, each group sorted by English name", () => {
    for (const id of districtIds) {
      const list = BD_AREAS[id]!;
      const kinds = list.map((a) => a.kind);
      expect(kinds).toEqual([...kinds].sort((a, b) => (a === b ? 0 : a === "city" ? -1 : 1)));
      for (const group of [cities(id), upazilas(id)]) {
        const names = group.map((a) => a.en.toLowerCase());
        expect(names).toEqual([...names].sort());
      }
    }
  });
});

describe("areasFor", () => {
  it("returns English options with ids as values and the group", () => {
    expect(areasFor("barguna", "en")[0]).toEqual({
      value: "barguna-amtali",
      label: "Amtali",
      group: "upazila",
    });
    const dhaka = areasFor("dhaka", "en");
    expect(dhaka[0]!.group).toBe("city");
    expect(dhaka.at(-1)).toEqual({ value: "dhaka-savar", label: "Savar", group: "upazila" });
  });

  it("returns Bangla labels with the same values and order", () => {
    const en = areasFor("dhaka", "en");
    const bn = areasFor("dhaka", "bn");
    expect(bn.map((o) => o.value)).toEqual(en.map((o) => o.value));
    expect(bn.find((o) => o.value === "dhaka-city-dhanmondi")!.label).toBe("ধানমন্ডি");
    expect(bn.find((o) => o.value === "dhaka-savar")!.label).toBe("সাভার");
  });

  it("returns an empty list for an unknown or inherited key", () => {
    expect(areasFor("", "en")).toEqual([]);
    expect(areasFor("atlantis", "bn")).toEqual([]);
    expect(areasFor("constructor", "en")).toEqual([]);
  });

  it("turns the AddressFields area into a searchable list", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AddressFields
        locale="en"
        labels={{
          division: "Division",
          district: "District",
          area: "Upazila / Thana",
          line: "Address",
          choose: "Select",
          areaUse: (t) => `Use “${t}” as my area`,
          areaResults: (n) => `${n} areas found`,
          areaClear: "Clear",
        }}
        areas={(d) => areasFor(d, "en")}
      />,
    );
    await user.selectOptions(screen.getByLabelText(/Division/), "dhaka");
    await user.selectOptions(screen.getByLabelText(/District/), "dhaka");
    const area = screen.getByRole("combobox", { name: /Upazila/ });
    await user.type(area, "mirpur m");
    await user.click(screen.getByRole("option", { name: "Mirpur Model" }));
    expect(area).toHaveValue("Mirpur Model");
    expect(container.querySelector('input[name="address.area"]')).toHaveValue(
      "dhaka-city-mirpur-model",
    );
  });
});
