import { askedToday } from "../booking";

// The status job asks about a parcel that staff closed (came back or lost) once a day, whatever
// the courier last said about it (security review of #2280: courier quota).
describe("askedToday", () => {
  const now = Date.parse("2027-01-10T12:00:00.000Z");
  const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const closed = { id: "ful_1", shipped_at: ago(48), canceled_at: ago(30), metadata: null };
  const open = { ...closed, canceled_at: null };

  it.each([
    ["closed, asked 23 h ago", closed, { asked_at: ago(23), status_at: ago(100) }, true],
    ["closed, asked 25 h ago", closed, { asked_at: ago(25), status_at: ago(1) }, false],
    ["closed, never asked, last status 2 h ago", closed, { status_at: ago(2) }, true],
    ["closed, never asked, last status 25 h ago", closed, { status_at: ago(25) }, false],
    ["on the way: asked on every run", open, { asked_at: ago(0), status_at: ago(0) }, false],
  ])("%s", (_name, f, booking, expected) => {
    expect(askedToday(f, booking, now)).toBe(expected);
  });
});
