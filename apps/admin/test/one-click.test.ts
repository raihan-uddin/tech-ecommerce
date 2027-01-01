import { expect, it, vi } from "vitest";
import { oneClick } from "../src/lib/one-click.ts";

it("acts on a click and on the keyboard, not on the rest of a double or triple click", () => {
  const act = vi.fn();
  const onClick = oneClick(act);
  for (const detail of [1, 2, 3]) onClick({ detail });
  expect(act).toHaveBeenCalledTimes(1);
  onClick({ detail: 0 });
  onClick({ detail: 0 });
  onClick({ detail: 1 });
  expect(act).toHaveBeenCalledTimes(4);
});
