import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authorView, personJsonLd } from "../src/lib/cms/author.ts";
import { fixtureCatalogue } from "./fixtures/cms-catalogue.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("author profile, issue 525", () => {
  it("lists this language's posts and drops an unsafe social link", () => {
    const catalogue = fixtureCatalogue();
    catalogue.authors[0]!.social.linkedin = "javascript:alert(1)";
    const profile = authorView(catalogue, "staff", "en");
    expect(profile.kind).toBe("profile");
    if (profile.kind !== "profile") return;
    expect(profile.posts.some((post) => post.slug === "best-2mp-cameras")).toBe(true);
    expect(profile.social.linkedin).toBeNull();
    expect(profile.social.youtube).toBeNull();
    const bangla = authorView(fixtureCatalogue(), "staff", "bn");
    expect(bangla.kind).toBe("profile");
    if (bangla.kind !== "profile") return;
    expect(bangla.posts.some((post) => post.slug === "night-vision")).toBe(false);
    expect(bangla.posts.length).toBeGreaterThan(0);
  });

  it("404s when the CMS is off or the slug is unknown", () => {
    expect(authorView(null, "staff", "en").kind).toBe("off");
    expect(authorView(fixtureCatalogue(), "missing", "en").kind).toBe("missing");
  });

  it("publishes a Person document with an absolute image", () => {
    const data = personJsonLd({
      name: "Staff Writer",
      path: "/author/staff",
      locale: "en",
      origin: "https://shop.test",
      jobTitle: "CCTV technician",
      image: { url: "/media/staff.jpg", alt: { en: "Staff", bn: "" }, width: null, height: null },
      sameAs: ["https://www.linkedin.com/in/example"],
      worksFor: "Sample Store",
    });
    expect(data["@type"]).toBe("Person");
    expect(data.image).toBe("https://shop.test/media/staff.jpg");
    expect(data.url).toBe("https://shop.test/author/staff");
    expect(data.worksFor).toEqual({ "@type": "Organization", name: "Sample Store" });
  });

  it("stays a cached route and does not load Payload on the page", () => {
    const page = read("../src/app/[locale]/author/[slug]/page.tsx");
    expect(page).toContain("revalidate = 600");
    expect(page).not.toMatch(/searchParams/);
    expect(page).not.toMatch(/from ["']payload["']/);
    const view = read("../src/components/guides/AuthorProfile.tsx");
    expect(view).not.toMatch(/from ["']payload["']/);
  });
});
