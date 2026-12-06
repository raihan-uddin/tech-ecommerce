import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ClientConfigError,
  defaultClientsDir,
  isEnabled,
  listClients,
  loadClient,
  parseClient,
} from "../src/index.ts";

const minimal = {
  id: "demo",
  displayName: "Demo",
  legalName: "Demo Ltd",
  domains: ["demo.test"],
  theme: { preset: "demo" },
  seed: {
    contact: { phone: "0000", address: { street: "1 Road", locality: "Dhaka", country: "BD" } },
    showrooms: [
      { name: "Showroom", address: { street: "1 Road", locality: "Dhaka", country: "BD" } },
    ],
  },
};

function tempClients(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "clients-"));
  for (const [id, body] of Object.entries(files)) {
    mkdirSync(join(dir, id));
    writeFileSync(
      join(dir, id, "client.json"),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  return dir;
}

describe("repo clients", () => {
  it("every client in clients/ validates", () => {
    const ids = listClients();
    expect(ids.length).toBeGreaterThanOrEqual(2);
    for (const id of ids) expect(loadClient(id).id).toBe(id);
  });

  it("every client's logo option exists in its brand/logos.json", () => {
    for (const id of listClients()) {
      const manifest = JSON.parse(
        readFileSync(join(defaultClientsDir, id, "brand", "logos.json"), "utf8"),
      ) as { options: Record<string, unknown> };
      expect(Object.keys(manifest.options), id).toContain(loadClient(id).theme.logo);
    }
  });
});

describe("schema defaults", () => {
  it("fills defaults for optional fields", () => {
    const c = parseClient(minimal);
    expect(c.locales).toEqual(["en", "bn"]);
    expect(c.currency).toBe("BDT");
    expect(c.theme.appearance).toBe("light");
    expect(c.theme.logo).toBe("A");
    expect(c.seed.showrooms[0]?.pickup).toBe(true);
    expect(c.seed.tax).toEqual({ vatRatePct: 0, pricesIncludeTax: true });
    expect(c.seed.delivery).toEqual({ insideDhaka: 60, outsideDhaka: 120 });
    expect(c.features).toEqual({
      installation: false,
      packageBuilder: false,
      onlinePayments: false,
      courierApi: false,
      darkMode: false,
      bangla: true,
      emi: false,
      quantityPrices: false,
      dealerMode: false,
      smsOtp: false,
    });
  });

  it("reads feature flags", () => {
    const c = parseClient({ ...minimal, features: { installation: true } });
    expect(isEnabled(c, "installation")).toBe(true);
    expect(isEnabled(c, "bangla")).toBe(true);
    expect(isEnabled(c, "onlinePayments")).toBe(false);
  });

  it("rejects unknown keys and bad values with a readable error", () => {
    expect(() => parseClient({ ...minimal, feature: {} }, "x.json")).toThrow(/Invalid x\.json/);
    expect(() => parseClient({ ...minimal, theme: { preset: "demo", logo: "Z" } })).toThrow(
      /theme\.logo/,
    );
    // The hero variant is a published shop setting (Theme & layout), not client config (issue 1068).
    expect(() => parseClient({ ...minimal, theme: { preset: "demo", hero: "A" } })).toThrow(
      /theme/,
    );
  });
});

describe("loadClient", () => {
  it("selects the client from the CLIENT env var", () => {
    const dir = tempClients({ demo: minimal });
    process.env.CLIENT = "demo";
    try {
      expect(loadClient(undefined, dir).displayName).toBe("Demo");
    } finally {
      delete process.env.CLIENT;
    }
  });

  it("explains a missing, unknown or invalid client", () => {
    const dir = tempClients({ demo: minimal, broken: "{", other: { ...minimal, id: "other" } });
    expect(() => loadClient("", dir)).toThrow(/CLIENT is not set/);
    expect(() => loadClient("nope", dir)).toThrow(/Unknown client "nope"/);
    expect(() => loadClient("broken", dir)).toThrow(/not valid JSON/);
    expect(() => loadClient("nope", dir)).toThrow(ClientConfigError);
    expect(() => loadClient("other", dir)).not.toThrow();
  });

  it("rejects an id that does not match its folder", () => {
    const dir = tempClients({ wrong: minimal });
    expect(() => loadClient("wrong", dir)).toThrow(/folder is "wrong"/);
  });
});
