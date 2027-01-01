import { expect, it, vi } from "vitest";
import { oneClick, repeats } from "../src/lib/one-click.ts";

/** A click `at` ms, at `x`. */
const click = (detail: number, at: number, x = 100) => ({
  detail,
  timeStamp: at,
  clientX: x,
  clientY: 50,
});

it("acts on a click and on the keyboard, not on the rest of a double or triple click", () => {
  const act = vi.fn();
  const onClick = oneClick(act);
  // Slow ones too: how slow a double-click may be is a setting of the computer.
  for (const detail of [1, 2, 3]) onClick(click(detail, 1000 + detail * 450));
  expect(act).toHaveBeenCalledTimes(1);
  // The keyboard, right after it and as fast as it likes.
  onClick(click(0, 2351));
  onClick(click(0, 2352));
  expect(act).toHaveBeenCalledTimes(3);
  onClick(click(1, 3000));
  expect(act).toHaveBeenCalledTimes(4);
});

it("two taps that both say they are the first: one place within 400 ms is one", () => {
  const again = repeats();
  expect(again(click(1, 1000))).toBe(false);
  expect(again(click(1, 1200, 108))).toBe(true); // the finger moved a little
  expect(again(click(1, 1700, 108))).toBe(false); // later
  expect(again(click(1, 1800, 160))).toBe(false); // the button beside it
  expect(again(click(0, 1850, 160))).toBe(false); // the keyboard
});
