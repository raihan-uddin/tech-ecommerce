import { shortDate } from "./dates";
import type { Text } from "./i18n";
import { errorText, isRefusal } from "./sdk";

export type State = "ok" | "down" | "not_configured" | "unknown";
export type Part = "database" | "redis" | "search" | "email" | "storage" | "purge";
/** The answer of GET /admin/system-status (src/lib/system-status.ts). */
export type SystemStatus = {
  checked_at: string;
  parts: Record<Part, State>;
  purge: { last_at: string | null; last_failed_at: string | null };
  email_test_mode: boolean;
  email_key_unreadable: boolean;
  /** false: no order alert address is set (issue 2135). */
  order_alerts: boolean | null;
  emails: { waiting: number; failed: number; failed_days: number } | null;
  deleted_locations_linked: string[] | null;
  private_files: number | null;
  /** The server has the key for two-factor sign-in (issue 2138). Only the Owner gets this. */
  two_factor_key?: boolean;
};

type Badge = { label: Text; color: "green" | "orange" | "red" | "grey" };
const STATES: Record<State, Badge> = {
  ok: { label: { en: "Works", bn: "চলছে" }, color: "green" },
  down: { label: { en: "Doesn't work", bn: "চলছে না" }, color: "red" },
  not_configured: { label: { en: "Not set up", bn: "সেট করা হয়নি" }, color: "grey" },
  unknown: { label: { en: "Not known", bn: "জানা যায়নি" }, color: "grey" },
};

export const PARTS: { part: Part; label: Text; help: Text }[] = [
  {
    part: "database",
    label: { en: "Database", bn: "ডেটাবেস" },
    help: {
      en: "Products, orders and customers are saved here.",
      bn: "পণ্য, অর্ডার ও গ্রাহকের তথ্য এখানে থাকে।",
    },
  },
  {
    part: "redis",
    label: { en: "Redis", bn: "Redis" },
    help: {
      en: "The cart and checkout need it. While it doesn't work, customers cannot order.",
      bn: "কার্ট ও চেকআউটের জন্য এটি লাগে। এটি না চললে গ্রাহক অর্ডার করতে পারেন না।",
    },
  },
  {
    part: "search",
    label: { en: "Search", bn: "সার্চ" },
    help: {
      en: "The search box and the filters on category pages use it.",
      bn: "সার্চ বক্স ও ক্যাটাগরি পেজের ফিল্টার এটি ব্যবহার করে।",
    },
  },
  {
    part: "email",
    label: { en: "Email service (Brevo)", bn: "ইমেইল সার্ভিস (Brevo)" },
    help: {
      en: "“Works” means that Brevo accepts the shop's API key. Emails that did not go out are counted below.",
      bn: "“চলছে” মানে Brevo শপের API কী গ্রহণ করছে। যে ইমেইলগুলো যায়নি, সেগুলোর সংখ্যা নিচে আছে।",
    },
  },
  {
    part: "storage",
    label: { en: "File storage", bn: "ফাইল স্টোরেজ" },
    help: {
      en: "Product photos and exported files are kept here.",
      bn: "পণ্যের ছবি ও এক্সপোর্ট করা ফাইল এখানে থাকে।",
    },
  },
  {
    part: "purge",
    label: { en: "Page refresh at Cloudflare", bn: "Cloudflare-এ পেজ রিফ্রেশ" },
    help: {
      en: "Cloudflare keeps copies of the shop's pages so that they open faster. After a change, the shop tells it to drop the old copy, so customers see the new price sooner. “Works” means that Cloudflare accepted the last request. It doesn't prove that the old copy is gone.",
      bn: "শপের পেজ দ্রুত খোলার জন্য Cloudflare পেজের কপি রাখে। কিছু বদলালে শপ তাকে পুরোনো কপি সরাতে বলে, তাই গ্রাহক নতুন দাম তাড়াতাড়ি দেখেন। “চলছে” মানে Cloudflare শেষ অনুরোধটি গ্রহণ করেছে। পুরোনো কপি সরেছে কি না, তা এতে নিশ্চিত হয় না।",
    },
  },
];

