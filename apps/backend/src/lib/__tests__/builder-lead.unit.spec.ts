import { WRITTEN_BY_VISITOR } from "../email/templates";
import {
  leadPackage,
  preferredDateError,
  renderLeadEmail,
  StoreBuilderLead,
  type BuilderLeadBody,
} from "../builder-lead";
import { formatLeadNumber } from "../ticket-number";

// Builder leads (issue 610): the pure rules behind POST /store/builder/leads.

const NOW = new Date("2026-12-23T20:00:00Z"); // 24 Dec, 02:00 in Dhaka

describe("formatLeadNumber", () => {
  it("is the ticket format with an R, year in Asia/Dhaka", () => {
    expect(formatLeadNumber(7, new Date("2026-06-15T12:00:00Z"))).toBe("R-2026-00007");
    expect(formatLeadNumber(1, new Date("2026-12-31T18:00:00Z"))).toBe("R-2027-00001");
  });
});

describe("preferredDateError", () => {
  it("takes today in Bangladesh up to two years ahead", () => {
    expect(preferredDateError("2026-12-24", NOW)).toBeNull();
    expect(preferredDateError("2028-12-24", NOW)).toBeNull();
  });
  it("refuses a past day, a day beyond two years, a fake date and other formats", () => {
    expect(preferredDateError("2026-12-23", NOW)).toMatch(/passed/);
    expect(preferredDateError("2028-12-25", NOW)).toMatch(/two years/);
    expect(preferredDateError("2027-02-30", NOW)).toMatch(/real date/);
    expect(preferredDateError("24/12/2026", NOW)).toMatch(/YYYY-MM-DD/);
  });
});

describe("StoreBuilderLead", () => {
  const valid = { kind: "site_survey", name: "Rahim", phone: "+880 1712-345678", area: "Mirpur" };

  it("normalises the mobile and defaults the language", () => {
    const parsed = StoreBuilderLead.parse(valid);
    expect(parsed).toMatchObject({ phone: "01712345678", locale: "en" });
  });

  it("needs a kind, a name, an 11-digit 01… mobile and an area", () => {
    for (const bad of [
      { ...valid, kind: "call_me" },
      { ...valid, name: " " },
      { ...valid, phone: "01212345678" },
      { ...valid, phone: "0171234567" },
      { ...valid, area: "" },
      { kind: "engineer", name: "Rahim", phone: "01712345678" },
    ]) {
      expect(StoreBuilderLead.safeParse(bad).success).toBe(false);
    }
  });

  it("refuses unknown keys, prices from the browser and a past preferred date", () => {
    expect(StoreBuilderLead.safeParse({ ...valid, total: 1 }).success).toBe(false);
    expect(StoreBuilderLead.safeParse({ ...valid, preferred_date: "2020-01-01" }).success).toBe(
      false,
    );
  });
});

describe("renderLeadEmail", () => {
  const body: BuilderLeadBody = {
    kind: "engineer",
    name: "Evil\r\nBcc: x@y.z",
    phone: "01712345678",
    area: "<b>Uttara</b>",
    note: "Call after 5",
    locale: "bn",
  };

  it("no name in the subject; escapes HTML", () => {
    const mail = renderLeadEmail(body, "R-2026-00001", null);
    expect(mail.subject).toBe("Talk to an engineer R-2026-00001");
    expect(mail.html).not.toContain("<b>Uttara</b>");
    expect(mail.text).toContain("Name: Evil");
    expect(mail.text).toContain("Mobile: 01712345678");
    expect(mail.text).toContain("Language: Bangla");
    expect(mail.text).toContain("No package attached.");
    for (const line of WRITTEN_BY_VISITOR) {
      expect(mail.text.indexOf(line)).toBeGreaterThan(-1);
      expect(mail.text.indexOf(line)).toBeLessThan(mail.text.indexOf("Call after 5"));
      expect(mail.html).toContain(line);
    }
  });

  it("lists the package's parts and total", () => {
    const pkg = leadPackage({ answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } }, {
      status: "ok",
      lines: [
        {
          role: "camera",
          variant_id: "v1",
          product_id: "p1",
          title: "Dome 2MP",
          quantity: 2,
          unit_price: 1500,
          total: 3000,
        },
      ],
      installation: { mode: "band", amount: 1500, extras: [], quoted_separately: [] },
      totals: { currency: "BDT", items: 3000, installation: 1500, total: 4500 },
    } as never);
    expect(pkg).toMatchObject({
      status: "ok",
      installation: { mode: "band", amount: 1500 },
      totals: { items: 3000, installation: 1500, total: 4500 },
    });
    const mail = renderLeadEmail({ ...body, kind: "site_survey" }, "R-2026-00002", pkg);
    expect(mail.subject).toBe("Site survey R-2026-00002");
    expect(mail.text).toContain("2 × Dome 2MP");
    expect(mail.text).toMatch(/Total: .*4,500 \(package ok\)/);
  });
});
