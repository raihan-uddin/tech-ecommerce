import { oneClick } from "../one-click";

it("acts on a click and on the keyboard, not on the rest of a double or triple click", () => {
  const act = jest.fn();
  const onClick = oneClick(act);
  for (const detail of [1, 2, 3]) onClick({ detail });
  expect(act).toHaveBeenCalledTimes(1);
  onClick({ detail: 0 });
  onClick({ detail: 0 });
  onClick({ detail: 1 });
  expect(act).toHaveBeenCalledTimes(4);
});
