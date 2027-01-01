import { describe, expect, it } from "vitest";
import { appCards, categoriesOf, connectorCard, isOn, seoCards } from "../src/lib/apps.ts";

// Issue 576: the Apps screen's cards, from GET /admin/integrations and the SEO Center's reads.
const field = (key: string, value: unknown, secret = false, options: string[] | null = null) => ({
  key,
  value,
  secret,
  options,
  label: key,
  required: false,
  removal: null,
});
const view = (over: Record<string, unknown> = {}) => ({
  slug: "email",
  name: "Transactional email (Brevo)",
  category: "messaging",
  edit_requires: null,
  configured: true,
  fields: [
    field("provider", "brevo", false, ["brevo"]),
    field("api_key", "••••1234", true),
    field("sender_email", "shop@example.com"),
  ],
  last_test_at: "2026-12-30T10:00:00Z",
  last_test_ok: true,
  last_test_message: "Brevo accepted the key for account x@example.com",
  ...over,
});

describe("connector cards", () => {
  it("state from set up, mode and the last test", () => {
    expect(connectorCard(view()).state).toBe("connected");
    expect(connectorCard(view({ last_test_ok: null })).state).toBe("untested");
    expect(connectorCard(view({ last_test_ok: false })).state).toBe("attention");
    expect(connectorCard(view({ configured: false })).state).toBe("off");
    const courier = view({
      slug: "pathao",
      name: "Pathao Courier",
      category: "couriers",
      fields: [field("mode", "off", false, ["off", "sandbox", "live"])],
    });
    expect(connectorCard(courier)).toMatchObject({ state: "off", tested_at: null });
    expect(
      connectorCard({
        ...courier,
        fields: [field("mode", "live", false, ["off", "sandbox", "live"])],
      }).state,
    ).toBe("connected");
  });

  it("never passes on a key, a masked key, a field value or the test message", () => {
    const cards = appCards({
      integrations: { integrations: [view()] },
      indexnow: null,
      feeds: null,
    });
    const text = JSON.stringify(cards);
    for (const secret of [
      "••••",
      "1234",
      "shop@example.com",
      'brevo"',
      "x@example.com",
      "api_key",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(cards[0]!).sort()).toEqual(
      ["category", "id", "line", "name", "state", "tested_at", "where"].sort(),
    );
    expect(cards[0]).toMatchObject({
      id: "email",
      line: "Order and account emails",
      where: "/settings/business",
      tested_at: "2026-12-30T10:00:00Z",
    });
  });
});

describe("SEO helpers and the list", () => {
  it("IndexNow and the feeds only when the role could read them, never the key address", () => {
    expect(seoCards({ indexnow: null, feeds: null })).toEqual([]);
    const cards = seoCards({
      indexnow: { enabled: true, key_url: "https://shop.example/abc.txt" } as { enabled: unknown },
      feeds: { available: false },
    });
    expect(cards.map((c) => [c.id, c.state, c.where])).toEqual([
      ["indexnow", "connected", "/seo"],
      ["feeds", "attention", "/seo"],
    ]);
    expect(JSON.stringify(cards)).not.toContain("abc.txt");
  });

  it("sorted by group, then name; chips only for groups with a card; counts what is on", () => {
    const cards = appCards({
      integrations: {
        integrations: [
          view({ slug: "ga4", name: "Google Analytics 4", category: "analytics" }),
          view({ slug: "redx", name: "RedX", category: "couriers", configured: false }),
          view(),
        ],
      },
      indexnow: { enabled: false },
      feeds: null,
    });
    expect(cards.map((c) => c.id)).toEqual(["redx", "email", "ga4", "indexnow"]);
    expect(categoriesOf(cards)).toEqual(["couriers", "messaging", "analytics"]);
    expect(cards.filter(isOn).map((c) => c.id)).toEqual(["email", "ga4"]);
    expect(appCards({ integrations: null, indexnow: null, feeds: null })).toEqual([]);
    expect(appCards({ integrations: { integrations: "x" }, indexnow: null, feeds: null })).toEqual(
      [],
    );
  });
});
