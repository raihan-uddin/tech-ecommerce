import { bulkListNotes, type BulkListInfo } from "../bulk-list-notes";

const list = (more: Partial<BulkListInfo> = {}): BulkListInfo => ({
  title: "Bulk pricing",
  state: "on",
  starts_at: null,
  ends_at: null,
  groups: [],
  limited: false,
  ...more,
});
const START = "2027-01-05T04:00:00.000Z";
const END = "2027-01-31T17:59:00.000Z";

describe("bulkListNotes (issue 2442)", () => {
  it("says nothing about a list that sells to everyone without an end, or that is not there", () => {
    expect(bulkListNotes({ list: list(), other_lists: [] })).toEqual([]);
    expect(bulkListNotes({ list: null })).toEqual([]);
    expect(bulkListNotes({})).toEqual([]);
  });

  it.each([
    [
      "switched off",
      list({ state: "off" }),
      /do not pay.*“Bulk pricing” is switched off/,
      /বন্ধ আছে/,
    ],
    [
      "ended",
      list({ state: "ended", ends_at: END }),
      /do not pay.*ended on 31 Jan 2027, 23:59/,
      /31 জানুয়ারি 2027, 23:59-এ শেষ হয়েছে/,
    ],
    [
      "switched off and ended",
      list({ state: "off_ended", ends_at: END }),
      /do not pay.*is switched off, and it ended on 31 Jan 2027, 23:59\./,
      /বন্ধ আছে, আর 31 জানুয়ারি 2027, 23:59-এ শেষ হয়েছে/,
    ],
    [
      "with a later start",
      list({ starts_at: START }),
      /: for every customer, from 5 Jan 2027, 10:00, no end date\./,
      /সব গ্রাহকের জন্য, 5 জানুয়ারি 2027, 10:00 থেকে, শেষ তারিখ নেই।/,
    ],
    [
      "with an end",
      list({ ends_at: END }),
      /“Bulk pricing”: for every customer, until 31 Jan 2027, 23:59\./,
      /সব গ্রাহকের জন্য, 31 জানুয়ারি 2027, 23:59 পর্যন্ত।/,
    ],
    [
      "for a group",
      list({ groups: ["Dealers"] }),
      /: only for the customer group Dealers, no end date\./,
      /শুধু “Dealers” কাস্টমার গ্রুপের জন্য, শেষ তারিখ নেই।/,
    ],
  ])("its own list %s", (_, own, en, bn) => {
    const notes = bulkListNotes({ list: own, other_lists: [] });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.en).toMatch(en);
    expect(notes[0]!.bn).toMatch(bn);
  });

  it("one note for each other list: which, for whom, from and until when", () => {
    const notes = bulkListNotes({
      list: list(),
      other_lists: [
        list({ title: "Spring", starts_at: START, ends_at: END }),
        list({ title: "Trade", groups: ["Dealers", "Fitters"] }),
        list({ title: "Region", limited: true }),
      ],
    });
    expect(notes.map((n) => n.en.match(/“.*?\)/)![0])).toEqual([
      "“Spring” (for every customer, from 5 Jan 2027, 10:00 until 31 Jan 2027, 23:59)",
      "“Trade” (only for the customer groups Dealers, Fitters, no end date)",
      "“Region” (only for some customers or one region, no end date)",
    ]);
    expect(notes.map((n) => n.bn.match(/“.*?\)/)![0])).toEqual([
      "“Spring” (সব গ্রাহকের জন্য, 5 জানুয়ারি 2027, 10:00 থেকে 31 জানুয়ারি 2027, 23:59 পর্যন্ত)",
      "“Trade” (শুধু “Dealers”, “Fitters” কাস্টমার গ্রুপের জন্য, শেষ তারিখ নেই)",
      "“Region” (শুধু কিছু গ্রাহক বা একটি রিজিয়নের জন্য, শেষ তারিখ নেই)",
    ]);
  });
});
