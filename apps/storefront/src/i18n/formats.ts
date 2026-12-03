import type { Formats } from "next-intl";

// Owner decision (HANDOFF §2): Latin digits on /bn too. next-intl formats numbers and dates for
// "bn" with Bangla digits (১২,৫০০) by default, so messages must name these formats:
// {count, number, latn} and {date, date, latn}. test/messages.test.ts enforces it for bn.json.
// Prices never go through messages: use formatPrice from @technova/ui.
export const formats = {
  number: { latn: { numberingSystem: "latn" } },
  dateTime: { latn: { day: "numeric", month: "long", year: "numeric", numberingSystem: "latn" } },
} satisfies Formats;
