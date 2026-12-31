import type { NotArrivedMark } from "../../lib/not-arrived";
import type { Text } from "./i18n";

// "The parcel came back or is lost" on the order page (issue 1965): the words and what is sent.

/** What staff choose: a parcel that came back also needs to be sellable or not. */
export type Happened = "sellable" | "damaged" | "lost";

export const HAPPENED: Record<Happened, { label: Text; help: Text }> = {
  sellable: {
    label: {
      en: "It came back, and the products can be sold again",
      bn: "ফেরত এসেছে, পণ্যগুলো আবার বিক্রি করা যাবে",
    },
    help: {
      en: "The products go back into stock and are kept for this order.",
      bn: "পণ্যগুলো স্টকে ফেরত যাবে এবং এই অর্ডারের জন্য রাখা থাকবে।",
    },
  },
  damaged: {
    label: {
      en: "It came back, but the products cannot be sold again",
      bn: "ফেরত এসেছে, কিন্তু পণ্যগুলো আর বিক্রি করা যাবে না",
    },
    help: {
      en: "The products do not go back into stock. If there are enough others in stock, the same number is kept for this order.",
      bn: "পণ্যগুলো স্টকে ফেরত যাবে না। স্টকে আরও থাকলে সমান সংখ্যক পণ্য এই অর্ডারের জন্য রাখা হবে।",
    },
  },
  lost: {
    label: { en: "It is lost", bn: "হারিয়ে গেছে" },
    help: {
      en: "The products do not go back into stock. If there are enough others in stock, the same number is kept for this order.",
      bn: "পণ্যগুলো স্টকে ফেরত যাবে না। স্টকে আরও থাকলে সমান সংখ্যক পণ্য এই অর্ডারের জন্য রাখা হবে।",
    },
  },
};

/** "lost" also closes the cash the parcel was to bring: Owner and Manager (lib/rbac/route-table.ts). */
export const mayChoose = (can: (permission: string) => boolean): Happened[] =>
  can("payments.mark_paid") ? ["sellable", "damaged", "lost"] : ["sellable", "damaged"];

/** The body of POST …/not-arrived, or null until it is complete: goods that are gone need a reason. */
export function notArrivedBody(what: Happened | "", note: string, location: string | null) {
  const text = note.trim();
  if (!what || location === "" || (text ? text.length < 3 : what !== "sellable")) return null;
  return {
    result: what === "lost" ? ("lost" as const) : ("came_back" as const),
    ...(what !== "lost" && { sellable: what === "sellable" }),
    ...(text && { note: text }),
    ...(location && { location_id: location }),
  };
}

export const NOT_ARRIVED: Record<NotArrivedMark["result"], Text> = {
  came_back: { en: "Came back", bn: "ফেরত এসেছে" },
  lost: { en: "Lost", bn: "হারিয়ে গেছে" },
};
