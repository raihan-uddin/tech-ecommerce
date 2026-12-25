import { readFileSync } from "node:fs";
import path from "node:path";

// Issue 1989: Medusa keeps the old prices for its undo since 2.24.0; before that our patch does
// (patches/@medusajs__core-flows@…). If this fails after an upgrade: the new version has neither.
// The behaviour itself: integration-tests/http/failed-change-keeps-prices.spec.ts.
it("the installed @medusajs/core-flows reads the old prices before it changes them", () => {
  const file = path.join(
    path.dirname(require.resolve("@medusajs/core-flows", { paths: [medusa()] })),
    "pricing/steps/update-price-sets.js",
  );
  const step = readFileSync(file, "utf8");
  const read = step.slice(step.indexOf("const prevData"), step.indexOf("upsertPriceSets("));
  expect(read).toContain('relations: ["prices", "prices.price_rules"]');
});

/** `@medusajs/medusa` brings the core-flows that the server uses. */
function medusa() {
  return path.dirname(require.resolve("@medusajs/medusa/package.json"));
}
