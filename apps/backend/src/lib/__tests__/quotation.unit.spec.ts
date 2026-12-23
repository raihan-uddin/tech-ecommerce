import {
  acceptAllowed,
  formatQuotationNumber,
  lineChanges,
  quotationExpiry,
  quotationStatus,
  storedLines,
  type StoredLine,
} from "../quotation";

const line = (over: Partial<StoredLine> = {}): StoredLine => ({
  role: "camera",
  variant_id: "variant_cam",
  product_id: "prod_cam",
  title: "Dome 2MP",
  quantity: 4,
  unit_price: 1450,
  total: 5800,
  ...over,
});

describe("quotation numbers", () => {
  it("is Q-YYYY-NNNNN with the year in Dhaka", () => {
    expect(formatQuotationNumber(91, new Date("2026-12-21T10:00:00Z"))).toBe("Q-2026-00091");
    // 31 Dec 19:00 UTC is already 1 Jan in Dhaka.
    expect(formatQuotationNumber(1, new Date("2026-12-31T19:00:00Z"))).toBe("Q-2027-00001");
  });
});

describe("quotation expiry (7 days, not a price hold)", () => {
  it("ends at the end of the 7th day after the quote, Dhaka time", () => {
    // 21 Dec 15:00 Dhaka → valid through 28 Dec 23:59:59.999 Dhaka (17:59:59.999 UTC).
    expect(quotationExpiry(new Date("2026-12-21T09:00:00Z")).toISOString()).toBe(
      "2026-12-28T17:59:59.999Z",
    );
    // 21 Dec 23:30 Dhaka (17:30 UTC) still counts as 21 Dec.
    expect(quotationExpiry(new Date("2026-12-21T17:30:00Z")).toISOString()).toBe(
      "2026-12-28T17:59:59.999Z",
    );
    // 22 Dec 00:30 Dhaka (21 Dec 18:30 UTC) is the next day.
    expect(quotationExpiry(new Date("2026-12-21T18:30:00Z")).toISOString()).toBe(
      "2026-12-29T17:59:59.999Z",
    );
  });

  it("shows quoted as expired once the window has passed; other states stay", () => {
    const expires_at = "2026-12-28T17:59:59.999Z";
    expect(
      quotationStatus({ status: "quoted", expires_at }, new Date("2026-12-28T17:59:59Z")),
    ).toBe("quoted");
    expect(
      quotationStatus({ status: "quoted", expires_at }, new Date("2026-12-28T18:00:00Z")),
    ).toBe("expired");
    expect(
      quotationStatus({ status: "accepted", expires_at }, new Date("2027-01-10T00:00:00Z")),
    ).toBe("accepted");
    expect(
      quotationStatus({ status: "cancelled", expires_at }, new Date("2026-12-22T00:00:00Z")),
    ).toBe("cancelled");
  });
});

describe("stored lines", () => {
  it("keeps only the priced fields (no paths, thumbnails or reasons)", () => {
    const [l] = storedLines([
      {
        ...line({ mount: "outdoor" }),
        path: "/dome",
        thumbnail: "x.jpg",
        sku: "D",
        auto: true,
      } as StoredLine & Record<string, unknown>,
    ]);
    expect(l).toEqual(line({ mount: "outdoor" }));
  });
});

describe("price changes on Accept", () => {
  it("nothing changed: no changes, Accept goes ahead without a confirmation", () => {
    const changes = lineChanges([line()], [line()]);
    expect(changes).toEqual([]);
    expect(acceptAllowed({ quotedTotal: 5800, total: 5800, changes })).toBe(true);
  });

  it("a new price is reported per line and needs today's total confirmed", () => {
    const changes = lineChanges([line()], [line({ unit_price: 1500, total: 6000 })]);
    expect(changes).toEqual([
      {
        role: "camera",
        variant_id: "variant_cam",
        title: "Dome 2MP",
        from: { quantity: 4, unit_price: 1450 },
        to: { quantity: 4, unit_price: 1500 },
      },
    ]);
    expect(acceptAllowed({ quotedTotal: 5800, total: 6000, changes })).toBe(false);
    expect(acceptAllowed({ quotedTotal: 5800, total: 6000, changes, acceptTotal: 5800 })).toBe(
      false,
    );
    expect(acceptAllowed({ quotedTotal: 5800, total: 6000, changes, acceptTotal: 6000 })).toBe(
      true,
    );
  });

  it("a lower price (a quantity tier, issue 1510) goes ahead without a confirmation", () => {
    const changes = lineChanges([line()], [line({ unit_price: 1400, total: 5600 })]);
    expect(changes).toHaveLength(1);
    expect(acceptAllowed({ quotedTotal: 5800, total: 5600, changes })).toBe(true);
    // A lower total with fewer units is not only a price: it is confirmed.
    const fewer = lineChanges([line()], [line({ quantity: 3, total: 4350 })]);
    expect(acceptAllowed({ quotedTotal: 5800, total: 4350, changes: fewer })).toBe(false);
  });

  it("a part swapped for another is a removed line and an added line", () => {
    const changes = lineChanges(
      [line(), line({ role: "recorder", variant_id: "v_xvr4", title: "XVR 4", quantity: 1 })],
      [line(), line({ role: "recorder", variant_id: "v_xvr8", title: "XVR 8", quantity: 1 })],
    );
    expect(changes.map((c) => [c.variant_id, c.from && 1, c.to && 1])).toEqual([
      ["v_xvr4", 1, null],
      ["v_xvr8", null, 1],
    ]);
    // Same or lower total but different parts: still needs a confirmation.
    expect(acceptAllowed({ quotedTotal: 7000, total: 7000, changes })).toBe(false);
    expect(acceptAllowed({ quotedTotal: 7000, total: 6500, changes })).toBe(false);
    expect(acceptAllowed({ quotedTotal: 7000, total: 7000, changes, acceptTotal: 7000 })).toBe(
      true,
    );
  });

  it("camera groups (indoor / outdoor) of one product are separate lines", () => {
    const changes = lineChanges(
      [line({ mount: "indoor", quantity: 2 }), line({ mount: "outdoor", quantity: 2 })],
      [line({ mount: "indoor", quantity: 2 }), line({ mount: "outdoor", quantity: 3 })],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]!.to).toEqual({ quantity: 3, unit_price: 1450 });
  });
});
