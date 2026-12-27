type ParcelTimes = { shipped_at?: unknown; delivered_at?: unknown; canceled_at?: unknown };

export type ParcelState = "packed" | "on_the_way" | "delivered" | "did_not_arrive" | "cancelled";

/**
 * Where a parcel stands, from Medusa's own times (issue 1965). Medusa never cancels a parcel that
 * was shipped, so a shipped and cancelled one is one that staff said came back or is lost
 * (lib/parcel-not-arrived.ts).
 */
export function parcelState(f: ParcelTimes): ParcelState {
  if (f.canceled_at) return f.shipped_at ? "did_not_arrive" : "cancelled";
  if (f.delivered_at) return "delivered";
  return f.shipped_at ? "on_the_way" : "packed";
}

export const didNotArrive = (f: ParcelTimes) => parcelState(f) === "did_not_arrive";
