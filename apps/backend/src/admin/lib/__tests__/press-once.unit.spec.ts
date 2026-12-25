import { pressOnce } from "../press-once";

describe("a button that sends something: a double press (issue 2096)", () => {
  const screen = () => {
    const busy = { current: false };
    const sent: { ok: () => void; fail: () => void }[] = [];
    const send = () =>
      new Promise<void>((ok, fail) => sent.push({ ok, fail: () => fail(new Error("refused")) }));
    return { sent, press: () => pressOnce(busy, send) };
  };
  const settled = () => new Promise((r) => setImmediate(r));

  it("two presses in the same moment send once", () => {
    const { sent, press } = screen();
    expect([press(), press(), press()]).toEqual([true, false, false]);
    expect(sent).toHaveLength(1);
  });

  it("after the answer the button works again, so a second real transfer can follow", async () => {
    const { sent, press } = screen();
    press();
    sent[0]!.ok();
    await settled();
    expect(press()).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("after a refusal too, so staff can correct the form and try again", async () => {
    const { sent, press } = screen();
    press();
    sent[0]!.fail();
    await settled();
    expect([press(), press()]).toEqual([true, false]);
    expect(sent).toHaveLength(2);
  });
});
