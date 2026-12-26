import { readFileSync } from "node:fs";
import path from "node:path";
import { packageLabel, PLACE, securityLabel } from "../label";

// The server-made package name (cart group, PDF quote) uses the storefront's place words: the
// two must never drift (review of #1350).
const messages = (locale: "en" | "bn") =>
  JSON.parse(
    readFileSync(
      path.resolve(__dirname, `../../../../../storefront/messages/${locale}.json`),
      "utf8",
    ),
  ) as { builder: Record<string, string> };

describe("package label", () => {
  it.each(["en", "bn"] as const)(
    "%s: every place word is the storefront's builder.place_*",
    (l) => {
      const builder = messages(l).builder;
      const places = Object.keys(builder)
        .filter((k) => k.startsWith("place_"))
        .map((k) => k.slice("place_".length));
      expect(Object.keys(PLACE).sort()).toEqual(places.sort());
      for (const place of places) {
        expect([place, PLACE[place]![l]]).toEqual([place, builder[`place_${place}`]]);
      }
    },
  );

  it("names the place and the camera count", () => {
    expect(packageLabel({ place: "factory", cameras: { indoor: 1, outdoor: 0 } })).toEqual({
      en: "CCTV package · Factory / building · 1 camera",
      bn: `সিসিটিভি প্যাকেজ · ${messages("bn").builder.place_factory} · 1টি ক্যামেরা`,
    });
  });

  it("names a door package by its doors, an attendance package by its place (issue 606)", () => {
    const doors = (...counts: number[]) => ({
      place: "office",
      purpose: "access",
      doors: counts.map((count) => ({ count })),
    });
    expect(securityLabel(doors(2, 1))).toEqual({
      en: "Door access package · Office · 3 doors",
      bn: "অ্যাক্সেস কন্ট্রোল প্যাকেজ · অফিস · 3টি দরজা",
    });
    expect(securityLabel(doors(1)).en).toBe("Door access package · Office · 1 door");
    expect(securityLabel({ place: "shop", purpose: "attendance" })).toEqual({
      en: "Attendance package · Shop",
      bn: "হাজিরা প্যাকেজ · দোকান",
    });
  });
});
