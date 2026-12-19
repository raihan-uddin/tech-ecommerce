import { beforeEach, describe, expect, it, vi } from "vitest";

// Home category tabs loaded on intent (issue 1449): the action serves only the tabs the page
// shows, from the cached rows, and refuses anything else before reading anything.

const state = vi.hoisted(() => ({ reads: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, v?: { category?: string }) =>
    key === "viewAllIn" ? `View all in ${v?.category}` : key,
}));
vi.mock("../src/components/home/HomeTabPanel.tsx", () => ({
  HomeTabPanel: (props: { tab: { id: string } }) => `panel:${props.tab.id}`,
}));
vi.mock("../src/lib/home-tabs.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/home-tabs.ts")>();
  const card = { id: "p1" } as never;
  return {
    ...real,
    homeTabRows: async () => {
      state.reads++;
      return [
        {
          handle: "ip-camera",
          path: "/cctv-camera/ip-camera",
          names: { en: "IP Camera", bn: "আইপি ক্যামেরা" },
          cards: [card],
        },
        { handle: "nvr", path: "/recorder/nvr", names: { en: "NVR" }, cards: [card] },
      ];
    },
  };
});

const { loadHomeTabs } = await import("../src/lib/actions/home-tabs.tsx");
const { categoryTabs } = await import("../src/lib/home-tabs.ts");
type HomeTabRow = import("../src/lib/home-tabs.ts").HomeTabRow;

describe("loadHomeTabs", () => {
  beforeEach(() => {
    state.reads = 0;
  });

  it("serves one tab the page shows; an id the page does not show gets nothing", async () => {
    expect(Object.keys((await loadHomeTabs("en", ["ip-camera"])) ?? {})).toEqual(["ip-camera"]);
    const out = await loadHomeTabs("en", ["drones"]);
    expect(out).toEqual({});
  });

  it.each([
    ["a locale the shop does not have", "fr", ["ip-camera"]],
    ["no ids", "en", []],
    ["not a list", "en", "ip-camera"],
    ["more than one id", "en", ["ip-camera", "nvr"]],
    ["an id that is not a handle", "en", ["../admin"]],
    ["a non-string id", "en", [{ id: 1 }]],
  ])("refuses %s without reading anything", async (_, locale, ids) => {
    expect(await loadHomeTabs(locale, ids)).toBeNull();
    expect(state.reads).toBe(0);
  });
});

describe("categoryTabs", () => {
  const rows: HomeTabRow[] = [
    {
      handle: "ip-camera",
      path: "/cctv-camera/ip-camera",
      names: { en: "IP Camera", bn: "আইপি ক্যামেরা" },
      cards: [],
    },
    { handle: "nvr", path: "/recorder/nvr", names: { en: "NVR" }, cards: [] },
  ];
  it("the name and links of the page's locale; English when a name is missing", () => {
    const tabs = categoryTabs(rows, "bn", (c) => `${c}-এর সব`);
    expect(tabs.map((t) => [t.id, t.label, t.more?.href])).toEqual([
      ["ip-camera", "আইপি ক্যামেরা", "/bn/cctv-camera/ip-camera"],
      ["nvr", "NVR", "/bn/recorder/nvr"],
    ]);
  });
  it("at most five category tabs", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...rows[1]!, handle: `c${i}` }));
    expect(categoryTabs(many, "en", (c) => c)).toHaveLength(5);
  });
});
