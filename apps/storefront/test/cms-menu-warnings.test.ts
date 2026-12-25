import type { ValidationError } from "payload";
import { describe, expect, it, vi } from "vitest";
import { emptyCatalogue } from "../src/lib/cms/menu-target.ts";
import { Menus } from "../src/payload/globals/menus.ts";

// "Link warnings" of the menus name the place of a link in words, not its field path (issue 1809).

vi.mock("../src/payload/menu-catalogue.ts", () => ({
  catalogueForLinks: () => Promise.resolve(emptyCatalogue()),
}));

const bad = { type: "path", value: "contact" };
const good = { type: "path", value: "/track-order" };
const menus = {
  megaItems: [
    { label: "Cameras", link: good },
    {
      label: "Offers",
      link: bad,
      columns: [
        { heading: "All", links: [{ label: "Ok", link: good }] },
        { heading: "More", links: [{ label: "Ok", link: good }, { link: bad }] },
      ],
    },
  ],
  footerColumns: [
    { heading: "Help", links: [{ label: " Privacy ", link: { type: "page", value: "zz" } }] },
  ],
};

async function save(language: string, data: Record<string, unknown>) {
  const hook = Menus.hooks!.beforeChange![0]!;
  const req = { i18n: { language }, t: (key: string) => key };
  return (await hook({ data, req } as unknown as Parameters<typeof hook>[0])) as {
    linkWarnings: string | null;
  };
}

describe("menu link warnings", () => {
  it("name the menu item, column and link, counted from 1, and the link's own label", async () => {
    const { linkWarnings } = await save("en", structuredClone(menus));
    expect(linkWarnings!.split("\n")).toEqual([
      "Menu item 2 (Offers): Use a path that starts with /.",
      "Menu item 2, column 2, link 2: Use a path that starts with /.",
      "Footer column 1, link 1 (Privacy): Choose one of the shop's pages.",
    ]);
  });

  it("say the same in Bangla, with Latin digits", async () => {
    const { linkWarnings } = await save("bn-BD", structuredClone(menus));
    expect(linkWarnings!.split("\n").map((line) => line.split(":")[0])).toEqual([
      "মেনু আইটেম 2 (Offers)",
      "মেনু আইটেম 2, কলাম 2, লিংক 2",
      "ফুটারের কলাম 1, লিংক 1 (Privacy)",
    ]);
  });

  it("a refused publish names the same places and still marks the field", async () => {
    const publish = save("en", { ...structuredClone(menus), _status: "published" });
    const error = (await publish.catch((err: unknown) => err)) as ValidationError;
    // Payload's toast splits this at commas, one line for each link.
    expect(error.message.split(", ").map((part) => part.replace(/^error:\w+ /, ""))).toEqual([
      "Menu item 2",
      "Menu item 2 > column 2 > link 2",
      "Footer column 1 > link 1",
    ]);
    expect(error.data.errors[1]!.path).toBe("megaItems.1.columns.1.links.1.link.value");
  });

  it("nothing to say when every link works", async () => {
    expect((await save("en", { megaItems: [menus.megaItems[0]] })).linkWarnings).toBeNull();
  });
});