const WAIT: Text = {
  en: "Wait a few minutes. If it still doesn't work, tell the developer.",
  bn: "কয়েক মিনিট অপেক্ষা করুন। তারপরও না চললে ডেভেলপারকে জানান।",
};
const TEST_MODE: Text = {
  en: "Test mode is on: Brevo accepts the emails but delivers none, and they are not counted below. To send real emails, the Owner sets “Mode” to “Live” in Settings → Business & legal → Integrations → Transactional email (Brevo).",
  bn: "টেস্ট মোড চালু আছে: Brevo ইমেইল গ্রহণ করে, কিন্তু কারও কাছে পৌঁছে দেয় না। এগুলো নিচের সংখ্যায় ধরা হয় না। আসল ইমেইল পাঠাতে মালিককে Settings → Business & legal → ইন্টিগ্রেশন ট্যাবে Transactional email (Brevo)-এর “মোড” ঘরে “লাইভ” বেছে নিতে হবে।",
};
const KEY_UNREADABLE: Text = {
  en: "The shop can't read the saved Brevo API key, so no emails go out. This can happen after the shop has moved to another server. Waiting doesn't help: tell the developer at once.",
  bn: "শপ সেভ করা Brevo API কী পড়তে পারছে না, তাই কোনো ইমেইল যাচ্ছে না। শপ অন্য সার্ভারে নেওয়ার পর এমন হতে পারে। অপেক্ষা করে লাভ নেই, এখনই ডেভেলপারকে জানান।",
};
/** This state is the result of the last refresh, not a new check: waiting changes nothing. */
const NEXT_REFRESH: Text = {
  en: 'This state changes only when the shop refreshes a page again. If it still says "Doesn\'t work" after your next change, tell the developer.',
  bn: "শপ আবার কোনো পেজ রিফ্রেশ করলে তবেই এই স্ট্যাটাস বদলাবে। পরের বার কিছু বদলানোর পরেও “চলছে না” দেখালে ডেভেলপারকে জানান।",
};
const stillLinked = (names: string[]): Text => ({
  en: `Deleted stock locations that are still linked: ${names.join(", ")}. Customers can order as usual. Tell the developer to remove the link.`,
  bn: `মুছে ফেলা স্টক লোকেশন, যার লিংক এখনো রয়ে গেছে: ${names.join(", ")}। গ্রাহকরা আগের মতোই অর্ডার করতে পারছেন। লিংকটি সরাতে ডেভেলপারকে বলুন।`,
});
export const NO_ALERT_ADDRESS: Text = {
  en: "No order alert address is set, so nobody in the shop gets an email about new orders. Add one in Settings → Business & legal → Order alerts.",
  bn: "অর্ডার অ্যালার্টের কোনো ইমেইল ঠিকানা সেট করা নেই, তাই নতুন অর্ডার এলে শপের কেউ ইমেইল পাচ্ছেন না। Settings → Business & legal → অর্ডার অ্যালার্ট ট্যাবে একটি ঠিকানা যোগ করুন।",
};
export const NO_ANSWER: Text = {
  en: "The shop's server doesn't answer. The database or Redis may not be working. Keep this page open and don't reload it: it checks again by itself. If there is still no answer after a few minutes, tell the developer.",
  bn: "শপের সার্ভার সাড়া দিচ্ছে না। ডেটাবেস বা Redis হয়তো চলছে না। এই পেজ খোলা রাখুন, রিলোড করবেন না: পেজটি নিজে থেকেই আবার যাচাই করবে। কয়েক মিনিট পরেও সাড়া না পেলে ডেভেলপারকে জানান।",
};
export const OLD_STATES: Text = {
  en: "The states below are from the last check and may have changed.",
  bn: "নিচের স্ট্যাটাসগুলো শেষবার যাচাইয়ের সময়ের, এখন অন্যরকম হতে পারে।",
};

/** The time of the last real answer: it stays while the page gets none. */
export const checkedLine = ({ checked_at }: SystemStatus): Text => ({
  en: `Last checked: ${shortDate(checked_at)}. This page checks again every minute.`,
  bn: `সর্বশেষ যাচাই: ${shortDate(checked_at, "bn")}। এই পেজ প্রতি মিনিটে নিজে থেকেই আবার যাচাই করে।`,
});

