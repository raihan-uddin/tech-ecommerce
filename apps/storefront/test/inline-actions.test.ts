import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// The values an inline server action captures go to the browser, encrypted with a key that anyone
// who has the image can read (issue 1847, docs/runbooks/rotate-secrets.md). So actions live in
// modules of their own, which capture nothing. The one exception is Payload's layout, as Payload
// writes it: it captures nothing either.
const SRC = path.join(import.meta.dirname, "../src");
const ALLOWED = ["app/(payload)/layout.tsx"];

it("no inline server action besides Payload's own", () => {
  const inline = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    // An inline directive: a statement after a brace or an indent. A module's is its first line.
    .filter((f) =>
      /(^[ \t]+|\{\s*)["']use server["']/m.test(readFileSync(path.join(SRC, f), "utf8")),
    )
    .map((f) => f.split(path.sep).join("/"));
  expect(inline).toEqual(ALLOWED);
});
