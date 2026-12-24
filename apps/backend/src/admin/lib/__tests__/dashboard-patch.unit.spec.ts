import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Our changes to Medusa's dashboard (`patches/@medusajs__dashboard@*.patch`) are still in the
 * installed copy. A Medusa upgrade needs a new patch file: a part left out of it fails here.
 */
const dist = dirname(require.resolve("@medusajs/dashboard"));
const files = readdirSync(dist).filter((f) => /\.m?js$/.test(f));
const read = (file: string) => readFileSync(join(dist, file), "utf8");
const app = read("app.js"); // everything in one file, for `require`

/** Each page that begins a change of an order, and how its form confirms it. */
const PAGES = {
  "order-create-return": "confirmReturnRequest",
  "order-receive-return": "confirmReturnReceive",
  "order-create-exchange": "confirmExchangeRequest",
  "order-create-claim": "confirmClaimRequest",
  "order-create-edit": "requestOrderEdit",
};

describe("after a confirmed change the page may not begin another one (issue 1941)", () => {
  const confirmed = (confirm: string) =>
    new RegExp(
      `await ${confirm}\\([\\s\\S]{0,300}?// technova patch \\(issue 1941\\)[^\\n]*\\n\\s*CHANGE_CONFIRMED\\d? = true;\\n`,
    );
  const refuses = /if \(CHANGE_CONFIRMED\d? \|\| IS_REQUEST_RUNNING\d? \|\| !preview/g;
  const reset = /useEffect\d*\)?\(\(\) => \{\s*CHANGE_CONFIRMED\d? = false;\s*\}, \[\]\);/g;

  it.each(Object.entries(PAGES))("%s", (page, confirm) => {
    const [file, ...more] = files.filter((f) => f.startsWith(`${page}-`) && f.endsWith(".mjs"));
    expect(more).toEqual([]);
    const code = read(file!);
    expect(code).toMatch(confirmed(confirm));
    expect(code.match(refuses)).toHaveLength(1);
    expect(code.match(reset)).toHaveLength(1);
    expect(app).toMatch(confirmed(confirm));
  });

  it("no other page begins a change this way", () => {
    const begins = files.filter(
      (f) => f.endsWith(".mjs") && read(f).includes("IS_REQUEST_RUNNING"),
    );
    expect(begins).toHaveLength(Object.keys(PAGES).length);
    expect(app.match(refuses)).toHaveLength(Object.keys(PAGES).length);
    expect(app.match(reset)).toHaveLength(Object.keys(PAGES).length);
  });
});

it("logging out goes to the sign-in page (medusajs/medusa#17285)", () => {
  const patched =
    /await (?:logoutMutation|mutateAsync)\(void 0\); \/\* patched: medusajs\/medusa#17285/g;
  expect(app.match(patched)).toHaveLength(3); // the shortcut and both menus
});
