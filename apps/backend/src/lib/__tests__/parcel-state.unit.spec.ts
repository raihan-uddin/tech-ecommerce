import { notArrivedOf } from "../not-arrived";
import { didNotArrive, parcelState } from "../parcel-state";

// A parcel's state from its three times (issue 1965).
const T = "2026-12-22T04:00:00.000Z";

it.each([
  [{}, "packed"],
  [{ shipped_at: T }, "on_the_way"],
  [{ shipped_at: T, delivered_at: T }, "delivered"],
  [{ delivered_at: T }, "delivered"],
  [{ canceled_at: T }, "cancelled"],
  [{ shipped_at: T, canceled_at: T }, "did_not_arrive"],
] as const)("%o is %s", (parcel, state) => {
  expect(parcelState(parcel)).toBe(state);
  expect(didNotArrive(parcel)).toBe(state === "did_not_arrive");
});

it("reads what staff said; anything else is nothing", () => {
  expect(notArrivedOf({ metadata: { not_arrived: { result: "lost", at: T } } })).toEqual({
    result: "lost",
    at: T,
  });
  for (const not_arrived of [null, "lost", { result: "stolen", at: T }]) {
    expect(notArrivedOf({ metadata: { not_arrived } })).toBeNull();
  }
  expect(notArrivedOf({ metadata: null })).toBeNull();
});
