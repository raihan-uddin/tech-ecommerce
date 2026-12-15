import { describe, expect, it } from "vitest";
import { effectiveShopByNeed, NEED_TILES_MAX, shopByNeedSchema } from "../src/shop-by-need.ts";
import { defaultSettings, validateSetting } from "../src/settings.ts";
import { listClients, loadClient } from "../src/index.ts";

const tile = (category: string, extra: object = {}) => ({
  category,
  title: { en: `${category} title` },
  ...extra,
});
const fromClient = [tile("from-client")];

describe("shop by need setting (issue 1271)", () => {
  it("accepts the client.json fields; {} (unsaved) and an empty list are valid", () => {
    const ok = shopByNeedSchema.safeParse({
      tiles: [
        tile("ip-camera", {
          title: { en: "Watch from your phone", bn: "ফোনে দেখুন" },
          subtitle: { en: "Live view anywhere", bn: "যেকোনো জায়গা থেকে" },
          icon: "camera",
        }),
      ],
    });
    expect(ok.success).toBe(true);
    expect(validateSetting("shop_by_need", {}).ok).toBe(true);
    expect(validateSetting("shop_by_need", { tiles: [] }).ok).toBe(true);
  });

  it("refuses a bad handle, a missing title, unknown fields and more than 5 tiles", () => {
    expect(validateSetting("shop_by_need", { tiles: [tile("Not A Handle")] }).ok).toBe(false);
    expect(validateSetting("shop_by_need", { tiles: [{ category: "x" }] }).ok).toBe(false);
    expect(validateSetting("shop_by_need", { tiles: [tile("x", { title: { en: " " } })] }).ok).toBe(
      false,
    );
    expect(validateSetting("shop_by_need", { tiles: [tile("x", { photo: "/a.webp" })] }).ok).toBe(
      false,
    );
    expect(validateSetting("shop_by_need", { other: [] }).ok).toBe(false);
    const six = Array.from({ length: NEED_TILES_MAX + 1 }, (_, i) => tile(`c${i}`));
    expect(validateSetting("shop_by_need", { tiles: six }).ok).toBe(false);
  });

  it("every client's built-in tiles pass the setting's schema (the admin starts from them)", () => {
    for (const id of listClients()) {
      const tiles = loadClient(id).home.shopByNeed;
      expect([id, shopByNeedSchema.safeParse({ tiles }).success]).toEqual([id, true]);
    }
  });

  it("is seeded as {} so client.json's tiles show", () => {
    expect(defaultSettings(loadClient(listClients()[0])).shop_by_need).toEqual({});
  });
});

describe("effectiveShopByNeed", () => {
  it("the saved tiles win; without tiles (null, {}) client.json's show", () => {
    const saved = [tile("ups-power")];
    expect(effectiveShopByNeed({ tiles: saved }, fromClient)).toEqual({
      tiles: saved,
      valid: true,
    });
    expect(effectiveShopByNeed(null, fromClient)).toEqual({ tiles: fromClient, valid: true });
    expect(effectiveShopByNeed(undefined, fromClient)).toEqual({ tiles: fromClient, valid: true });
    expect(effectiveShopByNeed({}, fromClient)).toEqual({ tiles: fromClient, valid: true });
  });

  it("a saved empty list hides the section", () => {
    expect(effectiveShopByNeed({ tiles: [] }, fromClient)).toEqual({ tiles: [], valid: true });
  });

  it("an invalid setting falls back to client.json and says so", () => {
    expect(effectiveShopByNeed({ tiles: [{ category: "x" }] }, fromClient)).toEqual({
      tiles: fromClient,
      valid: false,
    });
  });
});
