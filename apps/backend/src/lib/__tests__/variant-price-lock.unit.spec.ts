import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { PRICES_BUSY_MESSAGE, withVariantPriceLock } from "../variant-price-lock";

type Execute = (key: string, job: () => Promise<unknown>) => Promise<unknown>;
const setup = (execute: Execute) => {
  const warn = jest.fn();
  const services: Record<string, unknown> = {
    [Modules.LOCKING]: { execute },
    [ContainerRegistrationKeys.LOGGER]: { warn },
  };
  return { warn, container: { resolve: (k: string) => services[k] } as unknown as MedusaContainer };
};

describe("withVariantPriceLock (issue 2435)", () => {
  it("takes every key once, in one order, with its own prefix", async () => {
    const keys: string[] = [];
    const { container } = setup((key, job) => (keys.push(key), job()));
    await expect(withVariantPriceLock(container, ["b", "a", "b"], async () => 7)).resolves.toBe(7);
    expect(keys).toEqual(["variant-price:a", "variant-price:b"]);
  });

  it("no lock (Redis away, or taken): 409, and nothing is saved", async () => {
    const { container } = setup(() => Promise.reject(new Error("Timed-out acquiring lock.")));
    const save = jest.fn();
    await expect(withVariantPriceLock(container, "a", save)).rejects.toMatchObject({
      status: 409,
      message: PRICES_BUSY_MESSAGE,
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("the lock lost while it was saved: the save's answer counts", async () => {
    const { container, warn } = setup(async (_, job) => {
      await job();
      throw new Error("Lost the lock");
    });
    await expect(withVariantPriceLock(container, "a", async () => "saved")).resolves.toBe("saved");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a save that fails: its own error", async () => {
    const { container } = setup((_, job) => job());
    const failed = withVariantPriceLock(container, "a", () => Promise.reject(new Error("no")));
    await expect(failed).rejects.toThrow("no");
  });
});
