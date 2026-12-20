import { test } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveAll } from "../src/model.ts";
import { PAYLOAD_ADMIN_TOKENS, payloadAdminCss } from "../src/css.ts";
import { FONT } from "../src/scales.ts";

// Payload admin theme (issue 589): every colour comes from the client's default palette, light
// and dark. Client ids and palettes are read from clients/, never named here.
const clientsDir = fileURLToPath(new URL("../../../clients/", import.meta.url));
const clients = readdirSync(clientsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({
    id: d.name,
    preset: (
      JSON.parse(readFileSync(`${clientsDir}${d.name}/client.json`, "utf8")) as {
        theme: { preset: string };
      }
    ).theme.preset,
  }));
const themes = resolveAll();

/** Declarations of the first rule whose selector is exactly `selector`. */
function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no ${selector} rule`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries(
    body
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

test("there are at least two clients to check", () => {
  assert.ok(clients.length >= 2, clients.map((c) => c.id).join(", "));
});

for (const client of clients) {
  test(`Payload admin CSS of ${client.id} comes from its default palette's tokens`, () => {
    const theme = themes.find((t) => t.id === client.preset);
    assert.ok(theme, `client ${client.id}: palette ${client.preset} not built`);
    const css = payloadAdminCss(theme);
    const light = block(css, ":root");
    const dark = block(css, 'html[data-theme="dark"]');
    for (const name of PAYLOAD_ADMIN_TOKENS) {
      assert.equal(light[`--tn-${name}`], theme.colors.light[name], `${name} light`);
      assert.equal(dark[`--tn-${name}`], theme.colors.dark[name], `${name} dark`);
    }
    // Inter + Hind Siliguri (Bangla and ৳), and the focus ring token.
    assert.equal(light["--font-body"], FONT.sans);
    assert.match(light["--font-body"]!, /"Inter", "Hind Siliguri"/);
    assert.equal(light["--accessibility-outline"], "2px solid var(--tn-focus-ring)");
    // Primary buttons use the brand tokens; no colour is written anywhere else.
    const button = block(css, ".btn--style-primary:not(.btn--disabled)");
    assert.equal(button["--bg-color"], "var(--tn-brand-primary)");
    assert.equal(button["--color"], "var(--tn-brand-on-primary)");
    const hex = css.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
    assert.deepEqual(hex, [
      ...PAYLOAD_ADMIN_TOKENS.map((n) => theme.colors.light[n]),
      ...PAYLOAD_ADMIN_TOKENS.map((n) => theme.colors.dark[n]),
    ]);
  });
}
