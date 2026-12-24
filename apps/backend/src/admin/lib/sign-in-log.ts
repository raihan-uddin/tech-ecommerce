import type { Text } from "./i18n";

/** One row of `GET /admin/sign-in-log` (issue 288). */
export type SignInRow = {
  id: string;
  action: string;
  /** null: the sign-in was not for a staff account. */
  user_id: string | null;
  detail: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
};

export const SIGN_IN_LOG_PAGE = 50;
/** `user_id` of the filter for rows without a staff account. */
export const NOT_STAFF = "none";
export const LEFT_OUT = "auth.entries_left_out";

/** The choices of the "What happened" filter. */
export const SIGN_IN_ACTIONS: { value: string; label: Text }[] = [
  // Also the rows titled "Password accepted" and "No access".
  { value: "auth.login", label: { en: "Password was right", bn: "পাসওয়ার্ড ঠিক ছিল" } },
  { value: "auth.login_failed", label: { en: "Sign-in failed", bn: "লগইন হয়নি" } },
  { value: "auth.lockout", label: { en: "Sign-in locked", bn: "লগইন লক হয়েছে" } },
  {
    value: "auth.password_reset_requested",
    label: { en: "Password reset link asked for", bn: "পাসওয়ার্ড রিসেটের লিংক চাওয়া হয়েছে" },
  },
  {
    value: "auth.password_reset_completed",
    label: {
      en: "Password changed with a reset link",
      bn: "রিসেটের লিংক দিয়ে পাসওয়ার্ড বদলানো হয়েছে",
    },
  },
  {
    value: "auth.session_expired",
    label: { en: "Signed out by the system", bn: "সিস্টেম লগআউট করে দিয়েছে" },
  },
  { value: LEFT_OUT, label: { en: "Entries left out", bn: "বাদ পড়া এন্ট্রি" } },
];

const LEFT_OUT_KINDS: Record<string, Text> = {
  "auth.login_failed": { en: "failed sign-ins of staff", bn: "স্টাফের ব্যর্থ লগইন" },
  "auth.password_reset_requested": {
    en: "reset links asked for by staff",
    bn: "স্টাফের চাওয়া রিসেট লিংক",
  },
  no_staff_user: { en: "tries without a staff account", bn: "স্টাফ অ্যাকাউন্ট ছাড়া চেষ্টা" },
};

/** The detail behind an entry, or null when there is nothing to add. */
function detailOf(row: SignInRow): Text | null {
  const { action, detail } = row;
  if (action === LEFT_OUT) {
    const [kind = "", n = ""] = (detail ?? "").split(" ");
    const label = LEFT_OUT_KINDS[kind];
    if (!label) return null;
    return {
      en: `${n} more ${label.en} in that hour were not written down`,
      bn: `ওই ঘণ্টায় আরও ${n}টি এন্ট্রি (${label.bn}) রেকর্ড করা হয়নি`,
    };
  }
  if (action === "auth.login" && !row.user_id) {
    return {
      en: "The password was right, but this login has no staff account",
      bn: "পাসওয়ার্ড ঠিক ছিল, কিন্তু এই লগইনের সাথে কোনো স্টাফ অ্যাকাউন্ট যুক্ত নেই",
    };
  }
  switch (`${action} ${detail}`) {
    case "auth.login switched_off":
      return { en: "This account is switched off", bn: "অ্যাকাউন্টটি বন্ধ করা আছে" };
    case "auth.login two_factor_pending":
      return {
        en: "Waiting for the two-factor code",
        bn: "টু-ফ্যাক্টর কোডের অপেক্ষায়",
      };
    case "auth.login two_factor":
      return { en: "With a two-factor code", bn: "টু-ফ্যাক্টর কোড দিয়ে" };
    case "auth.login_failed two_factor":
      return { en: "Wrong or old two-factor code", bn: "টু-ফ্যাক্টর কোড ভুল বা পুরোনো" };
    case "auth.login_failed wrong_password":
      return row.user_id ? { en: "Wrong password", bn: "পাসওয়ার্ড ভুল" } : null;
    case "auth.login_failed locked":
      return { en: "Sign-in was locked", bn: "লগইন লক করা ছিল" };
    case "auth.lockout network":
      return {
        en: "Too many wrong passwords from one network",
        bn: "একটি নেটওয়ার্ক থেকে অনেকবার ভুল পাসওয়ার্ড",
      };
    case "auth.lockout account":
      return {
        en: "Too many wrong passwords: locked everywhere",
        bn: "অনেকবার ভুল পাসওয়ার্ড: সব জায়গায় লক",
      };
    case "auth.session_expired idle":
      return { en: "Not used for a while", bn: "কিছুক্ষণ কোনো কাজ করা হয়নি" };
    case "auth.session_expired absolute":
      return { en: "Signed in too long ago", bn: "অনেক আগে লগইন করা হয়েছিল" };
    default:
      return null;
  }
}

/** What happened, in words. An action this list does not know yet is shown as it is stored. */
export function whatHappened(row: SignInRow): { title: Text; detail: Text | null } {
  const known = SIGN_IN_ACTIONS.find((a) => a.value === row.action)?.label;
  let title = known ?? { en: row.action, bn: row.action };
  if (row.action === "auth.login") {
    title =
      !row.user_id || row.detail === "switched_off"
        ? { en: "No access", bn: "ঢুকতে পারেননি" }
        : row.detail === "two_factor_pending"
          ? { en: "Password accepted", bn: "পাসওয়ার্ড ঠিক ছিল" }
          : { en: "Signed in", bn: "লগইন করেছেন" };
  }
  return { title, detail: detailOf(row) };
}

/** Order matters: Edge, Opera and Samsung Internet also call themselves Chrome, and Chrome Safari. */
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/Android/, "Android"],
  [/iPhone|iPad|iPod/, "iOS"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

/** "Chrome, Android" from a browser's own description of itself, or null when it says neither. */
export function deviceOf(userAgent: string | null): string | null {
  const find = (list: [RegExp, string][]) => list.find(([re]) => re.test(userAgent ?? ""))?.[1];
  return [find(BROWSERS), find(SYSTEMS)].filter(Boolean).join(", ") || null;
}
