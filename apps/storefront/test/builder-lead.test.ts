import { describe, expect, it } from "vitest";
import { parseLeadForm } from "../src/lib/builder/lead.ts";
import { DEFAULT_STATE, encodeState } from "../src/lib/builder/state.ts";

// "Book site survey" / "Talk to an engineer" (issue 610): the form's checks (S-06 patterns) and
// the body sent to POST /store/builder/leads.

const NOW = new Date("2026-12-23T06:00:00Z"); // 23 Dec in Dhaka

function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const valid = {
  kind: "site_survey",
  name: " Rahim ",
  phone: "01712-345678",
  area: "Mirpur 10",
  locale: "bn",
};

describe("parseLeadForm", () => {
  it("normalises the mobile and keeps only what the backend takes", () => {
    const parsed = parseLeadForm(form(valid), NOW);
    expect(parsed).toEqual({
      ok: true,
      body: {
        kind: "site_survey",
        name: "Rahim",
        phone: "01712345678",
        area: "Mirpur 10",
        locale: "bn",
      },
    });
  });

  it("needs a name, an 11-digit 01… mobile and an area", () => {
    const parsed = parseLeadForm(form({ kind: "engineer", phone: "1234" }), NOW);
    expect(parsed).toEqual({
      ok: false,
      errors: { name: "required", phone: "phone", area: "required" },
    });
    expect(parseLeadForm(form({ ...valid, phone: "" }), NOW)).toMatchObject({
      errors: { phone: "required" },
    });
  });

  it("takes a preferred date from today to two years ahead", () => {
    expect(parseLeadForm(form({ ...valid, preferred_date: "2026-12-23" }), NOW)).toMatchObject({
      ok: true,
      body: { preferred_date: "2026-12-23" },
    });
    expect(parseLeadForm(form({ ...valid, preferred_date: "2026-12-22" }), NOW)).toMatchObject({
      errors: { preferred_date: "date" },
    });
    expect(parseLeadForm(form({ ...valid, preferred_date: "2029-01-01" }), NOW)).toMatchObject({
      errors: { preferred_date: "dateFar" },
    });
  });

  it("attaches the package from the builder's encoded state; a broken one is left out", () => {
    const state = {
      ...DEFAULT_STATE,
      answers: { place: "office" as const, cameras: { indoor: 4, outdoor: 1 } },
    };
    const parsed = parseLeadForm(form({ ...valid, p: encodeState(state), note: "Gate 2" }), NOW);
    expect(parsed).toMatchObject({
      ok: true,
      body: {
        note: "Gate 2",
        request: { answers: { place: "office", cameras: { indoor: 4, outdoor: 1 } }, picks: {} },
      },
    });
    const broken = parseLeadForm(form({ ...valid, p: "%%%" }), NOW);
    expect(broken.ok && "request" in broken.body).toBe(false);
  });

  it("refuses an unknown kind", () => {
    expect(parseLeadForm(form({ ...valid, kind: "callback" }), NOW).ok).toBe(false);
  });
});
