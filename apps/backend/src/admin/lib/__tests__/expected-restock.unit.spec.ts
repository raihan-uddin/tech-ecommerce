import { FetchError } from "@medusajs/js-sdk";
import {
  CLOSED_SHOWN,
  dayIso,
  dhakaToday,
  restockDate,
  restockError,
  restockQuantity,
  splitRestocks,
  type ExpectedRestock,
} from "../expected-restock";
import { shortDay } from "../dates";

const row = (over: Partial<ExpectedRestock>): ExpectedRestock => ({
  id: "exrs_1",
  variant_id: "variant_1",
  quantity: 5,
  expected_date: "2026-12-30",
  supplier_name: null,
  reference: null,
  status: "open",
  received_quantity: null,
  ...over,
});

describe("expected restock widget helpers (issue 319)", () => {
  it("today is the Dhaka day, not the UTC day", () => {
    // 19:30 UTC on 31 Dec is 01:30 on 1 Jan in Dhaka.
    expect(dhakaToday(new Date("2026-12-31T19:30:00.000Z"))).toBe("2027-01-01");
    expect(dhakaToday(new Date("2026-12-31T17:59:00.000Z"))).toBe("2026-12-31");
  });

  it("a calendar day is shown as that same day", () => {
    expect(shortDay(dayIso("2026-12-30"), "en")).toBe("30 Dec 2026");
    expect(shortDay(dayIso("2027-01-01"), "bn")).toBe("1 জানুয়ারি 2027");
  });

  it("the quantity box: a whole number from 1 to 100,000", () => {
    expect(restockQuantity(" 12 ")).toBe(12);
    expect(restockQuantity("100000")).toBe(100_000);
    for (const bad of ["", "0", "-1", "2.5", "100001", "abc"]) {
      expect(restockQuantity(bad)).toBeNull();
    }
  });

  it("the date box: today or later", () => {
    expect(restockDate("2026-12-24", "2026-12-24")).toBe("2026-12-24");
    expect(restockDate("2027-01-02", "2026-12-24")).toBe("2027-01-02");
    for (const bad of ["", "2026-12-23", "24/12/2026"]) {
      expect(restockDate(bad, "2026-12-24")).toBeNull();
    }
  });

  it("splits open records from the latest closed ones", () => {
    const closed = Array.from({ length: CLOSED_SHOWN + 2 }, (_, i) =>
      row({
        id: `c${i}`,
        status: i % 2 ? "received" : "cancelled",
        updated_at: `2026-12-0${i + 1}`,
      }),
    );
    const { open, closed: shown } = splitRestocks([row({ id: "a" }), ...closed, row({ id: "b" })]);
    expect(open.map((r) => r.id)).toEqual(["a", "b"]);
    expect(shown).toHaveLength(CLOSED_SHOWN);
    expect(shown[0]!.id).toBe(`c${CLOSED_SHOWN + 1}`);
  });

  it("a 409 says to try again; other answers keep the server's words", () => {
    const busy = restockError(new FetchError("Stock is being changed.", "Conflict", 409));
    expect(busy.en).toBe("Stock is being changed. Try again.");
    expect(restockError(new FetchError("Busy, try again.", "", 409)).en).toBe("Busy, try again.");
    expect(busy.bn).toMatch(/আবার চেষ্টা করুন/);
    expect(
      restockError(new FetchError("The expected date cannot be in the past.", "", 400)).en,
    ).toBe("The expected date cannot be in the past.");
    expect(restockError(new FetchError("Your role does not allow this.", "", 403)).bn).toBe(
      "আপনার রোলে এটি করা যায় না।",
    );
  });
});
