import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUILDER_SETTINGS,
  type BuilderSettings,
  type CctvAnswers,
} from "../src/builder.ts";
import { builderSettingsSchema } from "../src/builder-settings.ts";
import {
  cameraMbps,
  daysOn,
  evaluate,
  gbPerDay,
  installBand,
  options,
  poeNeedW,
  quickQuote,
  UNITS_SOLD_MIN,
  type EngineContext,
  type Part,
} from "../src/builder-engine.ts";
import { belowMinMargin, lowestAllowedPrice } from "../src/pricing-guard.ts";

// CCTV Package Builder engine (issues 551, 554, 557, 560; spec §2). The fixture catalogue has
// real-shaped products: the attribute keys and values the import writes, today's taka prices.

const part = (
  id: string,
  title: string,
  price: number | null,
  attributes: Part["attributes"],
  extra: Partial<Part> = {},
): Part => ({
  product_id: `prod_${id}`,
  variant_id: `var_${id}`,
  title,
  path: `/${id}`,
  thumbnail: null,
  sku: id.toUpperCase(),
  brand: "Dahua",
  price,
  stock: "in",
  available: 50,
  attributes,
  ...extra,
});

const analogIn = { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "indoor" };
const analogOut = { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "outdoor" };

const CATALOGUE: Part[] = [
  // HD analog cameras
  part("hac-t1a21", "Dahua HAC-T1A21 2MP HDCVI Dome", 1450, analogIn),
  part("hac-b1a21", "Dahua HAC-B1A21 2MP HDCVI Bullet", 1650, analogOut),
  part("hac-b2a51", "Dahua HAC-B2A51 5MP HDCVI Bullet", 2900, { ...analogOut, resolution_mp: 5 }),
  // Cheaper, but out of stock: never picked.
  part("ds-2ce56d0t", "Hikvision DS-2CE56D0T 2MP Turbo HD Dome", 1300, analogIn, {
    brand: "Hikvision",
    stock: "out",
    available: 0,
  }),
  // IP cameras
  part(
    "ds-2cd1121",
    "Hikvision DS-2CD1121 2MP IP Dome",
    3200,
    { signal: "ip", resolution_mp: 2, indoor_outdoor: "indoor" },
    { brand: "Hikvision" },
  ),
  part(
    "ds-2cd1043",
    "Hikvision DS-2CD1043 4MP IP Bullet",
    4500,
    { signal: "ip", resolution_mp: 4, indoor_outdoor: "outdoor" },
    { brand: "Hikvision" },
  ),
  // Recorders
  part("xvr1b04", "Dahua DH-XVR1B04-I 4-Channel XVR", 3300, {
    signal: "hd_analog",
    channels: 4,
    hdd_bays: 1,
    max_hdd_tb: 6,
  }),
  part("xvr1b08", "Dahua DH-XVR1B08-I 8-Channel XVR", 4000, {
    signal: "hd_analog",
    channels: 8,
    hdd_bays: 1,
    max_hdd_tb: 10,
  }),
  part("xvr5108hs", "Dahua DH-XVR5108HS 8-Channel Hybrid XVR", 6500, {
    signal: "hybrid",
    channels: 8,
    hdd_bays: 1,
    max_hdd_tb: 10,
  }),
  // No max_hdd_tb: the disk rule cannot be checked, so it is never offered.
  part("xvr-unknown", "Dahua DH-XVR1A04 4-Channel XVR", 2800, {
    signal: "hd_analog",
    channels: 4,
    hdd_bays: 1,
  }),
  part(
    "nvr7104",
    "Hikvision DS-7104NI-Q1/4P 4-Channel PoE NVR",
    7000,
    { signal: "ip", channels: 4, poe_ports: 4, poe_budget_w: 36, hdd_bays: 1, max_hdd_tb: 8 },
    { brand: "Hikvision" },
  ),
  part(
    "nvr7608",
    "Hikvision DS-7608NI-Q1 8-Channel NVR",
    6500,
    { signal: "ip", channels: 8, hdd_bays: 1, max_hdd_tb: 10 },
    { brand: "Hikvision" },
  ),
  // Disks
  part("hdd-1tb", "Seagate SkyHawk 1TB", 3500, { storage_tb: 1 }, { brand: "Seagate" }),
  part("hdd-2tb", "Seagate SkyHawk 2TB", 5200, { storage_tb: 2 }, { brand: "Seagate" }),
  part("hdd-4tb", "Seagate SkyHawk 4TB", 8900, { storage_tb: 4 }, { brand: "Seagate" }),
  part("hdd-8tb", "Seagate SkyHawk 8TB", 18000, { storage_tb: 8 }, { brand: "Seagate" }),
  // PoE switches
  part(
    "poe4",
    "TP-Link TL-SF1005P 4-Port PoE Switch",
    2600,
    { poe_ports: 4, poe_budget_w: 30 },
    { brand: "TP-Link" },
  ),
  part(
    "poe8",
    "TP-Link TL-SG1210P 8-Port PoE Switch",
    4800,
    { poe_ports: 8, poe_budget_w: 120 },
    { brand: "TP-Link" },
  ),
  // Accessories (chosen in settings)
  part("balun", "Video Balun (one)", 150, {}, { brand: null }),
  part("adapter", "12V 1A Power Adapter", 250, {}, { brand: null }),
  part("cat6", "Cat6 UTP Cable (per metre)", 35, {}, { brand: null, available: 1000 }),
  part("coax", "RG59 Coaxial Cable (per metre)", 25, {}, { brand: null, available: 1000 }),
  part("conduit", "PVC Conduit 20 mm (per metre)", 20, {}, { brand: null, available: 1000 }),
];

const SETTINGS: BuilderSettings = {
  ...DEFAULT_BUILDER_SETTINGS,
  accessories: {
    balun: "var_balun",
    power_adapter_12v: "var_adapter",
    cat6_per_m: "var_cat6",
    coax_per_m: "var_coax",
    conduit_per_m: "var_conduit",
    rack: null,
    monitor: null,
  },
};
const ctx = (over: Partial<EngineContext> = {}): EngineContext => ({
  settings: SETTINGS,
  installs: true,
  min_margin_pct: 8,
  now: "2026-12-15T10:00:00.000Z",
  ...over,
});
const home = (indoor: number, outdoor = 0, extra: Partial<CctvAnswers> = {}): CctvAnswers => ({
  place: "home",
  cameras: { indoor, outdoor },
  ...extra,
});
const line = (r: ReturnType<typeof evaluate>, role: string) =>
  r.lines.filter((l) => l.role === role);
const ids = (r: ReturnType<typeof evaluate>, role: string) =>
  line(r, role).map((l) => `${l.variant_id}×${l.quantity}`);
const check = (r: ReturnType<typeof evaluate>, id: string) => r.checks.find((c) => c.id === id);

