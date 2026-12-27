import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { safetyNote } from "../safety";

describe("safetyNote", () => {
  it("names every word found, in both languages", () => {
    const note = safetyNote("Fail-safe lock for fire doors. It opens when the power is cut.")!;
    expect(note.en).toMatch(
      /^This text says: “Fail-safe”, “fire doors”, “opens when the power is cut”\. Never promise/,
    );
    expect(note.bn).toMatch(
      /^এই লেখায় আছে: “Fail-safe”, “fire doors”, “opens when the power is cut”। /,
    );
    expect(safetyNote("এটি ফেইল-সেফ লক")!.bn).toContain("“ফেইল-সেফ”");
  });

  it("says where the words are when the text is edited in Medusa's own form", () => {
    const note = safetyNote("Fire door lock", true)!;
    expect(note.en).toMatch(/^The English product name or description says: “Fire door”\. /);
    expect(note.bn).toMatch(/^পণ্যের ইংরেজি নাম বা বিবরণে আছে: “Fire door”। /);
  });

  it.each([
    "",
    "Ask our team what this lock does when the power is cut",
    "https://cdn.example/fire-door.webp",
    "/fire-door-lock",
    "See /fire-door-lock and https://cdn.example/fail-safe.pdf",
  ])("has nothing to say about %j", (text) => {
    expect(safetyNote(text)).toBeNull();
  });
});

// Safari before 16.4 does not load a file with a lookbehind in it: the whole admin stays blank.
it("the admin and the word list have no lookbehind", () => {
  const admin = join(__dirname, "../..");
  const files = readdirSync(admin, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__"))
    .map((f) => join(admin, f));
  expect(files.length).toBeGreaterThan(50);
  files.push(join(admin, "../../../../packages/clients/src/safety-wording.ts"));
  expect(files.filter((f) => /\(\?<[=!]/.test(readFileSync(f, "utf8")))).toEqual([]);
});
