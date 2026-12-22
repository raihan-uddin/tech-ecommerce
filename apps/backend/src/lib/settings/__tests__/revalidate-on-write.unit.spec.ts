import { EventEmitter } from "node:events";

jest.mock("../revalidate", () => ({ revalidateStorefront: jest.fn(async () => true) }));

import { revalidateStorefront } from "../revalidate";
import { revalidateSettingsAfterWrite } from "../revalidate-on-write";

// A delivery fee changed on Medusa's shipping-option screen drops the storefront's `settings`
// cache (issue 1544), only when the write succeeded.

const logger = { warn: jest.fn() };
const run = (statusCode: number) => {
  const res = Object.assign(new EventEmitter(), { statusCode });
  const req = { scope: { resolve: () => logger } };
  const next = jest.fn();
  revalidateSettingsAfterWrite(req as never, res as never, next);
  expect(next).toHaveBeenCalledTimes(1);
  // Nothing before the response is sent.
  expect(revalidateStorefront).not.toHaveBeenCalled();
  res.emit("finish");
};

describe("revalidateSettingsAfterWrite (issue 1544)", () => {
  beforeEach(() => jest.mocked(revalidateStorefront).mockClear());

  it("a saved shipping option revalidates the storefront settings", () => {
    run(200);
    expect(revalidateStorefront).toHaveBeenCalledWith(["settings"], logger);
  });

  it("a refused write changes nothing on the storefront", () => {
    for (const status of [400, 403, 404, 500]) run(status);
    expect(revalidateStorefront).not.toHaveBeenCalled();
  });
});
