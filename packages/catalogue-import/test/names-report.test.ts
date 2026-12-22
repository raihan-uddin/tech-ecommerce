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
    expect(row("DBC ONU", "DBC ONU").unresolved).toContain("still all caps");
    expect(row("UNV Dome Camera", "UNV Dome Camera").unresolved).toContain("not stable");
    expect(row("Uniview Dome Camera", "Uniview Dome Camera").unresolved).toBe("");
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
