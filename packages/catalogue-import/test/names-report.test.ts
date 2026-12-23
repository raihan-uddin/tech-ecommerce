import { describe, expect, it } from "vitest";
import { nameReport, nameReportCsv } from "../src/names-report.ts";
import { displayName, tidyName } from "../src/text.ts";

const uniview = { name: "Uniview", aliases: ["UNIVIEW", "UNV"] };

describe("names report (issue 765)", () => {
  const row = (current: string, loaderName: string) =>
    nameReport([{ handle: "h", current, brand: uniview, loaderName }])[0]!;

  it("proposes the loader's name and says whether it changes", () => {
    expect(row("UNV IPC2122LB-ASF40-EZG", "Uniview IPC2122LB-ASF40-EZG IP Camera")).toMatchObject({
      proposed: "Uniview IPC2122LB-ASF40-EZG IP Camera",
      changed: true,
    });
    expect(row("Uniview IP Camera", "Uniview IP Camera").changed).toBe(false);
  });

  it("flags names the rules cannot fix, for the owner override list", () => {
    expect(row("WGP", "WGP").unresolved).toContain("no type word");
    expect(row("DAHUA EYEBALL CAMERA", "DAHUA EYEBALL CAMERA").unresolved).toContain(
      "still all caps",
    );
    // One shouted word next to an acronym is still flagged.
    expect(row("OUTDOOR IP CAMERA", "OUTDOOR IP CAMERA").unresolved).toContain("still all caps");
    expect(row("UNV Dome Camera", "UNV Dome Camera").unresolved).toContain("not stable");
    expect(row("Uniview Dome Camera", "Uniview Dome Camera").unresolved).toBe("");
  });

  // Issue 765 (lead decision, 24 Dec 2026): these three were reported as "still all caps", but
  // every capital word is the brand as the brands file writes it (DBC) or an acronym the
  // normaliser itself keeps in capitals (EPON, ONU, LED, TV). They are correct as written, so
  // the report no longer sends them to the owner; title-casing them would make them wrong.
  it("a name made only of the brand and acronyms is not all caps", () => {
    const dbc = { name: "DBC", aliases: [] };
    const report = (name: string, brand: typeof dbc | null) =>
      nameReport([{ handle: "h", current: name, brand, loaderName: name }])[0]!.unresolved;
    expect(report("DBC ONU", dbc)).not.toContain("still all caps");
    expect(report("DBC EPON ONU", dbc)).not.toContain("still all caps");
    expect(report("22-inch LED TV", null)).not.toContain("still all caps");
    // Only the product's own brand counts: the same capitals without it are still shouted.
    expect(report("ACME ONU", { name: "ACME", aliases: [] })).not.toContain("still all caps");
    expect(report("ACME ONU", null)).toContain("still all caps");
    // The brand does not excuse the shouted words after it.
    expect(report("DBC FIBRE ROUTER", dbc)).toContain("still all caps");
  });

  it("the normaliser is idempotent on the issue examples", () => {
    for (const raw of ["UNV IPC2122LB-ASF40-EZG", "IPC2314LB-AF40-DL-A1 UNIVIEW IP CAMERA"]) {
      const once = tidyName(displayName(raw, uniview), uniview);
      expect(tidyName(displayName(once, uniview), uniview)).toBe(once);
    }
    expect(displayName("UNV IPC2122LB-ASF40-EZG", uniview)).toBe("Uniview IPC2122LB-ASF40-EZG");
  });

  it("the CSV has the four columns, the handle is never an output, and commas are quoted", () => {
    const rows = nameReport([
      { handle: "keep-this-url", current: "Old", brand: null, loaderName: "New, Camera" },
    ]);
    const csv = nameReportCsv(rows).trim().split("\n");
    expect(csv[0]).toBe("handle,current name,proposed name,changed?,needs owner");
    expect(csv[1]).toBe('keep-this-url,Old,"New, Camera",yes,');
    expect(Object.keys(rows[0]!)).toEqual([
      "handle",
      "current",
      "proposed",
      "changed",
      "unresolved",
    ]);
  });
});