describe("analog only (spec §2.3; the Figma sample)", () => {
  it("4 analog cameras: the smallest XVR, then 'every channel used' with the 8-channel at +৳700", () => {
    const r = evaluate({ answers: home(4) }, CATALOGUE, ctx());
    expect(r.status).toBe("ok");
    expect(ids(r, "camera")).toEqual(["var_hac-t1a21×4"]);
    expect(ids(r, "recorder")).toEqual(["var_xvr1b04×1"]);
    const full = check(r, "channels_full")!;
    expect(full.level).toBe("warn");
    expect(full.fix).toMatchObject({ variant_id: "var_xvr1b08", price_difference: 700 });
    expect(full.fix!.label.en).toContain("+৳700");
  });

  it("taking that fix reproduces the Figma package: XVR1B08-I, 8 baluns, 4 adapters, 100 m", () => {
    const r = evaluate(
      {
        answers: home(4),
        picks: {
          cameras: [{ variant_id: "var_hac-t1a21", quantity: 4 }],
          recorder: { variant_id: "var_xvr1b08", quantity: 1 },
        },
      },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(ids(r, "recorder")).toEqual(["var_xvr1b08×1"]);
    expect(ids(r, "balun")).toEqual(["var_balun×8"]);
    expect(ids(r, "power_adapter")).toEqual(["var_adapter×4"]);
    expect(ids(r, "cable")).toEqual(["var_cat6×100"]);
    expect(check(r, "channels_full")).toBeUndefined();
  });

  it("cable per camera follows the place (home 25 m, factory 50 m) and 'change length' wins (#554)", () => {
    const at = (place: CctvAnswers["place"], extra: Partial<CctvAnswers> = {}) =>
      ids(evaluate({ answers: { ...home(4), place, ...extra } }, CATALOGUE, ctx()), "cable");
    expect(at("home")).toEqual(["var_cat6×100"]);
    expect(at("factory")).toEqual(["var_cat6×200"]);
    expect(at("home", { cable_m_per_camera: 40 })).toEqual(["var_cat6×160"]);
  });

  it("coax instead of Cat6: no baluns, coax cable", () => {
    const r = evaluate({ answers: home(2, 0, { analog_cable: "coax" }) }, CATALOGUE, ctx());
    expect(line(r, "balun")).toHaveLength(0);
    expect(ids(r, "cable")).toEqual(["var_coax×50"]);
    expect(ids(r, "power_adapter")).toEqual(["var_adapter×2"]);
  });

  it("indoor and outdoor cameras: one line each, the outdoor model for outside", () => {
    const r = evaluate({ answers: home(2, 2) }, CATALOGUE, ctx());
    expect(ids(r, "camera")).toEqual(["var_hac-t1a21×2", "var_hac-b1a21×2"]);
  });

  it("no balun or adapter product set: warnings, never a guessed part", () => {
    const settings = {
      ...SETTINGS,
      accessories: { ...SETTINGS.accessories, balun: null, power_adapter_12v: null },
    };
    const r = evaluate({ answers: home(4) }, CATALOGUE, ctx({ settings }));
    expect(check(r, "balun")!.level).toBe("warn");
    expect(check(r, "power")!.level).toBe("warn");
    expect(line(r, "balun")).toHaveLength(0);
  });
});

describe("IP only", () => {
  it("4 IP cameras: the PoE NVR powers them (34 W of 36 W), no switch", () => {
    const r = evaluate({ answers: home(4, 0, { system: "ip" }) }, CATALOGUE, ctx());
    expect(r.status).toBe("ok");
    expect(ids(r, "recorder")).toEqual(["var_nvr7104×1"]);
    expect(line(r, "poe_switch")).toHaveLength(0);
    expect(ids(r, "cable")).toEqual(["var_cat6×100"]);
    expect(line(r, "balun")).toHaveLength(0);
  });

  it("6 IP cameras: an 8-channel NVR without PoE gets the PoE switch that fits", () => {
    const r = evaluate({ answers: home(6, 0, { system: "ip" }) }, CATALOGUE, ctx());
    expect(ids(r, "recorder")).toEqual(["var_nvr7608×1"]);
    expect(ids(r, "poe_switch")).toEqual(["var_poe8×1"]);
    expect(check(r, "poe_budget")!.level).toBe("ok");
  });

  // The import writes a camera that takes PoE or 12 V as "12v/poe"; the store holds a list.
  it.each([["12v/poe"], [["12v", "poe"]]])(
    "cabled IP cameras with power %j are on PoE like any other, with no 12 V adapter",
    (power) => {
      const dual = CATALOGUE.map((p) =>
        p.attributes.signal === "ip" && p.attributes.resolution_mp
          ? { ...p, attributes: { ...p.attributes, power: power as never } }
          : p,
      );
      const r = evaluate({ answers: home(6, 0, { system: "ip" }) }, dual, ctx());
      expect(ids(r, "poe_switch")).toEqual(["var_poe8×1"]);
      expect(check(r, "poe_budget")!.level).toBe("ok");
      expect(line(r, "power_adapter")).toHaveLength(0);
    },
  );

  it("removing a required PoE switch (None) on a recorder without PoE ports is a blocking check with the fix (#591)", () => {
    const r = evaluate(
      {
        answers: home(6, 0, { system: "ip" }),
        picks: { recorder: { variant_id: "var_nvr7608", quantity: 1 }, poe_switch: null },
      },
      CATALOGUE,
      ctx(),
    );
    expect(ids(r, "poe_switch")).toEqual([]);
    expect(r.status).toBe("blocked");
    const c = check(r, "poe_ports")!;
    expect(c.level).toBe("block");
    expect(c.fix).toMatchObject({ role: "poe_switch" });
  });

  it("PoE over budget: the customer's 30 W switch for 4 cameras is blocked, with the fix", () => {
    const r = evaluate(
      {
        answers: home(4, 0, { system: "ip" }),
        picks: {
          recorder: { variant_id: "var_nvr7608", quantity: 1 },
          poe_switch: { variant_id: "var_poe4", quantity: 1 },
        },
      },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("blocked");
    const budget = check(r, "poe_budget")!;
    expect(budget.level).toBe("block");
    expect(budget.message.en).toContain("34 W");
    expect(budget.fix).toMatchObject({ variant_id: "var_poe8", price_difference: 2200 });
  });
});

describe("mixed (hybrid)", () => {
  it("2 analog + 2 IP cameras need the hybrid XVR, and the IP ones a PoE switch", () => {
    const r = evaluate(
      {
        answers: home(4),
        picks: {
          cameras: [
            { variant_id: "var_hac-t1a21", quantity: 2 },
            { variant_id: "var_ds-2cd1121", quantity: 2 },
          ],
        },
      },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(r.answers.system).toBe("hybrid");
    expect(ids(r, "recorder")).toEqual(["var_xvr5108hs×1"]);
    expect(ids(r, "poe_switch")).toEqual(["var_poe4×1"]);
    expect(ids(r, "balun")).toEqual(["var_balun×4"]);
    expect(ids(r, "power_adapter")).toEqual(["var_adapter×2"]);
  });

  it("an analog-only XVR chosen for mixed cameras is blocked, with the hybrid as the fix", () => {
    const r = evaluate(
      {
        answers: home(2),
        picks: {
          cameras: [
            { variant_id: "var_hac-t1a21", quantity: 1 },
            { variant_id: "var_ds-2cd1121", quantity: 1 },
          ],
          recorder: { variant_id: "var_xvr1b04", quantity: 1 },
        },
      },
      CATALOGUE,
      ctx(),
    );
    const sig = check(r, "recorder_signal")!;
    expect(sig.level).toBe("block");
    expect(sig.fix!.variant_id).toBe("var_xvr5108hs");
  });
});

describe("channels", () => {
  it("8 analog cameras fill the 8-channel XVR: a warning, no bigger size to offer", () => {
    const r = evaluate({ answers: home(8) }, CATALOGUE, ctx());
    expect(ids(r, "recorder")).toEqual(["var_xvr1b08×1"]);
    expect(check(r, "channels_full")).toMatchObject({ level: "warn" });
    expect(check(r, "channels_full")!.fix).toBeUndefined();
  });

  it("9 analog cameras: no recorder fits, so the package is incomplete with request / engineer", () => {
    const r = evaluate({ answers: home(9) }, CATALOGUE, ctx());
    expect(r.status).toBe("incomplete");
    expect(check(r, "missing_part")!.level).toBe("block");
    expect(r.actions).toEqual(["request_product", "ask_engineer"]);
  });

  it("an incomplete result names the missing data: recorders without max_hdd_tb", () => {
    const r = evaluate({ answers: home(9) }, CATALOGUE, ctx());
    const missing = check(r, "missing_part")!;
    expect(missing.missing_data).toEqual([{ key: "max_hdd_tb", products: 1 }]);
    expect(missing.message.en).toContain("1 without max_hdd_tb");
  });

  it("no disk data at all: 'no product has storage_tb'", () => {
    const noDisks = CATALOGUE.filter((p) => p.attributes.storage_tb === undefined);
    const r = evaluate({ answers: home(2) }, noDisks, ctx());
    expect(check(r, "missing_part")!.missing_data).toEqual([{ key: "storage_tb", products: 0 }]);
    expect(check(r, "missing_part")!.message.en).toContain("no product has storage_tb");
  });

  it("outdoor cameras without indoor_outdoor (or a weather rating) are counted as a gap, not guessed", () => {
    const noMount = CATALOGUE.map((p) => {
      const rest = { ...p.attributes };
      delete rest.indoor_outdoor;
      return { ...p, attributes: rest };
    });
    const r = evaluate({ answers: home(0, 2) }, noMount, ctx());
    expect(r.status).toBe("incomplete");
    expect(check(r, "missing_part")!.missing_data).toContainEqual({
      key: "indoor_outdoor",
      products: 6,
    });
  });

  it("indoors any camera goes: a cheaper camera without mount data beats the tagged indoor one (#1377)", () => {
    const cheap = part("uac-t132", "Uniview UAC-T132 2MP Turret", 400, {
      signal: "hd_analog",
      resolution_mp: 2,
    });
    const r = evaluate({ answers: home(2) }, [...CATALOGUE, cheap], ctx());
    expect(r.lines.find((l) => l.role === "camera")).toMatchObject({
      variant_id: "var_uac-t132",
      quantity: 2,
    });
  });

  it("an out-of-stock outdoor camera is never swapped for an indoor-only one (#1377)", () => {
    const rated = part(
      "rated",
      "Untagged IP67 Bullet",
      500,
      {
        signal: "hd_analog",
        resolution_mp: 2,
        ip_rating: "IP65/IP66",
      },
      { stock: "out", available: 0 },
    );
    const r = evaluate(
      { answers: home(0, 2), picks: { cameras: [{ variant_id: "var_rated", quantity: 2 }] } },
      [...CATALOGUE, rated],
      ctx(),
    );
    const to = r.swaps.find((w) => w.role === "camera")?.to.variant_id;
    expect(to).toBeDefined();
    expect(["var_hac-b1a21", "var_hac-b2a51"]).toContain(to);
  });

  it("indoor gaps never ask for mount data (#1377)", () => {
    const r = evaluate({ answers: home(2, 0, { resolution_mp: 12 }) }, CATALOGUE, ctx());
    expect(r.status).toBe("incomplete");
    const gap = check(r, "missing_part")!.missing_data ?? [];
    expect(gap.map((g) => g.key)).not.toContain("indoor_outdoor");
  });

  it("outdoors an untagged camera goes only with an IP66+ rating (#1377)", () => {
    const rated = part("rated", "Untagged IP67 Bullet", 500, {
      signal: "hd_analog",
      resolution_mp: 2,
      ip_rating: "IP67",
    });
    const bare = part("bare", "Untagged Turret", 300, { signal: "hd_analog", resolution_mp: 2 });
    const r = evaluate({ answers: home(0, 2) }, [...CATALOGUE, rated, bare], ctx());
    const cams = r.lines.filter((l) => l.role === "camera");
    expect(cams).toHaveLength(1);
    expect(cams[0]).toMatchObject({ variant_id: "var_rated", quantity: 2 });
  });

  it("a 4-channel recorder picked for 6 cameras is blocked, with the 8-channel as the fix", () => {
    const r = evaluate(
      { answers: home(6), picks: { recorder: { variant_id: "var_xvr1b04", quantity: 1 } } },
      CATALOGUE,
      ctx(),
    );
    expect(check(r, "recorder_channels")).toMatchObject({
      level: "block",
      fix: { variant_id: "var_xvr1b08", price_difference: 700 },
    });
  });

  it("changing the cameras re-runs the checks: the same 4-channel pick fits 4 cameras and blocks 6 (#585)", () => {
    const picks = { recorder: { variant_id: "var_xvr1b04", quantity: 1 } };
    const four = evaluate({ answers: home(4), picks }, CATALOGUE, ctx());
    const six = evaluate({ answers: home(6), picks }, CATALOGUE, ctx());
    expect(check(four, "recorder_channels")?.level).not.toBe("block");
    expect(four.status).not.toBe("blocked");
    expect(check(six, "recorder_channels")?.level).toBe("block");
    expect(six.status).toBe("blocked");
    // A picked camera model changes the lines and the total as well.
    const dearer = evaluate(
      { answers: home(4), picks: { cameras: [{ variant_id: "var_hac-b2a51", quantity: 4 }] } },
      CATALOGUE,
      ctx(),
    );
    expect(ids(dearer, "camera")).toEqual(["var_hac-b2a51×4"]);
    expect(dearer.totals.items).toBeGreaterThan(
      evaluate({ answers: home(4) }, CATALOGUE, ctx()).totals.items,
    );
  });

  it("the camera options list a sold-out camera as disabled with its reason, never as a choice (#585)", () => {
    const list = options("cameras", { answers: home(2) }, CATALOGUE, ctx()).options;
    const out = list.find((o) => o.variant_id === "var_ds-2ce56d0t")!;
    expect(out).toMatchObject({ stock: "out", disabled: true });
    expect(out.disabled_reason?.en).toBe("Out of stock");
    expect(list.filter((o) => !o.disabled).every((o) => o.stock !== "out")).toBe(true);
  });

  it("a recorder without its largest-disk value is never offered", () => {
    const r = options("recorder", { answers: home(2) }, CATALOGUE, ctx());
    expect(r.options.map((o) => o.variant_id)).not.toContain("var_xvr-unknown");
    expect(
      evaluate({ answers: home(2) }, CATALOGUE, ctx()).lines.map((l) => l.variant_id),
    ).not.toContain("var_xvr-unknown");
  });
});

describe("disk", () => {
  it("a disk larger than the recorder takes is blocked, with one that fits", () => {
    const r = evaluate(
      {
        answers: home(4),
        picks: {
          recorder: { variant_id: "var_xvr1b04", quantity: 1 },
          disk: { variant_id: "var_hdd-8tb", quantity: 1 },
        },
      },
      CATALOGUE,
      ctx(),
    );
    const size = check(r, "disk_size")!;
    expect(size.level).toBe("block");
    expect(size.message.en).toContain("6 TB");
    expect(size.fix!.variant_id).not.toBe("var_hdd-8tb");
  });

  it("more disks than bays is blocked", () => {
    const r = evaluate(
      { answers: home(4), picks: { disk: { variant_id: "var_hdd-1tb", quantity: 2 } } },
      CATALOGUE,
      ctx(),
    );
    expect(check(r, "disk_bays")!.level).toBe("block");
  });

  it("the disk options of the 4-channel XVR leave out nothing but say the 8 TB is too large", () => {
    const r = options("disk", { answers: home(4) }, CATALOGUE, ctx());
    const big = r.options.find((o) => o.variant_id === "var_hdd-8tb")!;
    expect(big.disabled).toBe(true);
    expect(big.disabled_reason!.en).toContain("up to 6 TB");
  });
});

describe("surveillance disks (#1352)", () => {
  // The cheap desktop disk and a memory card come first on price and size; the surveillance disks
  // are the only ones offered while the shop has one that fits.
  const desktop = part("hdd-desktop-4tb", "WD 4 TB Hard Disk (desktop)", 7500, {
    storage_tb: 4,
    hdd_surveillance: false,
  });
  const card = part("sd-128", "128 GB memory card", 600, { storage_tb: 0.128 });
  const rated = (id: string, tb: number, price: number) =>
    part(id, `Surveillance ${tb} TB`, price, { storage_tb: tb, hdd_surveillance: true });
  const without = CATALOGUE.filter((p) => !p.variant_id.startsWith("var_hdd-"));

  it("picks a surveillance disk over a cheaper desktop disk of the same size", () => {
    const catalogue = [...without, desktop, card, rated("sv-4tb", 4, 10500)];
    const r = evaluate({ answers: home(4) }, catalogue, ctx());
    expect(ids(r, "disk")).toEqual(["var_sv-4tb×1"]);
    expect(r.storage!.disks.map((d) => d.variant_id)).toEqual(["var_sv-4tb"]);
    expect(r.storage!.disks[0]!.surveillance).toBe(true);
  });

  it("takes the surveillance disk even when it is smaller than a desktop disk that would last", () => {
    const catalogue = [...without, desktop, rated("sv-2tb", 2, 9000)];
    const r = evaluate({ answers: home(4) }, catalogue, ctx());
    expect(ids(r, "disk")).toEqual(["var_sv-2tb×1"]);
  });

  it("with no surveillance disk the desktop disks are offered as before", () => {
    const catalogue = [...without, desktop];
    const r = evaluate({ answers: home(4) }, catalogue, ctx());
    expect(ids(r, "disk")).toEqual(["var_hdd-desktop-4tb×1"]);
    expect(r.storage!.disks[0]!.surveillance).toBeUndefined();
  });

  it("a disk with no value counts as a recorder disk, but is not badged surveillance", () => {
    const unknown = part("hdd-unknown", "Hard Disk 4 TB", 7000, { storage_tb: 4 });
    const catalogue = [...without, unknown, rated("sv-4tb", 4, 10500)];
    const r = evaluate({ answers: home(4) }, catalogue, ctx());
    expect(ids(r, "disk")).toEqual(["var_hdd-unknown×1"]);
    expect(
      r.storage!.disks.find((d) => d.variant_id === "var_hdd-unknown")!.surveillance,
    ).toBeUndefined();
    const o = options("disk", { answers: home(4) }, catalogue, ctx());
    expect(o.options.find((x) => x.variant_id === "var_hdd-unknown")!.disabled).toBe(false);
  });

  it("the Storage step disables the other disks and says why", () => {
    const catalogue = [...without, desktop, card, rated("sv-4tb", 4, 10500)];
    const r = options("disk", { answers: home(4) }, catalogue, ctx());
    const byId = new Map(r.options.map((o) => [o.variant_id, o]));
    expect(byId.get("var_sv-4tb")!.disabled).toBe(false);
    expect(byId.get("var_hdd-desktop-4tb")!.disabled).toBe(true);
    expect(byId.get("var_hdd-desktop-4tb")!.disabled_reason!.en).toBe(
      "A desktop disk: not made for 24/7 recording",
    );
    expect(byId.get("var_sd-128")!.disabled).toBe(true);
    expect(byId.get("var_sd-128")!.disabled_reason!.en).toBe(
      "A memory card: the recorder takes a hard disk",
    );
  });

  it("a surveillance disk the recorder cannot take does not disable the others", () => {
    const catalogue = [...without, desktop, rated("sv-10tb", 10, 34000)];
    const r = options("disk", { answers: home(4) }, catalogue, ctx());
    const desk = r.options.find((o) => o.variant_id === "var_hdd-desktop-4tb")!;
    expect(desk.disabled).toBe(false);
  });
});

describe("storage estimate (spec §2.4)", () => {
  it("2MP = 2 Mbps = 21.6 GB/day; 4 × 2MP on 1 TB ≈ 11 days 24/7, ≈ 34 days on motion", () => {
    expect(gbPerDay(2)).toBeCloseTo(21.6);
    expect(daysOn(1, 4 * gbPerDay(2))).toBe(11);
    const r = evaluate({ answers: home(4, 0, { target_days: 8 }) }, CATALOGUE, ctx());
    expect(r.storage).toMatchObject({
      estimate: true,
      gb_per_day: 86.4,
      disk_tb: 1,
      days_continuous: 11,
      days_motion: 34,
    });
    expect(check(r, "storage_days")!.message.en).toContain("estimate");
  });

  it("the default 30 days picks the smallest disk that lasts with margin, and labels every disk", () => {
    const r = evaluate({ answers: home(4) }, CATALOGUE, ctx());
    // 1 TB 11 d, 2 TB 23 d, 4 TB 46 d: 4 TB is the first "recommended" (≥ 30 × 1.25).
    expect(ids(r, "disk")).toEqual(["var_hdd-4tb×1"]);
    expect(r.storage!.disks.map((d) => [d.storage_tb, d.days, d.label])).toEqual([
      [1, 11, "too_small"],
      [2, 23, "too_small"],
      [4, 46, "recommended"],
    ]);
  });

  it("motion recording needs a smaller disk", () => {
    const r = evaluate({ answers: home(4, 0, { recording: "motion" }) }, CATALOGUE, ctx());
    expect(ids(r, "disk")).toEqual(["var_hdd-2tb×1"]);
  });

  it("changing a bitrate in settings changes the estimate; a model's own bitrate wins", () => {
    const settings = { ...SETTINGS, bitrate_mbps: { ...SETTINGS.bitrate_mbps, "2": 4 } };
    const r = evaluate({ answers: home(4, 0, { target_days: 1 }) }, CATALOGUE, ctx({ settings }));
    expect(r.storage!.gb_per_day).toBe(172.8);
    const cam = CATALOGUE.find((p) => p.variant_id === "var_hac-t1a21")!;
    expect(
      cameraMbps({ ...cam, attributes: { ...cam.attributes, bitrate_mbps_est: 1.5 } }, SETTINGS),
    ).toBe(1.5);
    // 3MP is not in the table: the next larger row (4MP) is used.
    expect(
      cameraMbps({ ...cam, attributes: { ...cam.attributes, resolution_mp: 3 } }, SETTINGS),
    ).toBe(4);
  });

  it("saving a new bitrate through builderSettingsSchema updates the next storage estimate (#557)", () => {
    const req = {
      answers: home(4, 0, { recording: "motion", target_days: 30 }),
      picks: { disk: { variant_id: "var_hdd-1tb", quantity: 1 } },
    };
    const defaultSaved = builderSettingsSchema.parse(DEFAULT_BUILDER_SETTINGS);
    const before = evaluate(req, CATALOGUE, ctx({ settings: defaultSaved }));
    // Owner decision (16 Dec 2026): 1 TB ≈ 34 days on motion at default H.265 2MP = 2 Mbps.
    expect(before.storage).toMatchObject({
      estimate: true,
      gb_per_day: 86.4,
      disk_tb: 1,
      days_continuous: 11,
      days_motion: 34,
    });

    // Admin updates 2MP bitrate from 2 Mbps to 4 Mbps and saves through builderSettingsSchema.
    const updatedSaved = builderSettingsSchema.parse({
      ...defaultSaved,
      bitrate_mbps: { ...defaultSaved.bitrate_mbps, "2": 4 },
    });
    const after = evaluate(req, CATALOGUE, ctx({ settings: updatedSaved }));
    expect(after.storage).toMatchObject({
      estimate: true,
      gb_per_day: 172.8,
      disk_tb: 1,
      days_continuous: 5,
      days_motion: 17,
    });
    expect(after.storage!.days_motion).toBeLessThan(before.storage!.days_motion!);
    // Without a pinned disk, the higher bitrate also bumps the auto-recommended disk from 2 TB to 4 TB.
    const autoBefore = evaluate(
      { answers: home(4, 0, { recording: "motion", target_days: 30 }) },
      CATALOGUE,
      ctx({ settings: defaultSaved }),
    );
    const autoAfter = evaluate(
      { answers: home(4, 0, { recording: "motion", target_days: 30 }) },
      CATALOGUE,
      ctx({ settings: updatedSaved }),
    );
    expect(ids(autoBefore, "disk")).toEqual(["var_hdd-2tb×1"]);
    expect(ids(autoAfter, "disk")).toEqual(["var_hdd-4tb×1"]);
  });
});

describe("stock (spec §2.1)", () => {
  it("the cheaper out-of-stock camera is never picked", () => {
    const r = evaluate({ answers: home(4) }, CATALOGUE, ctx());
    expect(ids(r, "camera")).toEqual(["var_hac-t1a21×4"]);
  });

  it("a picked camera that ran out is swapped, and the swap says why", () => {
    const r = evaluate(
      { answers: home(2), picks: { cameras: [{ variant_id: "var_ds-2ce56d0t", quantity: 2 }] } },
      CATALOGUE,
      ctx(),
    );
    expect(ids(r, "camera")).toEqual(["var_hac-t1a21×2"]);
    expect(r.swaps).toHaveLength(1);
    expect(r.swaps[0]).toMatchObject({
      from: { variant_id: "var_ds-2ce56d0t", price: 1300 },
      to: { variant_id: "var_hac-t1a21", price: 1450 },
    });
    expect(r.swaps[0]!.reason.en).toBe(
      "Hikvision DS-2CE56D0T 2MP Turbo HD Dome (Out of stock): replaced by Dahua HAC-T1A21 2MP HDCVI Dome.",
    );
    expect(r.swaps[0]!.reason.bn).not.toBe("");
  });

  it("not enough units of a camera: the next model with enough is chosen", () => {
    const few = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21" ? { ...p, stock: "low" as const, available: 3 } : p,
    );
    const r = evaluate({ answers: home(4) }, few, ctx());
    expect(ids(r, "camera")).not.toContain("var_hac-t1a21×4");
    expect(r.status).toBe("incomplete"); // no other indoor analog camera in stock
  });

  it("two picks of one camera are merged; together they may not exceed the stock", () => {
    const picks = {
      cameras: [
        { variant_id: "var_hac-t1a21", quantity: 2 },
        { variant_id: "var_hac-t1a21", quantity: 2 },
      ],
    };
    const ok = evaluate({ answers: home(4), picks }, CATALOGUE, ctx());
    expect(ids(ok, "camera")).toEqual(["var_hac-t1a21×4"]);
    expect(ok.status).toBe("ok");

    const three = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21" ? { ...p, stock: "low" as const, available: 3 } : p,
    );
    const r = evaluate({ answers: home(4), picks }, three, ctx());
    expect(r.status).toBe("blocked");
    expect(check(r, "stock")).toMatchObject({
      level: "block",
      message: { en: "Dahua HAC-T1A21 2MP HDCVI Dome: 4 needed. Only 3 left." },
    });
  });

  it("two accessory settings naming one product count together against its stock", () => {
    const settings = {
      ...SETTINGS,
      accessories: {
        ...SETTINGS.accessories,
        balun: "var_adapter",
        power_adapter_12v: "var_adapter",
      },
    };
    const ten = CATALOGUE.map((p) =>
      p.variant_id === "var_adapter" ? { ...p, available: 10 } : p,
    );
    // 4 cameras: 8 "baluns" + 4 adapters = 12 of a product with 10.
    const r = evaluate({ answers: home(4) }, ten, ctx({ settings }));
    expect(r.status).toBe("blocked");
    expect(check(r, "stock")!.message.en).toBe(
      "12V 1A Power Adapter: 12 needed. Not enough in stock for 12.",
    );
  });

  it("exact counts only for 1–3 left (spec §3)", () => {
    const low = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21"
        ? { ...p, stock: "low" as const, available: 2 }
        : p.variant_id === "var_hac-b1a21"
          ? { ...p, available: 10 }
          : p,
    );
    const r = options("cameras", { answers: home(12) }, low, ctx());
    const by = (v: string) => r.options.find((o) => o.variant_id === v)!.disabled_reason!.en;
    expect(by("var_hac-t1a21")).toBe("Only 2 left");
    expect(by("var_hac-b1a21")).toBe("Not enough in stock for 12");
  });

  it("camera options follow the chosen system, drop price on request, carry the brand (#1376)", () => {
    const priceless = part("poa", "Price On Request Dome", null, analogIn);
    const cat = [...CATALOGUE, priceless];
    const ids = (system?: "analog" | "ip" | "hybrid") =>
      options("cameras", { answers: home(2, 0, system ? { system } : {}) }, cat, ctx()).options;
    const analog = ids("analog");
    expect(analog.every((o) => o.attributes.signal === "hd_analog")).toBe(true);
    expect(analog.map((o) => o.variant_id)).not.toContain("var_poa");
    expect(ids().map((o) => o.variant_id)).toEqual(analog.map((o) => o.variant_id));
    expect(ids("ip").every((o) => o.attributes.signal === "ip")).toBe(true);
    const signals = new Set(ids("hybrid").map((o) => o.attributes.signal));
    expect(signals).toEqual(new Set(["hd_analog", "ip"]));
    expect(analog.find((o) => o.variant_id === "var_ds-2ce56d0t")?.brand).toBe("Hikvision");
  });

  it("camera options are ordered by the shopper's priorities, choosable first (#1376)", () => {
    const list = (priorities?: ("budget" | "quality")[]) =>
      options(
        "cameras",
        { answers: home(2, 0, { system: "analog", ...(priorities ? { priorities } : {}) }) },
        CATALOGUE,
        ctx(),
      ).options;
    const cheap = list().filter((o) => !o.disabled);
    expect(cheap.map((o) => o.price)).toEqual(
      [...cheap.map((o) => o.price)].sort((a, b) => a! - b!),
    );
    expect(list(["quality"])[0]!.attributes.resolution_mp).toBe(5);
    const all = list();
    const firstDisabled = all.findIndex((o) => o.disabled);
    expect(firstDisabled === -1 || all.slice(firstDisabled).every((o) => o.disabled)).toBe(true);
  });

  it("options list out-of-stock products as disabled", () => {
    const r = options("cameras", { answers: home(2) }, CATALOGUE, ctx());
    const oos = r.options.find((o) => o.variant_id === "var_ds-2ce56d0t")!;
    expect(oos).toMatchObject({ disabled: true, disabled_reason: { en: "Out of stock" } });
  });
});

