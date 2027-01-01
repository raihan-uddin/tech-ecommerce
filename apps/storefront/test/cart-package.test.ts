import type { BuildResult } from "@technova/clients/builder";
import { describe, expect, it } from "vitest";
import {
  bandInstallation,
  groupCartLines,
  orderInstallations,
  packageMeta,
  picksOf,
} from "../src/lib/builder/cart-package.ts";
import { decodeState } from "../src/lib/builder/state.ts";
import { toCartView, type CartLineView } from "../src/lib/cart-view.ts";

// A builder package in the cart (issues 594, 203; P-09): its lines carry `metadata.package` and
// are shown as one group, with the parts, the installation and the package total.

const PKG = "pkg_0123456789abcdef";
const meta = (role: string, id = PKG) => ({
  package: {
    id,
    role,
    label: { en: "CCTV package · Home · 4 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 4টি ক্যামেরা" },
    edit: "eyJhIjoxfQ",
    install: "phone",
  },
});

describe("packageMeta", () => {
  it("reads a package line's metadata", () => {
    expect(packageMeta(meta("camera"))).toEqual({
      id: PKG,
      role: "camera",
      label: { en: "CCTV package · Home · 4 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 4টি ক্যামেরা" },
      edit: "eyJhIjoxfQ",
      install: "phone",
    });
  });

  it.each([
    ["no metadata", null],
    ["an ordinary line", { note: "x" }],
    ["a malformed id", { package: { id: "pkg_<script>", role: "camera" } }],
    ["no id", { package: { role: "camera" } }],
  ])("%s is not a package", (_, m) => {
    expect(packageMeta(m)).toBeNull();
  });

  it("an over-long label is dropped, never shown", () => {
    const m = meta("camera");
    m.package.label.en = "x".repeat(500);
    expect(packageMeta(m)!.label.en).toBe("");
  });
});

const line = (id: string, over: Partial<CartLineView> = {}): CartLineView => ({
  id,
  variantId: `var_${id}`,
  productId: `prod_${id}`,
  title: id,
  unitPrice: 100,
  quantity: 1,
  total: 100,
  ...over,
});

describe("groupCartLines", () => {
  it("gathers a package's lines where its first line was; others stay single", () => {
    const pkg = packageMeta(meta("camera"))!;
    const items = [
      line("single-1"),
      line("cam", { pkg, quantity: 4, total: 5800 }),
      line("single-2"),
      line("xvr", { pkg: { ...pkg, role: "recorder" }, total: 4000 }),
    ];
    const entries = groupCartLines(items);
    expect(entries.map((e) => (e.kind === "line" ? e.line.id : e.id))).toEqual([
      "single-1",
      PKG,
      "single-2",
    ]);
    const group = entries[1]!;
    if (group.kind !== "package") throw new Error("not a package");
    expect(group.lines.map((l) => l.id)).toEqual(["cam", "xvr"]);
    expect(group.count).toBe(5);
    // The parts' live prices only: the installation is never in the cart total (#1328).
    expect(group.total).toBe(5800 + 4000);
    expect(group.install).toBe("phone");
  });

  it("two packages stay two groups", () => {
    const a = packageMeta(meta("camera"))!;
    const b = packageMeta(meta("camera", "pkg_fedcba9876543210"))!;
    const entries = groupCartLines([line("a", { pkg: a }), line("b", { pkg: b })]);
    expect(entries.filter((e) => e.kind === "package")).toHaveLength(2);
  });
});

describe("cart view", () => {
  it("a Medusa line with package metadata carries it", () => {
    const view = toCartView({
      id: "cart_1",
      items: [
        {
          id: "li_1",
          variant_id: "var_1",
          product_id: "prod_1",
          title: "Camera",
          unit_price: 1450,
          quantity: 2,
          total: 2900,
          metadata: meta("camera"),
        },
      ],
    } as never);
    expect(view.items[0]!.pkg).toMatchObject({ id: PKG, role: "camera" });
  });
});

describe("picks and Edit in builder", () => {
  const result = {
    lines: [
      { role: "camera", variant_id: "var_cam", quantity: 4 },
      { role: "recorder", variant_id: "var_xvr", quantity: 1 },
      { role: "disk", variant_id: "var_hdd", quantity: 1 },
      { role: "balun", variant_id: "var_balun", quantity: 8 },
    ],
  } as unknown as BuildResult;

  it("the priced package's parts become the picks the cart sends back", () => {
    expect(picksOf(result)).toEqual({
      cameras: [{ variant_id: "var_cam", quantity: 4 }],
      recorder: { variant_id: "var_xvr", quantity: 1 },
      disk: { variant_id: "var_hdd", quantity: 1 },
    });
  });

  it("an Edit link's state carries the package it replaces; anything else is dropped", () => {
    const answers = { place: "home" as const, cameras: { indoor: 4, outdoor: 0 } };
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    expect(decodeState(enc({ answers, picks: {}, step: 7, replace: PKG })).replace).toBe(PKG);
    expect(
      decodeState(enc({ answers, picks: {}, step: 7, replace: "x<y" })).replace,
    ).toBeUndefined();
  });
});

describe("bandInstallation (issue 592)", () => {
  const priced = (mode: string, amount: number | null, items = 6200) =>
    ({
      installation: { mode, amount, extras: [], quoted_separately: [] },
      totals: { currency: "BDT", items, installation: amount, total: items + (amount ?? 0) },
    }) as unknown as BuildResult;
  const group = { install: "band", total: 6200 };

  it("is the engine's amount (band plus extras) for a package priced by bands", () => {
    expect(bandInstallation(group, priced("band", 2600))).toBe(2600);
  });

  it("is nothing when the cart line or the engine does not say band, or has no amount", () => {
    expect(bandInstallation({ ...group, install: "phone" }, priced("band", 2600))).toBeNull();
    expect(bandInstallation({ ...group, install: "self" }, priced("band", 2600))).toBeNull();
    for (const mode of ["phone", "survey", "self", "off"]) {
      expect(bandInstallation(group, priced(mode, null))).toBeNull();
    }
    expect(bandInstallation(group, priced("band", 0))).toBeNull();
    expect(bandInstallation(group, null)).toBeNull();
  });

  it("is nothing when the engine's parts are not the cart's: the sum would not be the PDF total", () => {
    expect(bandInstallation(group, priced("band", 2600, 6500))).toBeNull();
  });
});

describe("orderInstallations (issue 2106)", () => {
  const label = meta("camera").package.label;
  const line = (install: string, amount?: unknown, id = PKG) => ({
    metadata: { package: { id, label, install, install_amount: amount } },
  });

  it("once per package: the amount only for one paid at the installation", () => {
    const other = "pkg_fedcba9876543210";
    expect(
      orderInstallations([
        line("band", 2600),
        line("band", 2600),
        line("phone", 2600, other),
        { metadata: null },
        {},
      ]),
    ).toEqual([
      { id: PKG, label, price: "paid_there", amount: 2600 },
      { id: other, label, price: "phone" },
    ]);
    expect(orderInstallations([line("per_door", null)])).toEqual([
      { id: PKG, label, price: "paid_there" },
    ]);
    expect(orderInstallations([line("survey")])).toEqual([{ id: PKG, label, price: "survey" }]);
  });

  it("nothing when the shop does not install", () => {
    for (const install of ["self", "off", ""])
      expect(orderInstallations([line(install)])).toEqual([]);
  });
});
