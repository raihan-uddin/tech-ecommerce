import { FetchError } from "@medusajs/js-sdk";
import {
  checkedLine,
  NO_ANSWER,
  noticeLines,
  OLD_STATES,
  partBadge,
  partLines,
  twoFactorKeyState,
  type SystemStatus,
} from "../system-status";

const status = (over: Partial<SystemStatus["parts"]> = {}, purge = {}): SystemStatus => ({
  checked_at: "2026-12-24T13:05:00.000Z",
  parts: {
    database: "ok",
    redis: "ok",
    search: "ok",
    email: "ok",
    storage: "ok",
    purge: "ok",
    ...over,
  },
  purge: { last_at: "2026-12-24T12:00:00.000Z", last_failed_at: null, ...purge },
  email_test_mode: false,
  email_key_unreadable: false,
  order_alerts: true,
  emails: null,
  deleted_locations_linked: [],
  private_files: null,
});
const en = (lines: { en: string }[]) => lines.map((l) => l.en);

describe("System status page (#1821)", () => {
  it("a part that does not work: wait, then tell the developer", () => {
    expect(partLines("search", status())).toEqual([]);
    expect(en(partLines("search", status({ search: "down" })))).toEqual([
      "Wait a few minutes. If it still doesn't work, tell the developer.",
    ]);
  });

  it("names deleted locations that are still linked", () => {
    expect(partLines("database", status())).toEqual([]);
    const linked = { ...status(), deleted_locations_linked: ["Banani", "Uttara"] };
    for (const text of partLines("database", linked).flatMap((l) => [l.en, l.bn])) {
      expect(text).toContain("Banani, Uttara");
    }
    expect(partBadge("database", linked).label.en).toBe("Works");
  });

  it("email in test mode says that nothing is delivered", () => {
    expect(partLines("email", status())).toEqual([]);
    expect(partBadge("email", status()).label.en).toBe("Works");
    const test = { ...status(), email_test_mode: true };
    expect(partBadge("email", test)).toEqual({
      label: { en: "Test mode", bn: "টেস্ট মোড" },
      color: "orange",
    });
    const down = { ...status({ email: "down" }), email_test_mode: true };
    expect(partBadge("email", down).label.en).toBe("Doesn't work");
    const lines = partLines("email", test);
    expect(en(lines)).toEqual([expect.stringMatching(/^Test mode is on: .* delivers none,/)]);
  });

  it("a saved email key that cannot be read: tell the developer, never wait", () => {
    for (const email_test_mode of [false, true]) {
      const lines = partLines("email", {
        ...status({ email: "down" }),
        email_key_unreadable: true,
        email_test_mode,
      });
      expect(en(lines)).toEqual([
        expect.stringMatching(/no emails go out.*tell the developer at once\.$/),
      ]);
    }
  });

  it("the refresh at Cloudflare has its own line: waiting alone changes nothing", () => {
    const failed = { last_failed_at: "2026-12-24T12:00:00.000Z" };
    const lines = en(partLines("purge", status({ purge: "down" }, failed)));
    expect(lines).toEqual([
      "Last time: 24 Dec 2026, 18:00.",
      "Last failed: 24 Dec 2026, 18:00. Customers may have seen the old version of those pages for a few minutes.",
      expect.stringMatching(/^This state changes only when the shop refreshes a page again\./),
    ]);
    expect(lines.join()).not.toMatch(/Wait a few minutes/);
    // It works again: the old failure stays readable, the advice goes.
    expect(partLines("purge", status({}, failed))).toHaveLength(2);
    expect(en(partLines("purge", status()))[1]).toBe("No failed refresh is known.");
    // Nothing is claimed about refreshes when it is not known or not set up.
    for (const purge of ["unknown", "not_configured"] as const) {
      expect(partLines("purge", status({ purge }))).toEqual([]);
    }
  });

  it("no answer: said above the old states, which keep the time of the last real answer", () => {
    const timeout = new DOMException("timed out", "TimeoutError");
    const staff = { unknownStaff: false };
    expect(noticeLines(null, { ...staff, hasStates: true })).toEqual([]);
    expect(noticeLines(timeout, { ...staff, hasStates: true })).toEqual([NO_ANSWER, OLD_STATES]);
    expect(noticeLines(timeout, { ...staff, hasStates: false })).toEqual([NO_ANSWER]);
    expect(noticeLines(null, { unknownStaff: true, hasStates: false })).toEqual([NO_ANSWER]);
    const line = checkedLine(status());
    expect(line.en).toMatch(/^Last checked: 24 Dec 2026, 19:05\./);
    expect(line.bn).toMatch(/^সর্বশেষ যাচাই: 24 ডিসেম্বর 2026, 19:05।/);
  });

  it("the key for two-factor sign-in: set, or tell the developer (issue 2138)", () => {
    expect(twoFactorKeyState(true)).toMatchObject({ badge: { color: "green" }, lines: [] });
    const missing = twoFactorKeyState(false);
    expect(missing.badge).toMatchObject({ label: { en: "Key is missing" }, color: "orange" });
    expect(en(missing.lines)).toEqual([expect.stringMatching(/Tell the developer\.$/)]);
  });

  it("a refusal says why itself", () => {
    const [why] = noticeLines(new FetchError("Unauthorized", "Unauthorized", 401), {
      unknownStaff: false,
      hasStates: false,
    });
    expect(why).toEqual({ en: "Unauthorized", bn: "আবার লগইন করুন।" });
  });
});