describe("installation (spec §7.1, plan decision 1)", () => {
  it("bands: up to ৳15k → ৳1,500; ৳15–30k → ৳2,000; above ৳1.2 lakh → site survey", () => {
    expect(installBand(15000, SETTINGS)).toBe(1500);
    expect(installBand(15001, SETTINGS)).toBe(2000);
    expect(installBand(60000, SETTINGS)).toBe(3500);
    expect(installBand(120000, SETTINGS)).toBe(6000);
    expect(installBand(120001, SETTINGS)).toBeNull();
  });

  it("a shop that does not install shows none; 'I'll install myself' shows none", () => {
    expect(
      evaluate({ answers: home(2) }, CATALOGUE, ctx({ installs: false })).installation.mode,
    ).toBe("off");
    const self = evaluate(
      { answers: home(2, 0, { installation: { choice: "self" } }) },
      CATALOGUE,
      ctx(),
    );
    expect(self.installation).toMatchObject({ mode: "self", amount: null });
    expect(self.totals.total).toBe(self.totals.items);
  });

  it("outside Dhaka is quoted separately; cameras above 15 ft and conduit are added", () => {
    const settings = {
      ...SETTINGS,
      installation: { ...SETTINGS.installation, above_15ft_per_camera: 300 },
    };
    const r = evaluate(
      {
        answers: home(4, 0, {
          installation: {
            choice: "install",
            outside_dhaka: true,
            cameras_above_15ft: 2,
            conduit_m: 10,
          },
        }),
      },
      CATALOGUE,
      ctx({ settings }),
    );
    expect(check(r, "outside_dhaka")!.level).toBe("warn");
    expect(r.installation.quoted_separately).toHaveLength(1);
    expect(ids(r, "conduit")).toEqual(["var_conduit×10"]);
    expect(r.installation.extras).toEqual([{ label: expect.any(Object), amount: 600 }]);
    expect(r.installation.amount).toBe(installBand(r.totals.items, settings)! + 600);
  });

  it("a package above the top band gets a site survey, not a price", () => {
    const pricey = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21" ? { ...p, price: 40000 } : p,
    );
    const r = evaluate({ answers: home(4) }, pricey, ctx());
    expect(r.installation).toMatchObject({ mode: "survey", amount: null });
    // Surveys are off by default: nothing promised, no survey button.
    expect(r.survey).toEqual({ mode: "off", fee: null });
    expect(r.actions).toEqual([]);
  });
});

describe("margin guard (#560)", () => {
  const withCost = (variant: string, cost: number) =>
    CATALOGUE.map((p) => (p.variant_id === variant ? { ...p, cost } : p));

  it("a package priced below cost + the minimum margin is blocked, with an engineer offered", () => {
    // The XVR sells at ৳3,300; a cost of ৳3,200 with 8% margin needs ৳3,479.
    const r = evaluate({ answers: home(4) }, withCost("var_xvr1b04", 3200), ctx());
    expect(r.checks.filter((c) => c.id === "margin").map((c) => c.level)).toEqual(["block"]);
    expect(r.status).toBe("blocked");
    expect(r.actions).toEqual(["ask_engineer"]);
    expect(JSON.stringify(r)).not.toContain("3200");
  });

  it("has the same limit as the price warnings and the promotion check, by the selling price", () => {
    // The XVR sells at ৳3,300. At 8% that allows a cost of ৳3,036 (3,036 / 0.92 = 3,300).
    const blocked = (cost: number, min_margin_pct: number) =>
      !!check(
        evaluate({ answers: home(4) }, withCost("var_xvr1b04", cost), { ...ctx(), min_margin_pct }),
        "margin",
      );
    for (const [cost, pct, tooLow] of [
      [3036, 8, false],
      [3037, 8, true],
      [3300, 0, false],
      [3301, 0, true],
    ] as const) {
      expect(blocked(cost, pct)).toBe(tooLow);
      expect(belowMinMargin(3300, cost, pct)).toBe(tooLow);
      expect(lowestAllowedPrice(cost, pct) > 3300).toBe(tooLow);
    }
  });

  it("parts without a cost: nothing about it in the answer (staff see it in the server log)", () => {
    const none = evaluate({ answers: home(4) }, CATALOGUE, ctx());
    expect(check(none, "margin")).toBeUndefined();
    expect(none.status).toBe("ok");
    const some = evaluate({ answers: home(4) }, withCost("var_xvr1b04", 2000), ctx());
    expect(check(some, "margin")).toBeUndefined();
  });

  it("every part costed with enough margin: no margin check at all", () => {
    const all = CATALOGUE.map((p) => ({
      ...p,
      cost: p.price === null ? null : Math.floor(p.price * 0.5),
    }));
    expect(check(evaluate({ answers: home(4) }, all, ctx()), "margin")).toBeUndefined();
  });
});

describe("quote and price changes (owner, 15 Dec: no price hold)", () => {
  it("the quote says prices and stock are confirmed at order time, in both languages", () => {
    const r = evaluate({ answers: home(2) }, CATALOGUE, ctx());
    expect(r.quote).toEqual({
      priced_at: "2026-12-15T10:00:00.000Z",
      note: {
        en: "Prices and stock are confirmed when you place the order.",
        bn: expect.stringMatching(/\S/),
      },
    });
  });

  it("re-evaluating with the prices the customer saw: a change is a warning with old → new", () => {
    const r = evaluate(
      { answers: home(4), seen_prices: { "var_hac-t1a21": 1400, var_xvr1b04: 3300 } },
      CATALOGUE,
      ctx(),
    );
    const changed = r.checks.filter((c) => c.id === "price_changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      level: "warn",
      price_change: { variant_id: "var_hac-t1a21", from: 1400, to: 1450 },
    });
    expect(changed[0]!.message.en).toContain("৳1,400 → ৳1,450");
    expect(r.status).toBe("ok");
  });
});

describe("installation priced by phone (owner, 16 Dec: setting, no amount)", () => {
  const phone = (extra: Partial<BuilderSettings> = {}) =>
    ctx({
      settings: {
        ...SETTINGS,
        ...extra,
        installation: { ...SETTINGS.installation, pricing: "phone" },
      },
    });
  const bandsResult = (answers = home(4)) => evaluate({ answers }, CATALOGUE, ctx());
  const phoneResult = (answers = home(4), c = phone()) => evaluate({ answers }, CATALOGUE, c);

  it("by price bands is the default and still prices by band", () => {
    expect(SETTINGS.installation.pricing).toBe("bands");
    const r = bandsResult();
    expect(r.installation.mode).toBe("band");
    expect(r.installation.amount).toBe(installBand(r.totals.items, SETTINGS));
    expect(r.totals.total).toBe(r.totals.items + r.installation.amount!);
  });

  it("by phone: no amount, no extras, the total is the parts only", () => {
    const r = phoneResult();
    expect(r.installation).toEqual({
      mode: "phone",
      amount: null,
      extras: [],
      quoted_separately: [],
    });
    expect(r.totals.installation).toBeNull();
    expect(r.totals.total).toBe(r.totals.items);
    expect(r.totals.items).toBe(r.lines.reduce((n, l) => n + l.total, 0));
    // The same parts as by bands: only the installation line differs.
    expect(r.lines.map((l) => l.variant_id)).toEqual(bandsResult().lines.map((l) => l.variant_id));
    expect(r.checks.some((c) => c.id === "installation")).toBe(false);
  });

  it("by phone: height, outside Dhaka and a big package are all confirmed on the call", () => {
    const pricey = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21" ? { ...p, price: 40000 } : p,
    );
    const r = evaluate(
      {
        answers: home(4, 0, {
          installation: { choice: "install", outside_dhaka: true, cameras_above_15ft: 2 },
        }),
      },
      pricey,
      phone({ site_survey: { mode: "free" } }),
    );
    expect(r.installation).toMatchObject({ mode: "phone", amount: null, extras: [] });
    expect(r.installation.quoted_separately).toEqual([]);
    expect(r.checks.some((c) => c.id === "outside_dhaka")).toBe(false);
    expect(r.totals.total).toBe(r.totals.items);
    // No band survey quote above the top band: nothing to offer a survey for.
    expect(r.actions).toEqual([]);
  });

  it("by phone: self-install and a shop that does not install are as before", () => {
    const self = phoneResult(home(2, 0, { installation: { choice: "self" } }));
    expect(self.installation.mode).toBe("self");
    const off = phoneResult(home(2), { ...phone(), installs: false });
    expect(off.installation.mode).toBe("off");
  });

  it("by phone: no survey fee is ever shown, free stays free, off stays off", () => {
    const paid = phone({ site_survey: { mode: "paid", fee: 1500 } });
    expect(phoneResult(home(4), paid).survey).toEqual({ mode: "paid", fee: null });
    expect(phoneResult(home(4), phone({ site_survey: { mode: "free" } })).survey).toEqual({
      mode: "free",
      fee: null,
    });
    expect(phoneResult().survey).toEqual({ mode: "off", fee: null });
    // By bands the fee is still shown.
    const bands = ctx({ settings: { ...SETTINGS, site_survey: { mode: "paid", fee: 1500 } } });
    expect(evaluate({ answers: home(4) }, CATALOGUE, bands).survey).toEqual({
      mode: "paid",
      fee: 1500,
    });
  });

  it("by phone: Quick quote has no installation amount either", () => {
    const r = quickQuote({ place: "home", cameras: 4, mount: "indoor" }, CATALOGUE, phone());
    expect(r.installation.mode).toBe("phone");
    expect(r.totals.total).toBe(r.totals.items);
  });

  it("no builder text in an answer promises a response time (EN or বাংলা)", () => {
    const r = phoneResult(home(4, 0, { installation: { choice: "install", outside_dhaka: true } }));
    const texts = [
      ...r.checks.flatMap((c) => [c.message.en, c.message.bn]),
      r.quote.note.en,
      r.quote.note.bn,
    ].join(" ");
    expect(texts).not.toMatch(/\b(hours?|minutes?|days? to|within|ঘণ্টা|মিনিটের মধ্যে|২৪)\b/i);
  });
});

