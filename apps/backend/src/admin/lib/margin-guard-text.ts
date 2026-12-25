import type { Text } from "./i18n";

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
