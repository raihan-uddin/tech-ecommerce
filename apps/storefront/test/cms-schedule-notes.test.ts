import type { Payload } from "payload";
import { describe, expect, it } from "vitest";
import { scheduleNotes } from "../src/payload/scheduled-jobs.ts";

// What the edit screen says about scheduled events (issues 580, 1741): the wording and the times.
// How jobs reach these states is tested against Postgres in cms-role-access.test.ts.

const DUE = "2026-12-24T16:48:00.000Z"; // 22:48 in Dhaka
const MINUTE = 60_000;

async function note(
  language: string,
  type: "publish" | "unpublish",
  state: "waiting" | "overdue" | "failed",
) {
  const job = {
    id: 1,
    updatedAt: DUE,
    waitUntil: DUE,
    hasError: state === "failed",
    input: { type },
  };
  const payload = {
    find: async () => ({ docs: [job] }),
    findVersions: async () => ({ docs: [] }),
  } as unknown as Payload;
  const now = Date.parse(DUE) + (state === "waiting" ? -MINUTE : 6 * MINUTE);
  const notes = await scheduleNotes(payload, "posts", 1, language, now);
  expect(notes.map((n) => n.state)).toEqual([state]);
  return notes[0]!.text;
}

describe("scheduled events on the CMS edit screen", () => {
  it("Bangla: an unpublish takes the page off the site, it is not a cancelled publish", async () => {
    const time = "24 ডিসে, 2026, 22:48";
    expect(await note("bn-BD", "unpublish", "waiting")).toBe(`সাইট থেকে সরানো হবে: ${time}।`);
    expect(await note("bn-BD", "unpublish", "failed")).toBe(
      `নির্ধারিত সময়ে সাইট থেকে সরানো যায়নি (${time})। লেখা দেখে আবার সময় ঠিক করুন।`,
    );
    expect(await note("bn-BD", "unpublish", "overdue")).toBe(
      `নির্ধারিত সময় পার হলেও সাইট থেকে সরানো হয়নি (${time})।`,
    );
    expect(await note("bn-BD", "publish", "waiting")).toBe(`প্রকাশ হবে: ${time}।`);
    expect(await note("bn-BD", "publish", "failed")).toBe(
      `নির্ধারিত সময়ে প্রকাশ করা যায়নি (${time})। লেখা দেখে আবার সময় ঠিক করুন।`,
    );
    expect(await note("bn-BD", "publish", "overdue")).toBe(`নির্ধারিত প্রকাশ এখনও হয়নি (${time})।`);
  });

  it("English: the same 24-hour time", async () => {
    expect(await note("en", "unpublish", "waiting")).toBe("Unpublishes on 24 Dec 2026, 22:48.");
  });
});
