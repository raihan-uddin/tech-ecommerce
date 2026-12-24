import { eventIds, failedEventLine, JOB_ALERT } from "../job-alerts";

describe("failed-event alert line (issue 25)", () => {
  it("names the event, the subscribers that failed, the attempts and the record ids", () => {
    expect(
      failedEventLine({
        event: "order.placed",
        subscribers: ["order-placed-email", "flash-deal-sold-out"],
        attempts: 5,
        data: { id: "order_01ABC" },
      }),
    ).toBe(
      `${JOB_ALERT} subscriber failed after 5 attempt(s): event=order.placed` +
        " subscribers=order-placed-email,flash-deal-sold-out ids=order_01ABC",
    );
  });

  it("reads `id` and `ids` only, and only values that look like record ids", () => {
    expect(eventIds({ id: "salert_1", ids: ["salert_2", "salert_3"] })).toEqual([
      "salert_1",
      "salert_2",
      "salert_3",
    ]);
    // auth.password_reset carries the address and the reset token: neither is an id.
    const reset = { entity_id: "someone@example.test", token: "secret-token", actor_type: "user" };
    expect(eventIds(reset)).toEqual([]);
    expect(eventIds({ id: "someone@example.test" })).toEqual([]);
    expect(eventIds({ id: "+8801700000000" })).toEqual([]);
    expect(eventIds({ id: "01700000000" })).toEqual([]);
    expect(eventIds({ id: 7, ids: "Rahim Uddin, Dhaka" })).toEqual([]);
    expect(eventIds(null)).toEqual([]);
    expect(eventIds("order_1")).toEqual([]);
    const line = failedEventLine({
      event: "auth.password_reset",
      subscribers: [],
      attempts: 5,
      data: reset,
    });
    expect(line).toContain("subscribers=unknown ids=none");
    expect(line).not.toContain("example.test");
    expect(line).not.toContain("secret-token");
  });

  it("lists at most 10 ids", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `salert_${i}`);
    expect(eventIds({ ids })).toHaveLength(10);
  });
});
