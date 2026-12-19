import { formatTicketNumber } from "../ticket-number";

describe("formatTicketNumber (#851)", () => {
  it("pads the sequence and uses the Asia/Dhaka year, in Latin digits", () => {
    expect(formatTicketNumber(123, new Date("2026-06-15T12:00:00Z"))).toBe("C-2026-00123");
    expect(formatTicketNumber(1, new Date("2026-12-31T17:59:00Z"))).toBe("C-2026-00001");
    // 18:00 UTC is midnight on 1 Jan in Dhaka (UTC+6). 20:00 UTC is 02:00 the next day.
    expect(formatTicketNumber(1, new Date("2026-12-31T18:00:00Z"))).toBe("C-2027-00001");
    expect(formatTicketNumber(1, new Date("2026-12-31T20:00:00Z"))).toBe("C-2027-00001");
    expect(formatTicketNumber(100000, new Date("2026-01-01T00:00:00Z"))).toBe("C-2026-100000");
  });
});