describe("site survey setting (owner, 15 Dec: off | free | paid)", () => {
  const pricey = CATALOGUE.map((p) =>
    p.variant_id === "var_hac-t1a21" ? { ...p, price: 40000 } : p,
  );
  const withSurvey = (site_survey: BuilderSettings["site_survey"]) =>
    ctx({ settings: { ...SETTINGS, site_survey } });

  it("free: the survey action above the top band, no fee", () => {
    const r = evaluate({ answers: home(4) }, pricey, withSurvey({ mode: "free" }));
    expect(r.survey).toEqual({ mode: "free", fee: null });
    expect(r.actions).toEqual(["site_survey"]);
  });

  it("paid: the fee is shown with the action", () => {
    const r = evaluate({ answers: home(4) }, pricey, withSurvey({ mode: "paid", fee: 1500 }));
    expect(r.survey).toEqual({ mode: "paid", fee: 1500 });
    expect(r.actions).toEqual(["site_survey"]);
  });

  it("every answer carries the survey offer, also for a small package", () => {
    const r = evaluate({ answers: home(2) }, CATALOGUE, withSurvey({ mode: "free" }));
    expect(r.survey.mode).toBe("free");
    expect(r.actions).toEqual([]);
  });
});

describe("quick quote (P-00)", () => {
  it("home, 4 cameras, indoor: a complete package in one call", () => {
    const r = quickQuote({ place: "home", cameras: 4, mount: "indoor" }, CATALOGUE, ctx());
    expect(r.status).toBe("ok");
    expect(r.lines.map((l) => l.role)).toEqual(
      expect.arrayContaining(["camera", "recorder", "disk", "cable"]),
    );
  });

  it("both: cameras split indoor and outdoor", () => {
    const r = quickQuote({ place: "shop", cameras: 3, mount: "both" }, CATALOGUE, ctx());
    expect(r.answers.cameras).toEqual({ indoor: 1, outdoor: 2 });
  });
});

