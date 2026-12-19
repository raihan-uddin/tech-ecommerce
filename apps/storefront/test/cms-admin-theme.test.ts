import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listClients } from "@technova/clients";
import { describe, expect, it } from "vitest";
import { brandDir, loadCmsAdmin, loadSite } from "../src/lib/site-load.ts";
import { cmsAdminTheme } from "../src/payload/admin-theme.ts";

// The CMS admin's look per client (issue 589): the default palette's colours from the tokens
// build, the client's name, logo, icon and favicon. Client ids come from clients/, never named.
const tokens = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../packages/tokens/dist/tokens.json", import.meta.url)),
    "utf8",
  ),
) as { themes: { id: string; colors: Record<"light" | "dark", Record<string, string>> }[] };

const fileOf = (dataUrl: string) =>
  Buffer.from(dataUrl.replace(/^data:image\/svg\+xml;base64,/, ""), "base64").toString("utf8");

describe("CMS admin theme, issue 589", () => {
  it("covers at least two clients", () => {
    expect(listClients().length).toBeGreaterThanOrEqual(2);
  });

  for (const id of listClients()) {
    it(`${id}: colours from the default palette's tokens, light and dark`, () => {
      const site = loadSite(id);
      const { css } = loadCmsAdmin(site);
      const palette = tokens.themes.find((t) => t.id === site.theme)!;
      expect(palette).toBeDefined();
      const [root, dark] = [/:root \{([^}]*)\}/, /html\[data-theme="dark"\] \{([^}]*)\}/].map(
        (re) => re.exec(css)?.[1] ?? "",
      );
      for (const name of ["brand-primary", "brand-on-primary", "focus-ring"]) {
        expect(root).toContain(`--tn-${name}: ${palette.colors.light[name]};`);
        expect(dark).toContain(`--tn-${name}: ${palette.colors.dark[name]};`);
      }
      expect(root).toContain('--font-body: "Inter", "Hind Siliguri"');
      expect(css).toContain(
        ".btn--style-primary:not(.btn--disabled) {--bg-color: var(--tn-brand-primary);",
      );
    });

    it(`${id}: its name, header logo, icon-only logo and favicon`, () => {
      const site = loadSite(id);
      const admin = loadCmsAdmin(site);
      const file = (name: string) => readFileSync(join(brandDir(id), name), "utf8");
      const logo = site.logos.options[site.logo]!;
      const icon = site.logos.options.D;
      expect(admin.name).toBe(site.name);
      expect(fileOf(admin.logo.light)).toBe(file(logo.light.src));
      expect(fileOf(admin.logo.dark)).toBe(file(logo.dark.src));
      expect([admin.logo.width, admin.logo.height]).toEqual([logo.light.width, logo.light.height]);
      expect(fileOf(admin.icon.light)).toBe(file(icon.light.src));
      expect(fileOf(admin.icon.dark)).toBe(file(icon.dark.src));
      expect(fileOf(admin.favicon)).toBe(file(site.logos.favicon));
    });
  }

  it("the Payload config uses it: title, favicon, logo and icon", async () => {
    const theme = cmsAdminTheme()!;
    expect(theme).not.toBeNull();
    const { default: config } = await import("../src/payload.config.ts");
    const { admin } = await config;
    expect(admin.meta.titleSuffix).toBe(`· ${theme.name} CMS`);
    expect(admin.meta.icons).toEqual([{ rel: "icon", type: "image/svg+xml", url: theme.favicon }]);
    expect(admin.components.graphics).toEqual({
      Logo: "./payload/admin/graphics.tsx#Logo",
      Icon: "./payload/admin/graphics.tsx#Icon",
    });
  });

  it("without the build's value (Payload's CLI) the admin keeps Payload's look", () => {
    expect(cmsAdminTheme("")).toBeNull();
  });
});