/** The last refresh at Cloudflare and the last one that failed. */
function purgeTimes({ last_at, last_failed_at }: SystemStatus["purge"]): Text[] {
  const lines: Text[] = [];
  if (last_at) {
    lines.push({
      en: `Last time: ${shortDate(last_at)}.`,
      bn: `সর্বশেষ: ${shortDate(last_at, "bn")}।`,
    });
  }
  lines.push(
    last_failed_at
      ? {
          en: `Last failed: ${shortDate(last_failed_at)}. Customers may have seen the old version of those pages for a few minutes.`,
          bn: `সর্বশেষ ব্যর্থ: ${shortDate(last_failed_at, "bn")}। গ্রাহকরা কয়েক মিনিট ওই পেজগুলোর পুরোনো তথ্য দেখে থাকতে পারেন।`,
        }
      : { en: "No failed refresh is known.", bn: "কোনো রিফ্রেশ ব্যর্থ হয়েছে বলে জানা নেই।" },
  );
  return lines;
}

/** The badge of a part. In test mode the email service works, but no customer gets an email. */
export function partBadge(part: Part, status: SystemStatus): Badge {
  const state = status.parts[part];
  return part === "email" && state === "ok" && status.email_test_mode
    ? { label: { en: "Test mode", bn: "টেস্ট মোড" }, color: "orange" }
    : STATES[state];
}

/** The Owner's row about the server's key for two-factor sign-in (issue 2138). */
export const TWO_FACTOR_KEY: { label: Text; help: Text } = {
  label: { en: "Two-factor sign-in", bn: "টু-ফ্যাক্টর লগইন" },
  help: {
    en: "Whether the server has the key that two-factor sign-in needs. Only the Owner sees this line.",
    bn: "টু-ফ্যাক্টর লগইনের জন্য যে সিক্রেট কী লাগে, সেটি সার্ভারে আছে কি না। এই লাইনটি শুধু মালিক দেখেন।",
  },
};
export function twoFactorKeyState(isSet: boolean): { badge: Badge; lines: Text[] } {
  return isSet
    ? {
        badge: { label: { en: "Key is set", bn: "সিক্রেট কী সেট করা আছে" }, color: "green" },
        lines: [],
      }
    : {
        badge: { label: { en: "Key is missing", bn: "সিক্রেট কী নেই" }, color: "orange" },
        lines: [
          {
            en: "Staff can't set up two-factor authentication until the server has this key. Tell the developer.",
            bn: "এই সিক্রেট কী সার্ভারে না থাকা পর্যন্ত স্টাফ টু-ফ্যাক্টর সেটআপ করতে পারবেন না। ডেভেলপারকে জানান।",
          },
        ],
      };
}

/** What stands under a part's help line. */
export function partLines(part: Part, status: SystemStatus): Text[] {
  const state = status.parts[part];
  if (part === "email" && status.email_key_unreadable) return [KEY_UNREADABLE];
  if (part === "email" && status.email_test_mode) {
    return [TEST_MODE, ...(state === "down" ? [WAIT] : [])];
  }
  if (part === "database" && state === "ok" && status.deleted_locations_linked?.length) {
    return [stillLinked(status.deleted_locations_linked)];
  }
  if (part !== "purge") return state === "down" ? [WAIT] : [];
  // Not known: Redis, which remembers the last refresh, is away, or there was none yet.
  if (state === "not_configured" || state === "unknown") return [];
  return [...purgeTimes(status.purge), ...(state === "down" ? [NEXT_REFRESH] : [])];
}

/**
 * What stands above the states when the last question got no good answer. `unknownStaff`: also
 * "who am I?" got none. A refusal (4xx) says why itself.
 */
export function noticeLines(
  error: unknown,
  { unknownStaff, hasStates }: { unknownStaff: boolean; hasStates: boolean },
): Text[] {
  if (!error && !unknownStaff) return [];
  const why = error && isRefusal(error) ? errorText(error) : NO_ANSWER;
  return hasStates ? [why, OLD_STATES] : [why];
}
