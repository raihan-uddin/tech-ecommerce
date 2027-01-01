import type { Text } from "./i18n";
import { formatTaka } from "./money";

/** What the Package Builder's margin guard does, which also works at 0% (issue 2167). */
export function marginGuardText(minMargin: number | undefined): Text {
  if (minMargin === undefined) {
    return {
      en: "Never sell a package below its cost plus the minimum margin",
      bn: "কেনা দাম ও ন্যূনতম মার্জিনের নিচে কোনো প্যাকেজ বিক্রি হয় না",
    };
  }
  if (minMargin === 0) {
    return {
      en: "Never sell a package below its cost price",
      bn: "কেনা দামের চেয়ে কম দামে কোনো প্যাকেজ বিক্রি হয় না",
    };
  }
  return {
    en: `Never sell a package with a margin below ${minMargin}%`,
    bn: `${minMargin}%-এর কম মার্জিনে কোনো প্যাকেজ বিক্রি হয় না`,
  };
}

/** A price below the limit, and the lowest one that keeps it (#753). At 0% the limit is the cost. */
export const lowText = (minMargin: number, lowest: number): Text =>
  minMargin === 0
    ? {
        en: `Below the cost price. The lowest price without a loss is ${formatTaka(lowest)}.`,
        bn: `কেনা দামের চেয়ে কম। লোকসান ছাড়া সর্বনিম্ন দাম ${formatTaka(lowest)}।`,
      }
    : {
        en: `Below cost plus the minimum margin (${minMargin}%). The lowest price that keeps it is ${formatTaka(lowest)}.`,
        bn: `কেনা দাম ও ন্যূনতম মার্জিনের (${minMargin}%) নিচে। এর মধ্যে থাকা সর্বনিম্ন দাম ${formatTaka(lowest)}।`,
      };
