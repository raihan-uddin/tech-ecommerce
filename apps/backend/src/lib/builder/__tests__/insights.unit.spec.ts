import { funnel, insightsRange, MetricBody, METRIC_EVENTS } from "../insights";

// Builder insights (issue 569): the counter's fixed list of keys, the funnel with its drop-off
// step, and the range of Dhaka days the panel reads.

describe("MetricBody", () => {
  it("accepts every listed key and nothing else", () => {
    for (const [kind, events] of Object.entries(METRIC_EVENTS)) {
      for (const event of events) expect(MetricBody.safeParse({ kind, event }).success).toBe(true);
    }
    for (const body of [
      { kind: "cctv", event: "step_1" },
      { kind: "cctv", event: "step_8" },
      { kind: "cctv", event: "complete" },
      { kind: "quick_quote", event: "step_2" },
      { kind: "quick_quote", event: "quote_pdf" },
      { kind: "pc", event: "start" },
      { kind: "cctv", event: "start", visitor: "abc" },
      { kind: "cctv", event: "START" },
      { kind: "cctv", event: "start' or 1=1 --" },
      { kind: "cctv" },
      {},
      null,
      "cctv:start",
      [],
    ]) {
      expect([body, MetricBody.safeParse(body).success]).toEqual([body, false]);
    }
  });
});

describe("funnel", () => {
  it("works out the share from the step before, the loss and the drop-off step", () => {
    const f = funnel([100, 80, 70, 30, 25, 20, 10]);
    expect(f.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(f.steps.map((s) => s.reached)).toEqual([100, 80, 70, 30, 25, 20, 10]);
    expect(f.steps.map((s) => s.lost)).toEqual([20, 10, 40, 5, 5, 10, 0]);
    expect(f.steps[0]!.from_previous).toBeNull();
    expect(f.steps[1]!.from_previous).toBeCloseTo(0.8);
    expect(f.steps[3]!.from_previous).toBeCloseTo(30 / 70);
    // 40 page views reached step 3 and not step 4.
    expect(f.drop_off_step).toBe(3);
  });

  it("has no drop-off step when there is no data", () => {
    const f = funnel([0, 0, 0, 0, 0, 0, 0]);
    expect(f.drop_off_step).toBeNull();
    expect(f.steps.every((s) => s.reached === 0 && s.lost === 0 && s.from_previous === null)).toBe(
      true,
    );
    expect(funnel([])).toEqual({ steps: [], drop_off_step: null });
  });

  it("has no drop-off step when nobody was lost", () => {
    expect(funnel([5, 5, 5]).drop_off_step).toBeNull();
    expect(funnel([5]).drop_off_step).toBeNull();
  });

  it("a later step that counts more is a loss of 0 and a share of 1, never negative or over 100%", () => {
    const f = funnel([10, 4, 6, 2]);
    expect(f.steps.map((s) => s.lost)).toEqual([6, 0, 4, 0]);
    expect(f.steps.map((s) => s.from_previous)).toEqual([null, 0.4, 1, 2 / 6]);
    expect(f.drop_off_step).toBe(1);
    // Steps were reached although no start was counted (a shared link opened on a later step).
    const late = funnel([0, 3, 1]);
    expect(late.steps.map((s) => s.from_previous)).toEqual([null, null, 1 / 3]);
    expect(late.drop_off_step).toBe(2);
  });

  it("takes the earliest step on a tie, and reads junk as 0", () => {
    expect(funnel([10, 7, 4, 4]).drop_off_step).toBe(1);
    expect(funnel([Number.NaN, -3, 2.9]).steps.map((s) => s.reached)).toEqual([0, 0, 2]);
  });
});

describe("insightsRange", () => {
  const today = "2026-12-24";

  it("defaults to the last 30 days in Bangladesh, both ends included", () => {
    const r = insightsRange(undefined, undefined, today)!;
    expect([r.from, r.to]).toEqual(["2026-11-25", "2026-12-24"]);
    // Midnight in Dhaka is 18:00 UTC the day before; the end is the start of the next day.
    expect(r.start.toISOString()).toBe("2026-11-24T18:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-24T18:00:00.000Z");
  });

  it("takes a given range, one day too", () => {
    expect(insightsRange("2026-12-01", "2026-12-10", today)).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-10",
    });
    const one = insightsRange("2026-12-24", "2026-12-24", today)!;
    expect(one.end.getTime() - one.start.getTime()).toBe(86_400_000);
    expect(insightsRange(undefined, "2026-03-01", today)!.from).toBe("2026-01-31");
  });

  it("refuses what is not a real range", () => {
    for (const [from, to] of [
      ["2026-12-10", "2026-12-01"],
      ["2026-02-30", "2026-03-01"],
      ["24/12/2026", undefined],
      ["2026-12-01'; --", undefined],
      [undefined, "yesterday"],
      ["2025-01-01", "2026-12-24"],
    ] as const) {
      expect([from, to, insightsRange(from, to, today)]).toEqual([from, to, null]);
    }
    expect(insightsRange("2025-12-24", "2026-12-24", today)).not.toBeNull();
  });
});
