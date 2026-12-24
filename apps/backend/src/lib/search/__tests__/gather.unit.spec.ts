import { BULK_EVENT_PRIORITY, eventPriority } from "../../event-priority";
import { memoryDirtyProducts } from "../dirty";

describe("products marked for the search index (issue 2105)", () => {
  it("an id leaves only when its part is done; marked again meanwhile, it waits again", async () => {
    const set = memoryDirtyProducts();
    await set.add(["a", "b", "c"]);
    await set.add(["a"]);
    expect(await set.waiting()).toBe(3);
    expect(await set.take(2)).toEqual(["a", "b"]);
    await set.add(["a"]); // changed again while its part is written
    await set.done(["a", "b"]);
    expect(await set.take(5)).toEqual(["c", "a"]);
    await set.back(["c"]); // not written
    await set.done(["a"]);
    expect(await set.waiting()).toBe(1);
    expect(await set.take(5)).toEqual(["c"]);
    // The process stopped here: the next run finds the part again.
    await set.recover();
    expect(await set.take(5)).toEqual(["c"]);
  });

  it("one run at a time", async () => {
    const set = memoryDirtyProducts();
    const release = await set.lock();
    expect(release).not.toBeNull();
    expect(await set.lock()).toBeNull();
    await release!();
    expect(await set.lock()).not.toBeNull();
  });
});

describe("event priorities (issue 2105)", () => {
  it("bulk catalogue events go after everything else; a sale's reservation does not", () => {
    for (const name of [
      "product.created",
      "product.updated",
      "product.deleted",
      "product-variant.updated",
      "product-category.updated",
      "inventory-item.updated",
      "inventory-level.updated",
      "inventory.inventory-level.created",
      "inventory.inventory-item.updated",
      "price-list.prices_updated",
    ]) {
      expect([name, eventPriority(name)]).toEqual([name, BULK_EVENT_PRIORITY]);
    }
    for (const name of [
      "order.placed",
      "order.canceled",
      "order.updated",
      "payment.captured",
      "shipment.created",
      "delivery.created",
      "inventory.reservation-item.created",
      "reservation-item.deleted",
      "invite.created",
      "auth.password_reset",
      "productive.thing",
    ]) {
      expect([name, eventPriority(name)]).toEqual([name, undefined]);
    }
    expect(BULK_EVENT_PRIORITY).toBeGreaterThan(100); // Medusa's default
  });
});
