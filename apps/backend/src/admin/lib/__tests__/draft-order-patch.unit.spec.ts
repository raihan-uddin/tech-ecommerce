import { readFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Our change to Medusa's draft order pages (`patches/@medusajs__draft-order@*.patch`) is still in
 * the installed copy: after a confirmed or cancelled edit the page may not begin another one
 * (issue 2087). A Medusa upgrade needs a new patch file.
 */
const main = require.resolve("@medusajs/draft-order/admin", {
  paths: [dirname(require.resolve("@medusajs/medusa/package.json"))],
});

it.each([main, main.replace(/\.m?js$/, main.endsWith(".mjs") ? ".js" : ".mjs")])("%s", (file) => {
  const code = readFileSync(file, "utf8");
  const part = (from: string) => code.slice(code.indexOf(`var ${from} = `)).slice(0, 900);

  expect(part("useDraftOrderConfirmEdit")).toMatch(
    /onSuccess: [^\n]*\n\s*CHANGE_ENDED = true;[^\n]*\n\s*queryClient\.invalidateQueries/,
  );
  expect(part("useCancelOrderEdit")).toMatch(
    /CHANGE_ENDED = true;[^\n]*\n\s*await cancelOrderEdit\(/,
  );
  const begins = part("useInitiateOrderEdit");
  expect(begins).toMatch(
    /useEffect\)?\(\(\) => \{\n\s*CHANGE_ENDED = false;[^\n]*\n\s*\}, \[\]\);/,
  );
  expect(begins).toContain("if (CHANGE_ENDED || IS_REQUEST_RUNNING || !preview) return;");
  // The only place that begins an edit.
  expect(code.match(/useDraftOrderBeginEdit\(/g)).toHaveLength(1);
});
