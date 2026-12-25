import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MedusaContainer } from "@medusajs/framework/types";
import { NEVER_OFFERED_MENU } from "../../../admin/lib/permissions";
import { MATRIX } from "../matrix";
import { hiddenMenu, MENU_PAGES } from "../menu";

// The staff guide's menu chapter, in English and in Bangla, must say what the code does
// (issues 293, 2143): every menu link in MENU_PAGES has one row, and the row's "Who sees it" is exactly the default roles whose menu
// shows the link. Change the menu, the route table or the role matrix and this fails until the
// chapter is updated: the failure shows the rows to change.

const GUIDE = join(__dirname, "../../../../../../docs/staff-guide");
const CHAPTERS = [
  { lang: "en", file: "11-menu-by-role.md", all: "All roles" },
  { lang: "bn", file: "bn/11-menu-by-role.md", all: "সব রোল" },
] as const;
const scope = {} as MedusaContainer; // no menu rule reads the database

/** `| Name | \`/link\` | What it is for | Who sees it |` rows → link → who. */
function rows(doc: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of doc.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    const link = /^`(\/[a-z0-9/-]+)`$/.exec(cells[2] ?? "")?.[1];
    if (!link) continue;
    expect([link, link in found]).toEqual([link, false]); // one row per link
    found[link] = cells[4] ?? "";
  }
  return found;
}

describe.each(CHAPTERS)("staff guide: menu by role, $lang (#293, #2143)", ({ lang, file, all }) => {
  const doc = readFileSync(join(GUIDE, file), "utf8");

  it("lists every menu link with the roles that see it, and nothing else", async () => {
    const roles = Object.entries(MATRIX.roles);
    const hidden: Record<string, string[]> = {};
    for (const [id, def] of roles) {
      hidden[id] = await hiddenMenu(
        { role: id, permissions: def.permissions, disabled: false },
        scope,
      );
    }
    const expected: Record<string, string> = {};
    for (const link of Object.keys(MENU_PAGES)) {
      const see = roles.filter(([id]) => !hidden[id]!.includes(link)).map(([, d]) => d.name[lang]);
      expected[link] = see.length === roles.length ? all : see.join(", ");
    }
    expect(rows(doc)).toEqual(expected);
  });

  it("names every default role, and the links nobody is offered", () => {
    for (const def of Object.values(MATRIX.roles)) expect(doc).toContain(def.name[lang]);
    for (const link of NEVER_OFFERED_MENU) expect(doc).toContain(`\`${link}\``);
  });
});
