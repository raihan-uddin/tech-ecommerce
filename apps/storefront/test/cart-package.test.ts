import type { BuildResult } from "@technova/clients/builder";
import { describe, expect, it } from "vitest";
import {
  groupCartLines,
  installShown,
  packageInstallations,
  packageMeta,
  picksOf,
  seenInstallations,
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

describe("the installation amount kept with the package (issue 2106)", () => {
  const withAmount = (install: string, amount?: unknown) => ({
    package: {
      ...meta("camera").package,
      install,
      ...(amount !== undefined && { install_amount: amount }),
    },
  });
  const line = (metadata: object, id = "l1") =>
    ({ id, quantity: 1, total: 100, pkg: packageMeta(metadata)! }) as CartLineView;

  it("is whole taka, null for no amount, and absent when the cart has no word on it", () => {
    expect(packageMeta(withAmount("band", 2600))?.installAmount).toBe(2600);
    expect(packageMeta(withAmount("phone", null))?.installAmount).toBeNull();
    for (const odd of [0, -5, 12.5, "2600", {}]) {
      expect(packageMeta(withAmount("band", odd))?.installAmount).toBeNull();
    }
    expect(packageMeta(withAmount("band"))).not.toHaveProperty("installAmount");
  });

  it("the pages say the amount, 'by phone', or nothing", () => {
    expect(installShown({ install: "band", installAmount: 2600 })).toEqual({ amount: 2600 });
    expect(installShown({ install: "per_door", installAmount: 900 })).toEqual({ amount: 900 });
    expect(installShown({ install: "phone", installAmount: null })).toBe("phone");
    // A cart from before the amount was kept still says "by phone" for that mode.
    expect(installShown({ install: "phone" })).toBe("phone");
    // Priced by value, and no amount now.
    expect(installShown({ install: "band", installAmount: null })).toBe("phone");
    expect(installShown({ install: "band" })).toBeNull();
    for (const install of ["survey", "self", "off", ""]) {
      expect(installShown({ install, installAmount: null })).toBeNull();
    }
  });

  it("once per package: the amounts for the pages, and what the page showed for the order", () => {
    const other = "pkg_fedcba9876543210";
    const items = [
      line(withAmount("band", 2600), "a"),
      line(withAmount("band", 2600), "b"),
      line(
        { package: { ...meta("camera", other).package, install: "phone", install_amount: null } },
        "c",
      ),
      { id: "d", quantity: 1, total: 50 } as CartLineView,
    ];
    expect(packageInstallations(groupCartLines(items))).toEqual({ [PKG]: 2600 });
    expect(seenInstallations(items)).toEqual({ [PKG]: 2600, [other]: null });
    // Not known reads as "none shown".
    expect(seenInstallations([line(withAmount("band"))])).toEqual({ [PKG]: null });
  });
});
