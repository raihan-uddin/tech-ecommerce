import { describe, expect, it } from "vitest";
import {
  aboveLast,
  addBand,
  bandRange,
  builderOf,
  firstSection,
  formOf,
  installationErrors,
  installationFormOf,
  installationOf,
  storeErrors,
  STORE_CARDS,
  visibleSections,
  withForm,
  type InstallationForm,
} from "../src/lib/settings.ts";

// Settings (issues 469, 472, 478).
describe("the section list", () => {
  const keys = (rights: string[], hidden: string[] = []) =>
    visibleSections(new Set(rights), hidden).map((s) => s.key);

  it("shows each role only what it may open; the menu's hidden pages stay hidden", () => {
    expect(keys(["content.publish"])).toEqual(["store", "address"]);
    expect(keys(["builder.edit"])).toEqual(["installation", "builder"]);
    expect(keys(["settings.view"])).toContain("notifications");
    expect(keys(["settings.view"], ["/settings/notifications"])).not.toContain("notifications");
    expect(keys(["orders.view"])).toEqual([]);
  });

  it("opens the first section built here", () => {
    expect(firstSection(visibleSections(new Set(["builder.edit"])))).toBe("installation");
    expect(firstSection(visibleSections(new Set(["theme.view"])))).toBeNull();
  });
});

describe("store details", () => {
  const business = {
    hotline: "01712345678",
    whatsapp: null,
    emails: { info: "info@example.test", sales: null, support: null },
    phones: [{ label: "sales", number: "01812345678" }],
  };
  const contact = STORE_CARDS.contact;

  it("shows none as empty and saves empty optional boxes as none, the rest as it was", () => {
    const form = formOf(business, contact);
    expect(form).toMatchObject({ hotline: "01712345678", whatsapp: "", "emails.sales": "" });
    const sent = withForm(business, contact, { ...form, "emails.sales": " sales@example.test " });
    expect(sent).toEqual({
      ...business,
      emails: { info: "info@example.test", sales: "sales@example.test", support: null },
    });
  });

  it("marks only this card's boxes, with what to do", () => {
    const errors = storeErrors(business, contact, { ...formOf(business, contact), hotline: "123" });
    expect(errors).toEqual({ hotline: STORE_CARDS.contact[0].fix });
  });
});

describe("installation prices", () => {
  const saved = builderOf(
    {
      installation: {
        pricing: "bands",
        bands: [
          { up_to: 15000, price: 1500 },
          { up_to: 30000, price: 2000 },
        ],
        above_15ft_per_camera: 300,
      },
    } as never,
    "phone",
  );
  const form = installationFormOf(saved);

  it("takes the shop's preset only when the saved rules have no method", () => {
    expect(form.pricing).toBe("bands");
    expect(builderOf(null, "phone").installation.pricing).toBe("phone");
  });

  it("reads typed amounts with commas, and names the ranges", () => {
    const typed: InstallationForm = { ...form, bands: [{ up_to: "15,000", price: "1 500" }] };
    expect(installationOf(typed).bands).toEqual([{ up_to: 15000, price: 1500 }]);
    expect(bandRange(form, 0)).toBe("Up to ৳15,000");
    expect(bandRange(form, 1)).toBe("৳15,001 – ৳30,000");
    expect(aboveLast(form)).toBe("Above ৳30,000: site survey quote");
  });

  it("marks amounts that are not whole taka, and bands out of order", () => {
    expect(installationErrors(form)).toEqual({});
    const bad: InstallationForm = {
      ...form,
      bands: [
        { up_to: "15000", price: "1.5" },
        { up_to: "10000", price: "2000" },
      ],
      above: "",
    };
    expect(Object.keys(installationErrors(bad)).sort()).toEqual([
      "above",
      "bands.0.price",
      "bands.1.up_to",
    ]);
  });

  it("adds a band 30,000 above the last, up to eight", () => {
    const more = addBand(form);
    expect(more.bands.at(-1)).toEqual({ up_to: "60000", price: "2000" });
    let full = form;
    for (let i = 0; i < 10; i++) full = addBand(full);
    expect(full.bands).toHaveLength(8);
  });
});
