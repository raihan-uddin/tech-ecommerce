import {
  addVersion,
  EMPTY_VERSIONS,
  MAX_NOTE_LENGTH,
  MAX_THEME_VERSIONS,
  readNote,
  readVersions,
} from "../theme-history";

const entry = (palette: string) => ({
  value: { palette },
  note: palette,
  by: "user_1",
  by_email: "staff@example.test",
  at: "2026-12-18T00:00:00.000Z",
  rollback_of: null,
});

describe("theme versions (issue 354)", () => {
  it("reads a missing or broken list as empty, and the next number after the highest", () => {
    expect(readVersions(null)).toEqual(EMPTY_VERSIONS);
    expect(readVersions("x")).toEqual(EMPTY_VERSIONS);
    expect(readVersions({ items: "x" })).toEqual(EMPTY_VERSIONS);
    const items = [{ ...entry("a"), version: 4 }];
    expect(readVersions({ next: 2, items }).next).toBe(5); // never reuses a number
    expect(readVersions({ next: 9, items }).next).toBe(9);
  });

  it("adds newest first with increasing numbers and keeps the last 20", () => {
    let list = EMPTY_VERSIONS;
    for (let i = 1; i <= MAX_THEME_VERSIONS + 5; i++) {
      const added = addVersion(list, entry(`p${i}`));
      expect(added.version).toBe(i);
      list = added.list;
    }
    expect(list.items).toHaveLength(MAX_THEME_VERSIONS);
    expect(list.items[0]!.version).toBe(MAX_THEME_VERSIONS + 5);
    expect(list.items.at(-1)!.version).toBe(6);
    expect(list.next).toBe(MAX_THEME_VERSIONS + 6);
  });

  it("notes: trimmed, single-spaced, required for a publish, at most 140 characters", () => {
    expect(readNote("  Eid   colours \n", true)).toEqual({ ok: true, note: "Eid colours" });
    expect(readNote(undefined, false)).toEqual({ ok: true, note: "" });
    expect(readNote("   ", true).ok).toBe(false);
    expect(readNote(undefined, true).ok).toBe(false);
    expect(readNote(42, false).ok).toBe(false);
    expect(readNote("x".repeat(MAX_NOTE_LENGTH), true).ok).toBe(true);
    expect(readNote("x".repeat(MAX_NOTE_LENGTH + 1), true).ok).toBe(false);
  });
});