describe("every package (property check over many answers and picks)", () => {
  const variants = CATALOGUE.map((p) => p.variant_id);
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed % n;
  };
  const results = Array.from({ length: 400 }, () => {
    const indoor = rand(10);
    const outdoor = rand(6);
    const pickAny = () => ({ variant_id: variants[rand(variants.length)]!, quantity: 1 + rand(3) });
    // Duplicates on purpose: one camera model picked twice, and accessories sharing a product.
    const cam = ["var_hac-t1a21", "var_hac-b1a21", "var_ds-2cd1121"][rand(3)]!;
    const req = {
      answers: home(indoor, outdoor, {
        system: (["analog", "ip"] as const)[rand(2)],
        recording: (["continuous", "motion"] as const)[rand(2)],
        installation: {
          choice: (["install", "self"] as const)[rand(2)]!,
          cameras_above_15ft: rand(3),
        },
      }),
      picks: rand(2)
        ? {
            ...(rand(2)
              ? {
                  cameras: [
                    { variant_id: cam, quantity: 1 + rand(4) },
                    { variant_id: cam, quantity: 1 + rand(4) },
                  ],
                }
              : {}),
            recorder: pickAny(),
            disk: pickAny(),
            poe_switch: rand(2) ? pickAny() : undefined,
          }
        : undefined,
    };
    const shared = rand(3) === 0;
    const settings = shared
      ? { ...SETTINGS, accessories: { ...SETTINGS.accessories, balun: "var_adapter" } }
      : SETTINGS;
    // Tight stock so that sums across lines matter.
    const catalogue = CATALOGUE.map((p) =>
      p.variant_id === "var_adapter" || p.variant_id === cam
        ? { ...p, available: 2 + rand(10) }
        : p,
    );
    return { r: evaluate(req, catalogue, ctx({ settings })), catalogue };
  });

  it("never an out-of-stock part; never more of a variant (summed over lines) than available", () => {
    for (const { r, catalogue } of results) {
      const need = new Map<string, number>();
      for (const l of r.lines) {
        const p = catalogue.find((c) => c.variant_id === l.variant_id)!;
        expect(p.stock).not.toBe("out");
        need.set(l.variant_id, (need.get(l.variant_id) ?? 0) + l.quantity);
      }
      for (const [v, n] of need) {
        const p = catalogue.find((c) => c.variant_id === v)!;
        if (n > (p.available ?? Infinity)) {
          // Only in a blocked package, with the stock check saying so.
          expect(r.status).not.toBe("ok");
          expect(r.checks.some((c) => c.id === "stock" && c.level === "block")).toBe(true);
        }
      }
      // One line per variant and role.
      const keys = r.lines.map((l) => `${l.role}:${l.variant_id}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("totals = Σ lines + installation; every line total = quantity × unit price", () => {
    for (const { r } of results) {
      for (const l of r.lines) expect(l.total).toBe(l.quantity * l.unit_price);
      const sum = r.lines.reduce((n, l) => n + l.total, 0);
      expect(r.totals.items).toBe(sum);
      expect(r.totals.total).toBe(sum + (r.installation.amount ?? 0));
    }
  });

  it("every swap has a reason in English and Bangla; a block means not ok", () => {
    for (const { r } of results) {
      for (const s of r.swaps) expect(s.reason.en && s.reason.bn).toBeTruthy();
      if (r.checks.some((c) => c.level === "block")) expect(r.status).not.toBe("ok");
    }
  });

  it("an automatic recorder always takes every camera", () => {
    for (const { r } of results.filter((x) => x.r.status === "ok")) {
      const rec = r.lines.find((l) => l.role === "recorder");
      if (!rec || !rec.auto) continue;
      const p = CATALOGUE.find((c) => c.variant_id === rec.variant_id)!;
      const cams = r.lines.filter((l) => l.role === "camera").reduce((n, l) => n + l.quantity, 0);
      expect(p.attributes.channels as number).toBeGreaterThanOrEqual(cams);
    }
  });

  it("never returns status=ok with an incompatible recorder, PoE budget, or disk limit; short retention always warns (#551)", () => {
    for (const { r } of results) {
      const cams = r.lines.filter((l) => l.role === "camera");
      const camCount = cams.reduce((n, l) => n + l.quantity, 0);
      const ipCount = cams
        .filter(
          (l) => CATALOGUE.find((c) => c.variant_id === l.variant_id)!.attributes.signal === "ip",
        )
        .reduce((n, l) => n + l.quantity, 0);
      const recLine = r.lines.find((l) => l.role === "recorder");
      const rec = recLine ? CATALOGUE.find((c) => c.variant_id === recLine.variant_id)! : null;
      const diskLine = r.lines.find((l) => l.role === "disk");
      const disk = diskLine ? CATALOGUE.find((c) => c.variant_id === diskLine.variant_id)! : null;
      const swLine = r.lines.find((l) => l.role === "poe_switch");
      const sw = swLine ? CATALOGUE.find((c) => c.variant_id === swLine.variant_id)! : null;

      if (r.status === "ok") {
        // 1. Recorder channels must cover all cameras (auto or customer-picked).
        if (rec) {
          expect(rec.attributes.channels as number).toBeGreaterThanOrEqual(camCount);
          const recSig = rec.attributes.signal;
          const hasAnalog = cams.some(
            (l) => CATALOGUE.find((c) => c.variant_id === l.variant_id)!.attributes.signal !== "ip",
          );
          if (ipCount > 0 && hasAnalog) expect(recSig).toBe("hybrid");
          else if (ipCount > 0) expect(recSig === "ip" || recSig === "hybrid").toBe(true);
          else if (hasAnalog) expect(recSig !== "ip").toBe(true);
        }
        // 2. PoE ports and watt budget must cover all IP cameras.
        if (ipCount > 0) {
          const powerSource = sw ?? rec;
          expect(powerSource).not.toBeNull();
          expect(powerSource!.attributes.poe_ports as number).toBeGreaterThanOrEqual(ipCount);
          expect(powerSource!.attributes.poe_budget_w as number).toBeGreaterThanOrEqual(
            poeNeedW(ipCount, SETTINGS),
          );
        }
        // 3. Disk size and quantity must fit the recorder's max_hdd_tb and hdd_bays.
        if (rec && disk && diskLine) {
          expect(disk.attributes.storage_tb as number).toBeLessThanOrEqual(
            rec.attributes.max_hdd_tb as number,
          );
          expect(diskLine.quantity).toBeLessThanOrEqual(rec.attributes.hdd_bays as number);
        }
      }

      // 4. Retention shorter than target_days is allowed by design, but must emit a storage_days warning.
      if (r.storage) {
        const days =
          r.answers.recording === "motion" ? r.storage.days_motion : r.storage.days_continuous;
        if (days !== null) {
          const c = check(r, "storage_days");
          expect(c).toBeDefined();
          expect(c!.level).toBe(days < r.storage.target_days ? "warn" : "ok");
        }
      }
    }
  });

  it("poeNeedW: 4 cameras × 7 W + 20% = 34 W", () => {
    expect(poeNeedW(4, SETTINGS)).toBe(34);
  });
});

describe("builder settings (B15)", async () => {
  const { validateSetting } = await import("../src/settings.ts");
  it("the defaults are valid", () => {
    expect(validateSetting("builder", DEFAULT_BUILDER_SETTINGS).ok).toBe(true);
  });
  it("bands must go up; unknown keys and negative values are refused", () => {
    const bad = (over: object) =>
      validateSetting("builder", { ...DEFAULT_BUILDER_SETTINGS, ...over }).ok;
    expect(
      bad({
        installation: {
          bands: [
            { up_to: 30000, price: 2000 },
            { up_to: 15000, price: 1500 },
          ],
          above_15ft_per_camera: 0,
        },
      }),
    ).toBe(false);
    expect(bad({ poe_watts_per_camera: -1 })).toBe(false);
    expect(bad({ extra: 1 })).toBe(false);
  });
});

describe("Figma fields (PR 1260): split, own recorder, wishes, priorities", () => {
  it("quick quote takes an exact indoor/outdoor split; the old mount form still works", () => {
    const r = quickQuote({ place: "shop", indoor: 1, outdoor: 3 }, CATALOGUE, ctx());
    expect(r.answers.cameras).toEqual({ indoor: 1, outdoor: 3 });
    expect(ids(r, "camera")).toEqual(["var_hac-t1a21×1", "var_hac-b1a21×3"]);
    const old = quickQuote({ place: "shop", cameras: 4, mount: "indoor" }, CATALOGUE, ctx());
    expect(old.answers.cameras).toEqual({ indoor: 4, outdoor: 0 });
  });

  it("has_recorder: cameras and accessories only, no recorder, disk or estimate", () => {
    const r = quickQuote({ place: "home", indoor: 4, has_recorder: true }, CATALOGUE, ctx());
    expect(r.status).toBe("ok");
    expect(line(r, "recorder")).toHaveLength(0);
    expect(line(r, "disk")).toHaveLength(0);
    expect(r.storage).toBeNull();
    expect(ids(r, "balun")).toEqual(["var_balun×8"]);
    // No channel count given: a reminder, not a block.
    expect(check(r, "recorder_channels")).toMatchObject({ level: "warn" });
  });

  it("has_recorder with its channels: checked only then", () => {
    const few = quickQuote(
      { place: "home", indoor: 4, has_recorder: true, recorder_channels: 2 },
      CATALOGUE,
      ctx(),
    );
    expect(check(few, "recorder_channels")).toMatchObject({ level: "block" });
    expect(few.status).toBe("blocked");
    const full = quickQuote(
      { place: "home", indoor: 4, has_recorder: true, recorder_channels: 4 },
      CATALOGUE,
      ctx(),
    );
    expect(check(full, "channels_full")).toMatchObject({ level: "warn" });
    const room = quickQuote(
      { place: "home", indoor: 4, has_recorder: true, recorder_channels: 8 },
      CATALOGUE,
      ctx(),
    );
    expect(check(room, "recorder_channels")).toMatchObject({ level: "ok" });
  });

  it("colour at night: when no camera has the value, said in a check and not applied", () => {
    const r = quickQuote({ place: "home", indoor: 2, colour_at_night: true }, CATALOGUE, ctx());
    expect(r.status).toBe("ok");
    expect(check(r, "preference")).toMatchObject({
      level: "warn",
      missing_data: [{ key: "night_colour", products: 0 }],
    });
    expect(r.answers.colour_at_night).toBe(false);
  });

  it("colour at night with data: only cameras that have it; the rest are never assumed", () => {
    const withNight = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-b2a51"
        ? { ...p, attributes: { ...p.attributes, night_colour: true } }
        : p.variant_id === "var_hac-b1a21"
          ? { ...p, attributes: { ...p.attributes, night_colour: false } }
          : p,
    );
    const out = quickQuote({ place: "home", outdoor: 2, colour_at_night: true }, withNight, ctx());
    expect(ids(out, "camera")).toEqual(["var_hac-b2a51×2"]);
    expect(check(out, "preference")).toBeUndefined();
    // Indoor cameras have no night_colour value: none qualifies, so the package is incomplete.
    const inside = quickQuote(
      { place: "home", indoor: 2, colour_at_night: true },
      withNight,
      ctx(),
    );
    expect(inside.status).toBe("incomplete");
    expect(check(inside, "missing_part")!.missing_data).toContainEqual({
      key: "night_colour",
      products: 4,
    });
  });

  it("audio: the same rule", () => {
    const r = quickQuote({ place: "home", indoor: 2, audio: true }, CATALOGUE, ctx());
    expect(check(r, "preference")!.missing_data).toEqual([{ key: "audio", products: 0 }]);
  });

  it("priorities: quality picks the higher resolution, budget the cheaper", () => {
    const quality = evaluate(
      { answers: home(0, 2, { priorities: ["quality", "budget"] }) },
      CATALOGUE,
      ctx(),
    );
    expect(ids(quality, "camera")).toEqual(["var_hac-b2a51×2"]);
    const budget = evaluate({ answers: home(0, 2, { priorities: ["budget"] }) }, CATALOGUE, ctx());
    expect(ids(budget, "camera")).toEqual(["var_hac-b1a21×2"]);
  });

  it("brand_match: the recorder of the cameras' brand, even when the setting is off", () => {
    const other = part(
      "ds-7104hqhi",
      "Hikvision DS-7104HQHI 4-Channel DVR",
      3000,
      { signal: "hd_analog", channels: 4, hdd_bays: 1, max_hdd_tb: 6 },
      { brand: "Hikvision" },
    );
    const settings = { ...SETTINGS, prefer_same_brand: false };
    const catalogue = [...CATALOGUE, other];
    const cheapest = evaluate({ answers: home(4) }, catalogue, ctx({ settings }));
    expect(ids(cheapest, "recorder")).toEqual(["var_ds-7104hqhi×1"]);
    const matched = evaluate(
      { answers: home(4, 0, { priorities: ["brand_match"] }) },
      catalogue,
      ctx({ settings }),
    );
    expect(ids(matched, "recorder")).toEqual(["var_xvr1b04×1"]);
  });
});

// Ready-made packages (issue 563, hub presets): priced live from the store's prices and stock.
// Each call reads the catalogue it is given, so a changed price or stock is in the next package.
const PRESETS = [
  { place: "home", indoor: 2, outdoor: 2 },
  { place: "shop", indoor: 3, outdoor: 1 },
  { place: "office", indoor: 6, outdoor: 2 },
] as const;

describe("ready-made packages: live prices and stock (#563)", () => {
  const change = (id: string, over: Partial<Part>) =>
    CATALOGUE.map((p) => (p.variant_id === id ? { ...p, ...over } : p));

  it("a price change reaches the package: the camera line, its total and the package total move together", () => {
    for (const preset of PRESETS) {
      const before = quickQuote(preset, CATALOGUE, ctx());
      const cam = before.lines.find((l) => l.role === "camera")!;
      const rise = 250;
      const after = quickQuote(
        preset,
        change(cam.variant_id, { price: cam.unit_price + rise }),
        ctx(),
      );
      const now = after.lines.find((l) => l.variant_id === cam.variant_id)!;
      expect(now.unit_price).toBe(cam.unit_price + rise);
      expect(now.total).toBe(cam.total + rise * cam.quantity);
      expect(after.totals.items).toBe(before.totals.items + rise * cam.quantity);
      // Every total is the sum of its lines (spec §2.2).
      expect(after.totals.items).toBe(after.lines.reduce((n, l) => n + l.total, 0));
    }
  });

  it("a cheaper recorder price lowers the package total by exactly that amount", () => {
    const before = quickQuote(PRESETS[0], CATALOGUE, ctx());
    const rec = before.lines.find((l) => l.role === "recorder")!;
    const after = quickQuote(
      PRESETS[0],
      change(rec.variant_id, { price: rec.unit_price - 300 }),
      ctx(),
    );
    expect(after.totals.items).toBe(before.totals.items - 300);
  });

  it("no preset ever holds a sold-out part, whichever parts are sold out", () => {
    const sold = ["var_hac-t1a21", "var_hac-b1a21", "var_xvr1b04", "var_hdd-1tb"];
    for (const out of sold) {
      const catalogue = change(out, { stock: "out", available: 0 });
      for (const preset of PRESETS) {
        const r = quickQuote(preset, catalogue, ctx());
        // Not vacuous: a preset either has lines or is incomplete (and so not shown).
        expect(r.lines.length > 0 || r.status === "incomplete").toBe(true);
        expect([out, r.lines.map((l) => l.variant_id).includes(out)]).toEqual([out, false]);
      }
    }
  });

  it("when every camera of a kind is sold out the package is incomplete, so the hub shows nothing", () => {
    const catalogue = CATALOGUE.map((p) =>
      p.attributes.indoor_outdoor === "indoor" ? { ...p, stock: "out" as const, available: 0 } : p,
    );
    const r = quickQuote(PRESETS[0], catalogue, ctx());
    expect(r.status).toBe("incomplete");
  });

  it("a part that sells out is swapped for an equivalent in stock, never kept", () => {
    const catalogue = change("var_hac-t1a21", { stock: "out", available: 0 });
    const r = quickQuote({ place: "home", indoor: 4, outdoor: 0 }, catalogue, ctx());
    expect(r.status).toBe("ok");
    expect(
      r.lines.filter((l) => l.role === "camera").every((l) => l.variant_id !== "var_hac-t1a21"),
    ).toBe(true);
  });
});

describe("options: price on request", () => {
  it("a product without a price has price null and no price difference, and is disabled", () => {
    const onRequest = [
      ...CATALOGUE,
      part("xvr-cfp", "Dahua DH-XVR5216 16-Channel XVR", null, {
        signal: "hd_analog",
        channels: 16,
        hdd_bays: 2,
        max_hdd_tb: 16,
      }),
    ];
    const r = options("recorder", { answers: home(4) }, onRequest, ctx());
    const o = r.options.find((x) => x.variant_id === "var_xvr-cfp")!;
    expect(o).toMatchObject({ price: null, price_difference: null, disabled: true });
    expect(o.disabled_reason!.en).toBe("Price on request");
    // Priced options keep a number and come first among the disabled.
    expect(r.options.every((x) => x.price !== null || x.disabled)).toBe(true);
  });
});

describe("Wi-Fi and 4G cameras (#1350): no PoE port or budget, no cable, a 12 V adapter", () => {
  // A Wi-Fi camera cheaper than every cabled IP camera, of the NVRs' brand, and a 4G camera.
  const wifi = part(
    "c6n",
    "Hikvision Wi-Fi Cube 2MP",
    2500,
    { signal: "ip", resolution_mp: 2, indoor_outdoor: "indoor", connection: "wifi" },
    { brand: "Hikvision" },
  );
  const wifiOther = part(
    "ranger2c",
    "Imou Ranger 2C 4MP Wi-Fi",
    2600,
    { signal: "ip", resolution_mp: 4, indoor_outdoor: "indoor", connection: "wifi" },
    { brand: "Imou" },
  );
  const solar4g = part(
    "cell-4g",
    "Imou Cell 4G Solar Camera",
    9000,
    {
      signal: "ip",
      resolution_mp: 3,
      indoor_outdoor: "outdoor",
      connection: "4g",
      power: ["ac"],
    },
    { brand: "Imou" },
  );
  const CAT = [...CATALOGUE, wifi, wifiOther, solar4g];
  const ip = (extra: Partial<CctvAnswers> = {}) => home(2, 1, { system: "ip", ...extra });

  it("the engine never picks a Wi-Fi / 4G camera itself: wired IP packages are as before", () => {
    const before = evaluate({ answers: ip() }, CATALOGUE, ctx());
    const after = evaluate({ answers: ip() }, CAT, ctx());
    expect(after.lines).toEqual(before.lines);
    expect(after.totals).toEqual(before.totals);
    expect(check(after, "wireless")).toBeUndefined();
  });

  it("chosen Wi-Fi cameras take no PoE port or budget and no cable, and get a 12 V adapter each", () => {
    const r = evaluate(
      {
        answers: home(3, 0, { system: "ip" }),
        picks: { cameras: [{ variant_id: "var_c6n", quantity: 3 }] },
      },
      CAT,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(line(r, "poe_switch")).toEqual([]);
    expect(check(r, "poe_ports")).toBeUndefined();
    expect(check(r, "poe_budget")).toBeUndefined();
    expect(line(r, "cable")).toEqual([]);
    expect(ids(r, "power_adapter")).toEqual(["var_adapter×3"]);
    // Same brand as the NVR still proves nothing (cloud-only models): the shop confirms.
    expect(ids(r, "recorder")).toEqual(["var_nvr7104×1"]);
    const w = check(r, "wireless")!;
    expect(w.level).toBe("warn");
    expect(w.message.en).toContain("can be added to Hikvision DS-7104NI-Q1/4P");
    expect(w.message.en).not.toContain("ONVIF");
    expect(w.message.en).toContain("Wi-Fi signal must reach each camera spot");
    expect(w.message.bn).toContain("Wi-Fi সিগন্যাল পৌঁছাতে হবে");
  });

  it("mixed with cabled IP cameras: PoE and cable for the cabled ones only", () => {
    const r = evaluate(
      {
        answers: home(3, 1, { system: "ip" }),
        picks: {
          cameras: [
            { variant_id: "var_c6n", quantity: 3 },
            { variant_id: "var_ds-2cd1043", quantity: 1 },
          ],
          recorder: { variant_id: "var_nvr7608", quantity: 1 },
        },
      },
      CAT,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(check(r, "poe_ports")!.message.en).toBe("1 of 4 PoE ports used.");
    expect(check(r, "poe_budget")!.message.en).toContain(`${poeNeedW(1, SETTINGS)} of`);
    expect(ids(r, "cable")).toEqual([`var_cat6×${SETTINGS.cable_m.home!}`]);
    expect(ids(r, "power_adapter")).toEqual(["var_adapter×3"]);
    // Every Wi-Fi and cabled camera uses a recorder channel.
    expect(check(r, "recorder_channels")!.message.en).toBe("4 of 8 channels used.");
  });

  it("a Wi-Fi camera of another brand: a warning that the NVR must support it", () => {
    const r = evaluate(
      {
        answers: home(2, 0, { system: "ip" }),
        picks: { cameras: [{ variant_id: "var_ranger2c", quantity: 2 }] },
      },
      CAT,
      ctx(),
    );
    const w = check(r, "wireless")!;
    expect(w.level).toBe("warn");
    expect(w.message.en).toContain("ONVIF");
    expect(w.message.bn).toContain("ONVIF");
    expect(w.message.en).toContain("a router or extender may be needed");
  });

  it("4G cameras use no recorder channel or disk; the package says where they record", () => {
    const r = evaluate(
      {
        answers: home(2, 1, { system: "ip" }),
        picks: {
          cameras: [
            { variant_id: "var_ds-2cd1121", quantity: 2 },
            { variant_id: "var_cell-4g", quantity: 1 },
          ],
        },
      },
      CAT,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(check(r, "recorder_channels")!.message.en).toBe("2 of 4 channels used.");
    // Two cabled cameras on the PoE NVR; the 4G camera takes no port.
    expect(check(r, "poe_ports")!.message.en).toMatch(/^The NVR powers 2 cameras/);
    expect(check(r, "wireless")!.message.en).toContain("own memory card or the cloud");
    // Its power is AC (solar kit): no 12 V adapter; no cable for it.
    expect(line(r, "power_adapter")).toEqual([]);
    expect(ids(r, "cable")).toEqual([`var_cat6×${2 * SETTINGS.cable_m.home!}`]);
  });

  it.each([
    [["solar", "battery"], 0],
    ["solar/battery", 0],
    [["battery"], 0],
    [["usb_5v"], 0],
    [["12v", "solar"], 2],
    [[], 2],
  ] as const)("power %j: %i adapters for two 4G cameras", (power, adapters) => {
    const cam = part(
      "solar-4g",
      "Solar 4G Camera",
      8000,
      {
        signal: "ip",
        resolution_mp: 3,
        indoor_outdoor: "outdoor",
        connection: "4g",
        power: power as never,
      },
      { brand: "Imou" },
    );
    const r = evaluate(
      {
        answers: home(0, 2, { system: "ip" }),
        picks: { cameras: [{ variant_id: "var_solar-4g", quantity: 2 }] },
      },
      [...CATALOGUE, cam],
      ctx(),
    );
    expect(line(r, "power_adapter").reduce((n, l) => n + l.quantity, 0)).toBe(adapters);
  });

  it("only 4G cameras: no recorder, no disk, nothing on PoE", () => {
    const r = evaluate(
      {
        answers: home(0, 2, { system: "ip" }),
        picks: { cameras: [{ variant_id: "var_cell-4g", quantity: 2 }] },
      },
      CAT,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(line(r, "recorder")).toEqual([]);
    expect(line(r, "disk")).toEqual([]);
    expect(line(r, "poe_switch")).toEqual([]);
    expect(r.storage).toBeNull();
  });

  it("a sold-out Wi-Fi camera is swapped for another Wi-Fi camera, never a cabled one", () => {
    const soldOut = { ...wifi, stock: "out" as const, available: 0 };
    const r = evaluate(
      {
        answers: home(1, 0, { system: "ip" }),
        picks: { cameras: [{ variant_id: "var_c6n", quantity: 1 }] },
      },
      [...CATALOGUE, soldOut, wifiOther],
      ctx(),
    );
    expect(ids(r, "camera")).toEqual(["var_ranger2c×1"]);
  });

  it("only 4G cameras: the recorder and disk steps offer nothing and say why", () => {
    const req = {
      answers: home(0, 2, { system: "ip" as const }),
      picks: { cameras: [{ variant_id: "var_cell-4g", quantity: 2 }] },
    };
    for (const step of ["recorder", "disk"] as const) {
      const o = options(step, req, CAT, ctx());
      expect(o.options).toEqual([]);
      expect(o.note!.en).toBe(
        "4G cameras record to their own card or the cloud; no recorder needed.",
      );
      expect(o.note!.bn).toBe("4G ক্যামেরা নিজের কার্ড বা ক্লাউডে রেকর্ড করে; রেকর্ডার লাগবে না।");
    }
    // With a cabled camera too, the recorder step lists recorders as usual.
    const mixed = options(
      "recorder",
      {
        answers: home(1, 2, { system: "ip" }),
        picks: {
          cameras: [
            { variant_id: "var_ds-2cd1121", quantity: 1 },
            { variant_id: "var_cell-4g", quantity: 2 },
          ],
        },
      },
      CAT,
      ctx(),
    );
    expect(mixed.options.length).toBeGreaterThan(0);
    expect(mixed.note).toBeUndefined();
  });

  it("recorder options count only the cameras that record to it", () => {
    const o = options(
      "recorder",
      {
        answers: home(4, 1, { system: "ip" }),
        picks: {
          cameras: [
            { variant_id: "var_ds-2cd1121", quantity: 4 },
            { variant_id: "var_cell-4g", quantity: 1 },
          ],
        },
      },
      CAT,
      ctx(),
    );
    expect(o.options.find((x) => x.variant_id === "var_nvr7104")!.disabled).toBe(false);
  });
});

describe("camera groups, mount check and badges (#1344)", () => {
  const cams = (r: ReturnType<typeof evaluate>) =>
    line(r, "camera").map((l) => `${l.variant_id}×${l.quantity}@${l.mount ?? "-"}`);
  const outdoorPick = (variant_id: string, quantity = 2) => ({
    cameras: [{ variant_id, quantity, mount: "outdoor" as const }],
  });

  it("the engine's cameras say their group", () => {
    const r = evaluate({ answers: home(2, 2) }, CATALOGUE, ctx());
    expect(cams(r)).toEqual(["var_hac-t1a21×2@indoor", "var_hac-b1a21×2@outdoor"]);
    expect(check(r, "camera_mount")).toBeUndefined();
  });

  it("a pick for one group keeps the engine's camera for the other", () => {
    const r = evaluate(
      { answers: home(2, 2), picks: outdoorPick("var_hac-b2a51") },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(cams(r)).toEqual(["var_hac-t1a21×2@indoor", "var_hac-b2a51×2@outdoor"]);
    expect(line(r, "camera")[1]!.auto).toBe(false);
  });

  it("one model picked for both groups is one line with no group", () => {
    const picks = {
      cameras: [
        { variant_id: "var_hac-b1a21", quantity: 2, mount: "indoor" as const },
        { variant_id: "var_hac-b1a21", quantity: 2, mount: "outdoor" as const },
      ],
    };
    const r = evaluate({ answers: home(2, 2), picks }, CATALOGUE, ctx());
    expect(cams(r)).toEqual(["var_hac-b1a21×4@-"]);
    expect(line(r, "camera")[0]!.reason).toBeUndefined();
  });

  it("a group's pick must cover that group's count", () => {
    const r = evaluate(
      { answers: home(2, 2), picks: outdoorPick("var_hac-b1a21", 3) },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("blocked");
    expect(check(r, "camera_count")!.message.en).toBe("3 cameras chosen for 2 outdoor places.");
  });

  it("mount check: an indoor camera picked for outdoors warns, naming it (EN and বাংলা)", () => {
    const r = evaluate(
      { answers: home(2, 2), picks: outdoorPick("var_hac-t1a21") },
      CATALOGUE,
      ctx(),
    );
    expect(r.status).toBe("ok");
    const c = check(r, "camera_mount")!;
    expect(c.level).toBe("warn");
    expect(c.message.en).toBe(
      "Dahua HAC-T1A21 2MP HDCVI Dome is not made for outdoors (no outdoor or IP66 rating): choose an outdoor camera for the 2 outdoor spots.",
    );
    expect(c.message.bn).toContain("Dahua HAC-T1A21 2MP HDCVI Dome বাইরের জন্য নয়");
  });

  it("mount check: an untagged IP67 camera outdoors passes; an untagged unrated one warns", () => {
    const rated = part("rated", "Untagged IP67 Bullet", 500, {
      signal: "hd_analog",
      resolution_mp: 2,
      ip_rating: "IP67",
    });
    const bare = part("bare", "Untagged Turret", 300, { signal: "hd_analog", resolution_mp: 2 });
    const catalogue = [...CATALOGUE, rated, bare];
    const run = (id: string) =>
      evaluate({ answers: home(0, 1), picks: outdoorPick(id, 1) }, catalogue, ctx());
    expect(check(run("var_rated"), "camera_mount")).toBeUndefined();
    expect(check(run("var_bare"), "camera_mount")).toMatchObject({ level: "warn" });
  });

  it("mount check: an older one-model pick for every camera warns when it cannot go outside", () => {
    const one = (id: string, answers = home(2, 2)) =>
      evaluate(
        { answers, picks: { cameras: [{ variant_id: id, quantity: 4 }] } },
        CATALOGUE,
        ctx(),
      );
    expect(check(one("var_hac-t1a21"), "camera_mount")).toMatchObject({ level: "warn" });
    expect(check(one("var_hac-b1a21"), "camera_mount")).toBeUndefined();
    // No outdoor spots: nothing to check.
    expect(check(one("var_hac-t1a21", home(4)), "camera_mount")).toBeUndefined();
  });

  it("options list each camera under the groups it suits, priced for that group", () => {
    const r = options("cameras", { answers: home(2, 2) }, CATALOGUE, ctx());
    const by = new Map(r.options.map((o) => [o.variant_id, o]));
    // Indoor-tagged: indoors only; outdoor-tagged: outdoors only.
    expect(Object.keys(by.get("var_hac-t1a21")!.mounts!)).toEqual(["indoor"]);
    expect(Object.keys(by.get("var_hac-b2a51")!.mounts!)).toEqual(["outdoor"]);
    // 2 × 2,900 instead of 2 × 1,650 outdoors.
    expect(by.get("var_hac-b2a51")!.mounts!.outdoor!.price_difference).toBe(2500);
    expect(by.get("var_hac-t1a21")!.mounts!.indoor!.price_difference).toBe(0);
    // Out of stock: listed under its group, disabled with the reason.
    expect(by.get("var_ds-2ce56d0t")!.mounts!.indoor!.disabled_reason!.en).toBe("Out of stock");
    // A group with no cameras is left out.
    const inside = options("cameras", { answers: home(2) }, CATALOGUE, ctx());
    expect(inside.options.every((o) => !o.mounts!.outdoor)).toBe(true);
  });

  it("a group's price difference is its share when one line covers both groups", () => {
    const picks = { cameras: [{ variant_id: "var_hac-b1a21", quantity: 4 }] };
    const r = options("cameras", { answers: home(2, 2), picks }, CATALOGUE, ctx());
    const o = r.options.find((x) => x.variant_id === "var_hac-b2a51")!;
    expect(o.mounts!.outdoor!.price_difference).toBe(2 * 2900 - 2 * 1650);
  });

  it("stock is counted per group: 3 in stock fits a group of 2, not all 4 cameras", () => {
    const few = part("few", "Dahua HAC-HFW 2MP Bullet", 1700, analogOut, { available: 3 });
    const r = options("cameras", { answers: home(2, 2) }, [...CATALOGUE, few], ctx());
    const o = r.options.find((x) => x.variant_id === "var_few")!;
    expect(o.disabled).toBe(true);
    expect(o.mounts!.outdoor!.disabled_reason).toBeUndefined();
  });

  it("stock counts what the other group already holds: 3 in stock, 2 indoors, not offered outdoors", () => {
    const both = { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "both" };
    const x = part("x", "Dahua HAC-HFW1200 2MP Bullet", 1500, both, { available: 3 });
    const picks = { cameras: [{ variant_id: "var_x", quantity: 2, mount: "indoor" as const }] };
    const r = options("cameras", { answers: home(2, 2), picks }, [...CATALOGUE, x], ctx());
    const o = r.options.find((y) => y.variant_id === "var_x")!;
    expect(o.mounts!.indoor!.disabled_reason).toBeUndefined();
    expect(o.mounts!.outdoor!.disabled_reason!.en).toBe("Only 3 left");
    expect(o.mounts!.outdoor!.badge).toBeUndefined();
    // The engine's own outdoor camera is not that model either: no stock block.
    const e = evaluate({ answers: home(2, 2), picks }, [...CATALOGUE, x], ctx());
    expect(e.status).toBe("ok");
    expect(cams(e)).toEqual(["var_x×2@indoor", "var_hac-b1a21×2@outdoor"]);
  });

  it("the engine never gives both groups a model it has too few of", () => {
    const both = { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "both" };
    const x = part("x", "Dahua HAC-HFW1200 2MP Bullet", 1000, both, { available: 3 });
    const r = evaluate({ answers: home(2, 2) }, [...CATALOGUE, x], ctx());
    expect(r.status).toBe("ok");
    expect(cams(r)).toEqual(["var_x×2@indoor", "var_hac-b1a21×2@outdoor"]);
  });

  it("one line for both groups is not counted twice: 4 in stock, 4 cameras on it, still choosable", () => {
    const both = { signal: "hd_analog", resolution_mp: 2, indoor_outdoor: "both" };
    const x = part("x", "Dahua HAC-HFW1200 2MP Bullet", 1500, both, { available: 4 });
    const picks = { cameras: [{ variant_id: "var_x", quantity: 4 }] };
    const r = options("cameras", { answers: home(2, 2), picks }, [...CATALOGUE, x], ctx());
    const o = r.options.find((y) => y.variant_id === "var_x")!;
    expect(o.mounts!.indoor!.disabled_reason).toBeUndefined();
    expect(o.mounts!.outdoor!.disabled_reason).toBeUndefined();
  });

  it("badges: best match is the engine's pick, best value the lowest price per MP, one each", () => {
    const r = options("cameras", { answers: home(2, 2) }, CATALOGUE, ctx());
    const badge = (id: string, m: "indoor" | "outdoor") =>
      r.options.find((o) => o.variant_id === id)!.mounts![m]!.badge;
    expect(badge("var_hac-t1a21", "indoor")).toBe("best_match");
    expect(badge("var_hac-b1a21", "outdoor")).toBe("best_match");
    // 2,900 / 5 MP = 580 per MP against 1,650 / 2 MP = 825.
    expect(badge("var_hac-b2a51", "outdoor")).toBe("best_value");
    // The cheapest outdoor camera is the best match already: no "Lowest price" on another.
    expect(r.options.filter((o) => o.mounts?.outdoor?.badge === "lowest_price")).toEqual([]);
    // Out of stock never gets a badge.
    expect(badge("var_ds-2ce56d0t", "indoor")).toBeUndefined();
  });

  it("badges follow the priorities: quality first makes the 5MP the match, the 2MP the lowest price", () => {
    const answers = home(0, 2, { priorities: ["quality"] });
    const r = options("cameras", { answers }, CATALOGUE, ctx());
    const badge = (id: string) =>
      r.options.find((o) => o.variant_id === id)!.mounts!.outdoor!.badge;
    expect(badge("var_hac-b2a51")).toBe("best_match");
    expect(badge("var_hac-b1a21")).toBe("lowest_price");
  });
});

describe("units sold on the cameras step (#1439)", () => {
  const sold = (units: Record<string, number | null>) =>
    CATALOGUE.map((p) => (p.variant_id in units ? { ...p, units_sold: units[p.variant_id] } : p));
  const unitsOf = (r: ReturnType<typeof options>, id: string) =>
    r.options.find((o) => o.variant_id === id)!.units_sold;

  it("shows the count from the minimum up; below it, zero or unknown is null", () => {
    expect(UNITS_SOLD_MIN).toBe(10);
    const catalogue = sold({
      "var_hac-b2a51": 382,
      "var_hac-b1a21": UNITS_SOLD_MIN,
      "var_hac-t1a21": UNITS_SOLD_MIN - 1,
      "var_ds-2ce56d0t": 0,
    });
    const unknown = part("x", "Dahua HAC-HFW1200 2MP Bullet", 1700, analogOut, {
      units_sold: null,
    });
    const absent = part("y", "Dahua HAC-HDW1200 2MP Dome", 1500, analogIn);
    const r = options("cameras", { answers: home(2, 2) }, [...catalogue, unknown, absent], ctx());
    expect(unitsOf(r, "var_hac-b2a51")).toBe(382);
    expect(unitsOf(r, "var_hac-b1a21")).toBe(10);
    expect(unitsOf(r, "var_hac-t1a21")).toBeNull();
    expect(unitsOf(r, "var_ds-2ce56d0t")).toBeNull();
    expect(unitsOf(r, "var_x")).toBeNull();
    expect(unitsOf(r, "var_y")).toBeNull();
  });

  it("is a cameras-step field only, and never changes the badges", () => {
    const catalogue = sold({ "var_hac-b1a21": 500, var_xvr1b04: 500 });
    const r = options("cameras", { answers: home(2, 2) }, catalogue, ctx());
    expect(r.options.find((o) => o.variant_id === "var_hac-b2a51")!.mounts!.outdoor!.badge).toBe(
      "best_value",
    );
    const rec = options("recorder", { answers: home(2, 2) }, catalogue, ctx());
    expect(rec.options.every((o) => !("units_sold" in o))).toBe(true);
  });
});

describe("suggested system (#1337)", () => {
  it("HD analog when an analog package builds, and it stays when the customer picks IP", () => {
    expect(evaluate({ answers: home(4) }, CATALOGUE, ctx()).suggested_system).toBe("analog");
    const ip = evaluate({ answers: home(2, 0, { system: "ip" }) }, CATALOGUE, ctx());
    expect(ip.answers.system).toBe("ip");
    expect(ip.suggested_system).toBe("analog");
  });

  it("IP when only IP cameras meet the wishes (colour at night)", () => {
    const night = CATALOGUE.map((p) =>
      p.variant_id === "var_ds-2cd1121"
        ? { ...p, attributes: { ...p.attributes, night_colour: true } }
        : p,
    );
    const r = evaluate({ answers: home(2, 0, { colour_at_night: true }) }, night, ctx());
    expect(r.suggested_system).toBe("ip");
  });

  it("quick quote says the system it built", () => {
    expect(quickQuote({ place: "home", indoor: 2, outdoor: 2 }, CATALOGUE, ctx())).toMatchObject({
      status: "ok",
      suggested_system: "analog",
    });
  });
});

describe("storage estimate assumptions (#1339)", () => {
  it("4 × 2MP: says 4 cameras at 2MP, 2 Mbps, motion ×3, and the TB needed", () => {
    const r = evaluate({ answers: home(4, 0, { recording: "motion" }) }, CATALOGUE, ctx());
    expect(r.storage!.assumed).toEqual({
      cameras: 4,
      resolution_mp: 2,
      bitrate_mbps: 2,
      motion_multiplier: 3,
      settings_bitrate: true,
    });
    // 86.4 GB a day × 30 days ÷ 3 on motion ≈ 0.9 TB (the Figma sample).
    expect(r.storage!.need_tb).toBe(0.9);
    const allDay = evaluate({ answers: home(4) }, CATALOGUE, ctx());
    expect(allDay.storage!.need_tb).toBe(2.6);
  });

  it("a camera's own bitrate figure means the codec is not claimed", () => {
    const own = CATALOGUE.map((p) =>
      p.variant_id === "var_hac-t1a21"
        ? { ...p, attributes: { ...p.attributes, bitrate_mbps_est: 3 } }
        : p,
    );
    const r = evaluate({ answers: home(4) }, own, ctx());
    expect(r.storage!.assumed).toMatchObject({ bitrate_mbps: 3, settings_bitrate: false });
  });

  it("mixed resolutions: no single resolution, the average bitrate", () => {
    const picks = {
      cameras: [
        { variant_id: "var_hac-t1a21", quantity: 2 },
        { variant_id: "var_hac-b2a51", quantity: 2 },
      ],
    };
    const r = evaluate({ answers: home(4), picks }, CATALOGUE, ctx());
    expect(r.storage!.assumed.resolution_mp).toBeNull();
    expect(r.storage!.assumed.cameras).toBe(4);
    expect(r.storage!.assumed.bitrate_mbps).toBeGreaterThan(2);
  });
});

describe("suggested options (#1338)", () => {
  it("recorder: the 8-channel is suggested over a full 4-channel, with why and the price", () => {
    const r = options("recorder", { answers: home(4) }, CATALOGUE, ctx());
    const eight = r.options.find((o) => o.variant_id === "var_xvr1b08")!;
    expect(eight.suggested).toBe(true);
    expect(eight.suggested_reason!.en).toBe(
      "Why upgrade? Adding camera 5 later to a 4-channel recorder means buying a new recorder. The 8-channel costs ৳700 more today.",
    );
    expect(eight.suggested_reason!.bn).not.toMatch(/[০-৯]/);
    expect(r.options.filter((o) => o.suggested)).toHaveLength(1);
  });

  it("recorder: still suggested after the customer picks it", () => {
    const picks = { recorder: { variant_id: "var_xvr1b08", quantity: 1 } };
    const r = options("recorder", { answers: home(4), picks }, CATALOGUE, ctx());
    expect(r.options.find((o) => o.variant_id === "var_xvr1b08")!.suggested).toBe(true);
  });

  it("recorder: a cheaper or same-price next size says less or the same, never more", () => {
    const priced = (price: number) =>
      CATALOGUE.map((p) => (p.variant_id === "var_xvr1b08" ? { ...p, price } : p));
    const why = (price: number) =>
      options("recorder", { answers: home(4) }, priced(price), ctx()).options.find(
        (o) => o.variant_id === "var_xvr1b08",
      )!.suggested_reason!;
    expect(why(3000).en).toContain("The 8-channel costs ৳300 less today.");
    expect(why(3000).bn).toContain("আজ ৳300 কম");
    expect(why(3300).en).toContain("The 8-channel costs the same today.");
    expect(why(3300).bn).toContain("আজ একই দাম");
    expect(why(4000).bn).toContain("আজ ৳700 বেশি");
    expect(why(4000).bn).not.toContain("মাত্র");
  });

  it("recorder: nothing suggested when channels are spare", () => {
    const r = options("recorder", { answers: home(3) }, CATALOGUE, ctx());
    expect(r.options.some((o) => o.suggested)).toBe(false);
  });

  it("disk: the first disk recommended for the days asked, no extra reason", () => {
    const r = options("disk", { answers: home(4) }, CATALOGUE, ctx());
    const s = r.options.filter((o) => o.suggested);
    expect(s.map((o) => o.variant_id)).toEqual(["var_hdd-4tb"]);
    expect(s[0]!.suggested_reason).toBeUndefined();
  });
});

describe("add-ons: rack and monitor (#1341)", () => {
  const rack = part("rack4u", "Server Rack 4U", 4800, {}, { brand: null });
  const monitor = part("mon17", "Gigasonic 17 inch Monitor", 3500, {}, { brand: null });
  const offered = ctx({
    settings: {
      ...SETTINGS,
      accessories: { ...SETTINGS.accessories, rack: "var_rack4u", monitor: "var_mon17" },
    },
  });
  const catalogue = [...CATALOGUE, rack, monitor];

  it("offers what staff chose, with price and stock; nothing when none chosen", () => {
    const r = evaluate({ answers: home(4) }, catalogue, offered);
    expect(r.addon_offers).toEqual([
      {
        id: "rack",
        variant_id: "var_rack4u",
        title: "Server Rack 4U",
        price: 4800,
        in_stock: true,
      },
      {
        id: "monitor",
        variant_id: "var_mon17",
        title: "Gigasonic 17 inch Monitor",
        price: 3500,
        in_stock: true,
      },
    ]);
    expect(evaluate({ answers: home(4) }, catalogue, ctx()).addon_offers).toEqual([]);
  });

  it("never added unasked; one line each when asked, in the total", () => {
    const plain = evaluate({ answers: home(4) }, catalogue, offered);
    expect(line(plain, "rack")).toEqual([]);
    const answers = home(4, 0, { addons: ["rack", "monitor"] });
    const asked = evaluate({ answers }, catalogue, offered);
    expect(ids(asked, "rack")).toEqual(["var_rack4u×1"]);
    expect(ids(asked, "monitor")).toEqual(["var_mon17×1"]);
    expect(line(asked, "rack")[0]!.auto).toBe(false);
    expect(asked.totals.items - plain.totals.items).toBe(8300);
    expect(check(asked, "addon")).toBeUndefined();
  });

  it("asked but out of stock: a warning, no line, no substitute", () => {
    const out = [...CATALOGUE, { ...rack, stock: "out" as const, available: 0 }, monitor];
    const r = evaluate({ answers: home(4, 0, { addons: ["rack"] }) }, out, offered);
    expect(line(r, "rack")).toEqual([]);
    expect(r.status).toBe("ok");
    expect(check(r, "addon")).toMatchObject({ level: "warn" });
    expect(check(r, "addon")!.message.en).toContain("server rack");
    expect(r.addon_offers.find((o) => o.id === "rack")!.in_stock).toBe(false);
  });

  it("asked but not offered by the shop: a warning", () => {
    const r = evaluate({ answers: home(4, 0, { addons: ["monitor"] }) }, catalogue, ctx());
    expect(line(r, "monitor")).toEqual([]);
    expect(check(r, "addon")!.message.bn).toContain("মনিটর");
  });

  it("settings saved before add-ons existed read as not offered", () => {
    const old = { ...DEFAULT_BUILDER_SETTINGS.accessories } as Record<string, unknown>;
    delete old.rack;
    delete old.monitor;
    const parsed = builderSettingsSchema.parse({ ...DEFAULT_BUILDER_SETTINGS, accessories: old });
    expect(parsed.accessories).toMatchObject({ rack: null, monitor: null });
  });
});

describe("several PoE switches (issue 1353)", () => {
  const nvr32 = part(
    "nvr32",
    "Hikvision DS-7732NI-K4 32-Channel NVR",
    21000,
    { signal: "ip", channels: 32, hdd_bays: 4, max_hdd_tb: 10 },
    { brand: "Hikvision" },
  );
  const nvr32poe = part(
    "nvr32poe",
    "Hikvision DS-7732NI-K4/16P 32-Channel PoE NVR",
    30000,
    { signal: "ip", channels: 32, poe_ports: 16, poe_budget_w: 200, hdd_bays: 4, max_hdd_tb: 10 },
    { brand: "Hikvision" },
  );
  const sw16 = part("sw16", "Uniview NSW2020-16T 16-Port PoE Switch", 9300, {
    poe_ports: 16,
    poe_budget_w: 250,
  });
  const sw24 = part("sw24", "Uniview NSW2020-24T 24-Port PoE Switch", 14000, {
    poe_ports: 24,
    poe_budget_w: 370,
  });
  const CAT = [...CATALOGUE, nvr32, nvr32poe, sw16, sw24];
  const ip32 = (picks: Parameters<typeof evaluate>[0]["picks"] = {}) => ({
    answers: home(32, 0, { system: "ip" as const }),
    picks: { recorder: { variant_id: "var_nvr32", quantity: 1 }, ...picks },
  });

  it("32 IP cameras: a complete package with 2+ switches whose budgets cover the load", () => {
    const r = evaluate(ip32(), CAT, ctx());
    expect(r.status).toBe("ok");
    const [sw] = line(r, "poe_switch");
    expect(line(r, "poe_switch")).toHaveLength(1);
    expect(sw!.quantity).toBeGreaterThanOrEqual(2);
    // 2 × 16 ports leave 31 (one links the switches): the cheapest set is 3 × 16-port
    // (৳27,900), not 2 × 24-port (৳28,000).
    expect(ids(r, "poe_switch")).toEqual(["var_sw16×3"]);
    expect(sw!.total).toBe(27900);
    expect(sw!.auto).toBe(true);
    const budget = CAT.find((p) => p.variant_id === sw!.variant_id)!.attributes.poe_budget_w;
    expect(sw!.quantity * Number(budget)).toBeGreaterThanOrEqual(poeNeedW(32, SETTINGS));
    expect(check(r, "poe_ports")!.level).toBe("ok");
    expect(check(r, "poe_ports")!.message.en).toBe(
      "32 of 46 free PoE ports used on 3 switches (the first switch's uplink goes to the NVR's LAN port (or the router), each other switch's to a PoE port of the one before (2 ports)).",
    );
    expect(check(r, "poe_budget")!.level).toBe("ok");
    expect(check(r, "poe_budget")!.message.en).toBe(
      `PoE power ${poeNeedW(32, SETTINGS)} of 750 W (with spare) on 3 switches.`,
    );
  });

  it("a PoE NVR takes the cameras its ports power and one switch the rest", () => {
    const r = evaluate(ip32({ recorder: { variant_id: "var_nvr32poe", quantity: 1 } }), CAT, ctx());
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_sw16×1"]);
    expect(check(r, "poe_ports")!.message.en).toBe(
      "The NVR powers 16 cameras; 16 of 16 free PoE ports used on the switch (its uplink goes to the NVR's LAN port (or the router)).",
    );
    expect(check(r, "poe_ports")!.level).toBe("warn");
  });

  it("round trip: the package's own picks give the same package (save, reopen, quote)", () => {
    const first = evaluate(ip32(), CAT, ctx());
    const poe = line(first, "poe_switch")[0]!;
    const again = evaluate(
      ip32({ poe_switch: { variant_id: poe.variant_id, quantity: poe.quantity } }),
      CAT,
      ctx(),
    );
    expect(again.status).toBe("ok");
    expect(ids(again, "poe_switch")).toEqual(ids(first, "poe_switch"));
    expect(again.totals.items).toBe(first.totals.items);
  });

  it("the switch step picks one unit: the engine takes as many as needed", () => {
    const r = evaluate(ip32({ poe_switch: { variant_id: "var_sw24", quantity: 1 } }), CAT, ctx());
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_sw24×2"]);
    expect(line(r, "poe_switch")[0]!.auto).toBe(false);
  });

  it("a switch too small even as a set is blocked, with the cheapest set as the fix", () => {
    const r = evaluate(ip32({ poe_switch: { variant_id: "var_poe8", quantity: 1 } }), CAT, ctx());
    expect(r.status).toBe("blocked");
    const c = check(r, "poe_ports")!;
    expect(c.level).toBe("block");
    expect(c.fix).toMatchObject({ variant_id: "var_sw16", quantity: 3 });
  });

  it("no switch when one is needed: the fix adds the cheapest set", () => {
    const r = evaluate(ip32({ poe_switch: null }), CAT, ctx());
    expect(check(r, "poe_ports")!.fix).toMatchObject({
      variant_id: "var_sw16",
      quantity: 3,
      price_difference: 27900,
    });
  });

  it("the switch step offers each switch as the units the package takes", () => {
    const list = options("poe_switch", ip32(), CAT, ctx()).options;
    const by = (id: string) => list.find((o) => o.variant_id === id)!;
    expect(by("var_sw16")).toMatchObject({ disabled: false, quantity: 3, price_difference: 0 });
    expect(by("var_sw24")).toMatchObject({ disabled: false, quantity: 2, price_difference: 100 });
    expect(by("var_poe8").disabled).toBe(true);
  });

  it("one switch still wins when it powers every camera alone (unchanged)", () => {
    const r = evaluate(
      {
        answers: home(16, 0, { system: "ip" }),
        picks: { recorder: { variant_id: "var_nvr32", quantity: 1 } },
      },
      CAT,
      ctx(),
    );
    expect(ids(r, "poe_switch")).toEqual(["var_sw16×1"]);
    expect(check(r, "poe_ports")!.message.en).toBe("16 of 16 PoE ports used.");
  });

  it("the pick's quantity never keeps extra switches: 4 picked, 2 needed gives ×2", () => {
    // Without the 24-port switch no single switch powers 20 cameras.
    const r = evaluate(
      {
        answers: home(20, 0, { system: "ip" }),
        picks: {
          recorder: { variant_id: "var_nvr32", quantity: 1 },
          poe_switch: { variant_id: "var_sw16", quantity: 4 },
        },
      },
      CAT.filter((p) => p !== sw24),
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_sw16×2"]);
  });

  it("the NVR powers every camera: a picked switch with quantity 3 gives ×1", () => {
    // Only 8-port switches: none powers 16 cameras alone; the 16-port PoE NVR does.
    const r = evaluate(
      {
        answers: home(16, 0, { system: "ip" }),
        picks: {
          recorder: { variant_id: "var_nvr32poe", quantity: 1 },
          poe_switch: { variant_id: "var_poe8", quantity: 3 },
        },
      },
      [...CATALOGUE, nvr32poe],
      ctx(),
    );
    expect(ids(r, "poe_switch")).toEqual(["var_poe8×1"]);
  });

  it("stock covers every unit: 2 of the 16-port left, so 2 × 24-port", () => {
    const r = evaluate(
      ip32(),
      CAT.map((p) => (p === sw16 ? { ...sw16, available: 2 } : p)),
      ctx(),
    );
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_sw24×2"]);
  });

  it("at most 4 switches: 61 IP cameras fit on 4 × 16-port, 62 do not", () => {
    const nvr64 = part("nvr64", "Hikvision DS-9664NI 64-Channel NVR", 60000, {
      signal: "ip",
      channels: 64,
      hdd_bays: 8,
      max_hdd_tb: 10,
    });
    const cam = part(
      "ipcam",
      "Uniview IPC2122 2MP IP Dome",
      3000,
      {
        signal: "ip",
        resolution_mp: 2,
        indoor_outdoor: "indoor",
      },
      { available: 200 },
    );
    const cat = [...CATALOGUE, nvr64, cam, sw16];
    const build = (n: number) =>
      evaluate(
        {
          answers: home(n, 0, { system: "ip" }),
          picks: {
            cameras: [{ variant_id: "var_ipcam", quantity: n }],
            recorder: { variant_id: "var_nvr64", quantity: 1 },
          },
        },
        cat,
        ctx(),
      );
    const fits = build(61);
    expect(ids(fits, "poe_switch")).toEqual(["var_sw16×4"]);
    expect(check(fits, "poe_ports")!.level).toBe("warn");
    const over = build(62);
    expect(over.status).toBe("incomplete");
    expect(check(over, "missing_part")!.message.en).toMatch(/^No PoE switch in stock powers 62/);
  });

  it("more switches than a package takes: a missing part, so an engineer is offered", () => {
    // Only 8-port switches: 4 of them leave 29 ports for 32 cameras.
    const r = evaluate(ip32(), [...CATALOGUE, nvr32], ctx());
    expect(r.status).toBe("incomplete");
    expect(check(r, "missing_part")!.message.en).toMatch(/^No PoE switch in stock powers 32/);
    expect(r.actions).toContain("ask_engineer");
  });
});

describe("quantity tier prices (issue 1510)", () => {
  // 1–9 at ৳1,450, 10+ at ৳1,300 (Medusa min_quantity prices, as the cart charges them).
  const tiered = (p: Part): Part =>
    p.variant_id === "var_hac-t1a21" ? { ...p, tiers: [{ min_quantity: 10, amount: 1300 }] } : p;
  const CAT = CATALOGUE.map(tiered);
  const pick = (n: number) => ({
    answers: home(n),
    picks: { cameras: [{ variant_id: "var_hac-t1a21", quantity: n }] },
  });

  it("12 cameras are priced at the 10+ tier, and the total follows", () => {
    const r = evaluate(pick(12), CAT, ctx());
    const [cam] = line(r, "camera");
    expect(cam).toMatchObject({ quantity: 12, unit_price: 1300, total: 15600 });
    expect(r.totals.items).toBe(evaluate(pick(12), CATALOGUE, ctx()).totals.items - 12 * 150);
  });

  it("below the tier, and a part without tiers, keep the single-unit price", () => {
    expect(line(evaluate(pick(9), CAT, ctx()), "camera")[0]).toMatchObject({
      unit_price: 1450,
      total: 13050,
    });
    // Single-price products: the same package as without tiers.
    expect(evaluate(pick(4), CAT, ctx())).toEqual(evaluate(pick(4), CATALOGUE, ctx()));
  });

  it("lines of one variant merged into one cart line are priced at the merged quantity", () => {
    // 6 indoor + 6 outdoor of one model: two picks, one 12-unit line at the tier.
    const r = evaluate(
      {
        answers: home(6, 6),
        picks: {
          cameras: [
            { variant_id: "var_hac-t1a21", quantity: 6, mount: "indoor" },
            { variant_id: "var_hac-t1a21", quantity: 6, mount: "outdoor" },
          ],
        },
      },
      CAT,
      ctx(),
    );
    expect(line(r, "camera")).toHaveLength(1);
    expect(line(r, "camera")[0]).toMatchObject({ quantity: 12, unit_price: 1300, total: 15600 });
  });

  it("crossing a tier is not a price change: seen ৳1,450, then 12 cameras at ৳1,300", () => {
    const r = evaluate({ ...pick(12), seen_prices: { "var_hac-t1a21": 1450 } }, CAT, ctx());
    expect(line(r, "camera")[0]!.unit_price).toBe(1300);
    expect(check(r, "price_changed")).toBeUndefined();
  });

  it("going back below the tier is not a price change: seen ৳1,300, then 9 cameras", () => {
    const r = evaluate({ ...pick(9), seen_prices: { "var_hac-t1a21": 1300 } }, CAT, ctx());
    expect(line(r, "camera")[0]!.unit_price).toBe(1450);
    expect(check(r, "price_changed")).toBeUndefined();
    // A real change still warns.
    const changed = evaluate({ ...pick(9), seen_prices: { "var_hac-t1a21": 1400 } }, CAT, ctx());
    expect(check(changed, "price_changed")!.price_change).toMatchObject({ from: 1400, to: 1450 });
  });

  it("the cameras step prices each option at the group's quantity", () => {
    const list = options("cameras", pick(12), CAT, ctx()).options;
    const cam = list.find((o) => o.variant_id === "var_hac-t1a21")!;
    expect(cam.price_difference).toBe(0);
  });
});

describe("switch uplinks (issue 1518)", () => {
  const nvr32 = part(
    "nvr32",
    "Hikvision DS-7732NI-K4 32-Channel NVR",
    21000,
    { signal: "ip", channels: 32, hdd_bays: 4, max_hdd_tb: 10 },
    { brand: "Hikvision" },
  );
  const sw16 = (attrs: Part["attributes"] = {}) =>
    part("sw16", "Uniview NSW2020-16T 16-Port PoE Switch", 9300, {
      poe_ports: 16,
      poe_budget_w: 250,
      ...attrs,
    });
  const sw24 = part("sw24", "Uniview NSW2020-24T 24-Port PoE Switch", 14000, {
    poe_ports: 24,
    poe_budget_w: 370,
  });
  const ip32 = (cat: Part[]) =>
    evaluate(
      {
        answers: home(32, 0, { system: "ip" }),
        picks: { recorder: { variant_id: "var_nvr32", quantity: 1 } },
      },
      cat,
      ctx(),
    );

  it("with 2 uplink ports, 32 IP cameras take 2 × 16-port: the next switch is on the second uplink", () => {
    const r = ip32([...CATALOGUE, nvr32, sw16({ uplink_ports: 2 }), sw24]);
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_sw16×2"]);
    expect(check(r, "poe_ports")!.message.en).toBe(
      "32 of 32 free PoE ports used on 2 switches (the first switch's uplink goes to the NVR's LAN port (or the router), each other switch's to the second uplink port of the one before).",
    );
    expect(check(r, "poe_ports")!.message.bn).toContain("দ্বিতীয় আপলিংক পোর্টে");
  });

  it("one uplink, or none in the data: the conservative chain as before (3 × 16-port)", () => {
    expect(ids(ip32([...CATALOGUE, nvr32, sw16({ uplink_ports: 1 }), sw24]), "poe_switch")).toEqual(
      ["var_sw16×3"],
    );
    expect(ids(ip32([...CATALOGUE, nvr32, sw16(), sw24]), "poe_switch")).toEqual(["var_sw16×3"]);
  });

  // 24 × 4MP cameras at the settings' 4 Mbps: 96 Mbps, more than 70% of a 100 Mbps uplink.
  const cams24 = (cat: Part[]) =>
    evaluate(
      {
        answers: home(0, 24, { system: "ip" }),
        picks: {
          cameras: [{ variant_id: "var_ds-2cd1043", quantity: 24 }],
          recorder: { variant_id: "var_nvr32", quantity: 1 },
        },
      },
      cat,
      ctx(),
    );
  const slow = part("slow24", "Giga Link 24-Port PoE Switch (100 Mbps uplink)", 12000, {
    poe_ports: 24,
    poe_budget_w: 370,
    uplink_speed_mbps: 100,
  });
  const fast = part("fast24", "Giga Link 24-Port PoE Switch (gigabit uplink)", 14000, {
    poe_ports: 24,
    poe_budget_w: 370,
    uplink_speed_mbps: 1000,
  });

  it("a gigabit-uplink switch in stock is preferred over a cheaper one whose uplink is too slow", () => {
    const r = cams24([...CATALOGUE, nvr32, slow, fast]);
    expect(ids(r, "poe_switch")).toEqual(["var_fast24×1"]);
    expect(check(r, "uplink")).toBeUndefined();
  });

  it("no faster switch in stock: the slow one, with a warning in EN and বাংলা", () => {
    const r = cams24([...CATALOGUE, nvr32, slow, { ...fast, stock: "out", available: 0 }]);
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_slow24×1"]);
    const c = check(r, "uplink")!;
    expect(c.level).toBe("warn");
    expect(c.message.en).toBe(
      "About 96 Mbps of video goes over the switch's 100 Mbps uplink, more than 70% of it: video may stutter. A switch with a gigabit uplink is better; ask us.",
    );
    expect(c.message.bn).toContain("100 Mbps আপলিংক");
  });

  it("uplink speed unknown, or the video within 70%: no warning, the cheapest as before", () => {
    const { uplink_speed_mbps: _drop, ...unknown } = slow.attributes;
    void _drop;
    const r = cams24([...CATALOGUE, nvr32, { ...slow, attributes: unknown }, fast]);
    expect(ids(r, "poe_switch")).toEqual(["var_slow24×1"]);
    expect(check(r, "uplink")).toBeUndefined();
    // 16 cameras: 64 Mbps, within 70% of 100 Mbps.
    const few = evaluate(
      {
        answers: home(0, 16, { system: "ip" }),
        picks: {
          cameras: [{ variant_id: "var_ds-2cd1043", quantity: 16 }],
          recorder: { variant_id: "var_nvr32", quantity: 1 },
        },
      },
      [...CATALOGUE, nvr32, slow, fast],
      ctx(),
    );
    expect(ids(few, "poe_switch")).toEqual(["var_slow24×1"]);
    expect(check(few, "uplink")).toBeUndefined();
  });
});

describe("switch uplinks: several switches and the warning (issue 1518 review)", () => {
  const nvr64 = (poe: Part["attributes"] = {}) =>
    part("nvr64", "Hikvision DS-9664NI 64-Channel NVR", 60000, {
      signal: "ip",
      channels: 64,
      hdd_bays: 8,
      max_hdd_tb: 10,
      ...poe,
    });
  // Both chain on a second uplink: 3 of either take 48 cameras.
  const slow16 = part("slow16", "Giga Link 16-Port PoE Switch (100 Mbps uplinks)", 8000, {
    poe_ports: 16,
    poe_budget_w: 250,
    uplink_ports: 2,
    uplink_speed_mbps: 100,
  });
  const fast16 = part("fast16", "Giga Link 16-Port PoE Switch (gigabit uplinks)", 9000, {
    poe_ports: 16,
    poe_budget_w: 250,
    uplink_ports: 2,
    uplink_speed_mbps: 1000,
  });
  // 48 × 2MP at the settings' 2 Mbps: 96 Mbps over the first switch's uplink.
  const cams48 = (cat: Part[]) =>
    evaluate(
      {
        answers: home(48, 0, { system: "ip" }),
        picks: {
          cameras: [{ variant_id: "var_ds-2cd1121", quantity: 48 }],
          recorder: { variant_id: "var_nvr64", quantity: 1 },
        },
      },
      cat,
      ctx(),
    );

  it("48 cameras: the gigabit-uplink set (3 ×) over a cheaper 100 Mbps set", () => {
    const r = cams48([...CATALOGUE, nvr64(), slow16, fast16]);
    expect(r.status).toBe("ok");
    expect(ids(r, "poe_switch")).toEqual(["var_fast16×3"]);
    expect(check(r, "uplink")).toBeUndefined();
  });

  it("only 2 gigabit switches in stock: the 100 Mbps set (3 ×), with the warning", () => {
    const r = cams48([...CATALOGUE, nvr64(), slow16, { ...fast16, available: 2 }]);
    expect(ids(r, "poe_switch")).toEqual(["var_slow16×3"]);
    expect(check(r, "uplink")!.message.en).toBe(
      "About 96 Mbps of video goes over the switch's 100 Mbps uplink, more than 70% of it: video may stutter. A switch with a gigabit uplink is better; ask us.",
    );
  });

  it("the NVR's own PoE ports take some cameras: the uplink carries only the rest", () => {
    // 8 on the NVR, 40 on the switches: 80 Mbps, still more than 70 of 100.
    const some = cams48([
      ...CATALOGUE,
      nvr64({ poe_ports: 8, poe_budget_w: 100 }),
      slow16,
      { ...fast16, available: 2 },
    ]);
    expect(ids(some, "poe_switch")).toEqual(["var_slow16×3"]);
    expect(check(some, "uplink")!.message.en).toMatch(/^About 80 Mbps of video goes over/);
    // 16 on the NVR, 32 on the switches: 64 Mbps, within 70%: the cheaper set, no warning.
    const more = cams48([
      ...CATALOGUE,
      nvr64({ poe_ports: 16, poe_budget_w: 200 }),
      slow16,
      fast16,
    ]);
    expect(ids(more, "poe_switch")).toEqual(["var_slow16×2"]);
    expect(check(more, "uplink")).toBeUndefined();
  });

  const heavy = (bitrate: number, speed: number) => {
    const cam = part(
      "heavy",
      "PTZ 4K IP Camera",
      9000,
      { signal: "ip", resolution_mp: 8, indoor_outdoor: "indoor", bitrate_mbps_est: bitrate },
      { available: 100 },
    );
    const sw = part("sw24g", "24-Port PoE Switch", 15000, {
      poe_ports: 24,
      poe_budget_w: 370,
      uplink_speed_mbps: speed,
    });
    return evaluate(
      {
        answers: home(24, 0, { system: "ip" }),
        picks: {
          cameras: [{ variant_id: "var_heavy", quantity: 24 }],
          recorder: { variant_id: "var_nvr64", quantity: 1 },
        },
      },
      [...CATALOGUE, nvr64(), cam, sw],
      ctx(),
    );
  };

  it("already gigabit: the warning asks for a faster (2.5G / 10G) uplink, EN and বাংলা", () => {
    const c = check(heavy(40, 1000), "uplink")!; // 960 Mbps
    expect(c.message.en).toBe(
      "About 960 Mbps of video goes over the switch's 1000 Mbps uplink, more than 70% of it: video may stutter. A switch with a faster uplink (2.5G / 10G) is better; ask us.",
    );
    expect(c.message.bn).toContain("2.5G / 10G");
    expect(c.message.en).not.toContain("gigabit");
  });

  it("the Mbps in the warning is rounded up", () => {
    // 24 × 3.01 = 72.24 Mbps.
    expect(check(heavy(3.01, 100), "uplink")!.message.en).toMatch(/^About 73 Mbps/);
  });
});

// Issue 566: every B15 CCTV setting reaches the engine. One test per setting that had none: two
// values of the setting, the same answers, and the output that must move.
describe("each B15 setting changes the build (#566)", () => {
  const withSettings = (over: Partial<BuilderSettings>) =>
    ctx({ settings: { ...SETTINGS, ...over } });
  const ip4 = { answers: home(4, 0, { system: "ip" }) };

  it("motion_multiplier: ×3 lasts 69 days on 2 TB; ×1 needs the 4 TB disk", () => {
    const on = (motion_multiplier: number) =>
      evaluate(
        { answers: home(4, 0, { recording: "motion" }) },
        CATALOGUE,
        withSettings({ motion_multiplier }),
      );
    const three = on(3);
    expect(ids(three, "disk")).toEqual(["var_hdd-2tb×1"]);
    expect(three.storage).toMatchObject({ days_motion: 69, need_tb: 0.9 });
    expect(three.storage!.assumed.motion_multiplier).toBe(3);
    const one = on(1);
    expect(ids(one, "disk")).toEqual(["var_hdd-4tb×1"]);
    expect(one.storage).toMatchObject({ days_motion: 46, need_tb: 2.6 });
    expect(one.storage!.assumed.motion_multiplier).toBe(1);
  });

  it("target_days: 30 days picks the 4 TB disk, 8 days the 1 TB; the customer's own days win", () => {
    const on = (target_days: number, extra: Partial<CctvAnswers> = {}) =>
      evaluate({ answers: home(4, 0, extra) }, CATALOGUE, withSettings({ target_days }));
    const thirty = on(30);
    expect(thirty.storage!.target_days).toBe(30);
    expect(ids(thirty, "disk")).toEqual(["var_hdd-4tb×1"]);
    expect(thirty.storage!.disks.map((d) => d.label)).toEqual([
      "too_small",
      "too_small",
      "recommended",
    ]);
    const eight = on(8);
    expect(eight.storage!.target_days).toBe(8);
    expect(ids(eight, "disk")).toEqual(["var_hdd-1tb×1"]);
    expect(eight.storage!.disks[0]!.label).toBe("recommended");
    expect(on(8, { target_days: 30 }).storage!.target_days).toBe(30);
  });

  it("poe_watts_per_camera: at 7 W the NVR powers 4 cameras; at 10 W (48 W) a PoE switch is added", () => {
    const seven = evaluate(ip4, CATALOGUE, withSettings({ poe_watts_per_camera: 7 }));
    expect(line(seven, "poe_switch")).toHaveLength(0);
    expect(check(seven, "poe_ports")!.message.en).toContain("34 W");
    const ten = evaluate(ip4, CATALOGUE, withSettings({ poe_watts_per_camera: 10 }));
    expect(ids(ten, "poe_switch")).toEqual(["var_poe8×1"]);
    expect(check(ten, "poe_budget")!.message.en).toContain("48 of 120 W");
    expect(ten.totals.items).toBe(seven.totals.items + 4800);
  });

  it("poe_spare_percent: 20% spare fits the NVR's 36 W; 50% (42 W) adds a PoE switch", () => {
    const twenty = evaluate(ip4, CATALOGUE, withSettings({ poe_spare_percent: 20 }));
    expect(line(twenty, "poe_switch")).toHaveLength(0);
    expect(check(twenty, "poe_ports")!.message.en).toContain("34 W");
    const fifty = evaluate(ip4, CATALOGUE, withSettings({ poe_spare_percent: 50 }));
    expect(ids(fifty, "poe_switch")).toEqual(["var_poe8×1"]);
    expect(check(fifty, "poe_budget")!.message.en).toContain("42 of 120 W");
    const none = evaluate(ip4, CATALOGUE, withSettings({ poe_spare_percent: 0 }));
    expect(check(none, "poe_ports")!.message.en).toContain("28 W");
  });

  it("cable_m: the metres set for the place are the cable line (home 25 m → 40 m), other places unchanged", () => {
    const cable_m = { ...SETTINGS.cable_m, home: 40 };
    const at = (place: CctvAnswers["place"], settings: Partial<BuilderSettings>) =>
      ids(evaluate({ answers: { ...home(4), place } }, CATALOGUE, withSettings(settings)), "cable");
    expect(at("home", {})).toEqual(["var_cat6×100"]);
    expect(at("home", { cable_m })).toEqual(["var_cat6×160"]);
    expect(at("office", { cable_m })).toEqual(["var_cat6×120"]);
  });

  it("balun_units_per_camera: 2 per camera when sold singly, 1 when the product is a pair", () => {
    const on = (balun_units_per_camera: number) =>
      evaluate({ answers: home(4) }, CATALOGUE, withSettings({ balun_units_per_camera }));
    const single = on(2);
    const pair = on(1);
    expect(ids(single, "balun")).toEqual(["var_balun×8"]);
    expect(ids(pair, "balun")).toEqual(["var_balun×4"]);
    expect(single.totals.items - pair.totals.items).toBe(4 * 150);
  });

  it("suggest_next_channel_size: on warns a full recorder and suggests the next size; off does neither", () => {
    const req = { answers: home(4) };
    const suggested = (c: EngineContext) =>
      options("recorder", req, CATALOGUE, c)
        .options.filter((o) => o.suggested)
        .map((o) => o.variant_id);
    const on = withSettings({ suggest_next_channel_size: true });
    expect(check(evaluate(req, CATALOGUE, on), "channels_full")!.fix).toMatchObject({
      variant_id: "var_xvr1b08",
    });
    expect(suggested(on)).toEqual(["var_xvr1b08"]);
    const off = withSettings({ suggest_next_channel_size: false });
    const r = evaluate(req, CATALOGUE, off);
    expect(check(r, "channels_full")).toBeUndefined();
    expect(suggested(off)).toEqual([]);
    // The recorder itself is the same: the setting only adds the advice.
    expect(ids(r, "recorder")).toEqual(["var_xvr1b04×1"]);
  });

  it("prefer_same_brand: on takes the cameras' brand over a cheaper recorder; off takes the cheaper one", () => {
    const catalogue = [
      ...CATALOGUE,
      part(
        "ds-7104hqhi",
        "Hikvision DS-7104HQHI 4-Channel DVR",
        3000,
        { signal: "hd_analog", channels: 4, hdd_bays: 1, max_hdd_tb: 6 },
        { brand: "Hikvision" },
      ),
    ];
    const recorder = (prefer_same_brand: boolean) =>
      line(
        evaluate({ answers: home(4) }, catalogue, withSettings({ prefer_same_brand })),
        "recorder",
      )[0]!;
    expect(recorder(true).variant_id).toBe("var_xvr1b04");
    expect(recorder(false).variant_id).toBe("var_ds-7104hqhi");
    expect(recorder(false).unit_price).toBeLessThan(recorder(true).unit_price);
  });
});
