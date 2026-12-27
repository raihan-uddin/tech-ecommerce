import type { MedusaResponse } from "@medusajs/framework/http";
import { untilAnswered } from "../until-answered";

const response = (writableEnded: boolean) =>
  ({ writableEnded, end: () => undefined }) as unknown as MedusaResponse;

describe("untilAnswered", () => {
  it("waits for the answer", async () => {
    const res = response(false);
    let over = false;
    const wait = untilAnswered(res, 60_000, () => undefined).then(() => (over = true));
    await new Promise(setImmediate);
    expect(over).toBe(false);
    res.end();
    await wait;
  });

  it("answered before its turn came: runs nothing and holds the lock no longer", async () => {
    const go = jest.fn();
    await untilAnswered(response(true), 60_000, go);
    expect(go).not.toHaveBeenCalled();
  });
});
