import { BULK_EVENT_PRIORITY, eventPriority } from "../../event-priority";
import { memoryDirtyProducts, refusedWait } from "../dirty";
import { MeiliError, noAnswer } from "../meili";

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

  it("a refused product waits on its own, longer each time, and is tried at once when it changes", async () => {
    const set = memoryDirtyProducts();
    await set.add(["bad", "good"]);
    expect(await set.take(5)).toEqual(["bad", "good"]);
    await set.done(["good"]);
    expect(await set.refuse(["bad"], 1000)).toEqual([1]);
    expect(await set.waiting()).toBe(0); // it holds back nobody
    await set.due(1000 + refusedWait(1) - 1);
    expect(await set.take(5)).toEqual([]);
    await set.due(1000 + refusedWait(1));
    expect(await set.take(5)).toEqual(["bad"]);
    expect(await set.refuse(["bad"], 100_000)).toEqual([2]); // second refusal: twice as long
    await set.due(100_000 + refusedWait(1));
    expect(await set.take(5)).toEqual([]);
    await set.add(["bad"]); // a new change
    expect(await set.take(5)).toEqual(["bad"]);
    await set.done(["bad"]); // written: forgotten
    await set.due(Number.MAX_SAFE_INTEGER);
    expect(await set.take(5)).toEqual([]);
    expect([1, 2, 3, 7, 30].map(refusedWait)).toEqual([
      60_000, 120_000, 240_000, 3_600_000, 3_600_000,
    ]);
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

describe("whose fault a failed write is (issue 2105)", () => {
  it("the whole run's: no connection, a time limit, a 5xx, a wrong key, no index, too many requests", () => {
    const fetchFailed = Object.assign(new TypeError("fetch failed"), {});
    const timeLimit = Object.assign(new Error("The operation was aborted"), {
      name: "TimeoutError",
    });
    for (const err of [
      fetchFailed,
      timeLimit,
      new MeiliError("meilisearch task 7 timed out"),
      new MeiliError("meilisearch POST /indexes/p/documents → 503 "),
      new MeiliError("meilisearch POST /indexes/p/documents → 401 missing_authorization_header"),
      new MeiliError("meilisearch POST /indexes/p/documents → 403 invalid_api_key"),
      new MeiliError("meilisearch POST /indexes/p/documents → 404 index_not_found"),
      new MeiliError("meilisearch POST /indexes/p/documents → 429 too_many_requests"),
      new MeiliError("meilisearch task 7 failed: no_space_left_on_device"),
    ])
      expect([err.message, noAnswer(err)]).toEqual([err.message, true]);
  });
  it("not the run's: the server refuses the documents, or our own code fails on one product", () => {
    for (const err of [
      new MeiliError("meilisearch task 7 failed: invalid_document_id"),
      new MeiliError("meilisearch POST /indexes/p/documents → 400 bad_request"),
      new TypeError("Cannot read properties of undefined (reading 'title')"),
      new Error("no such column"),
      undefined,
    ])
      expect([err?.message, noAnswer(err)]).toEqual([err?.message, false]);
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
      "reservation-item.deleted",
      "invite.created",
      "auth.password_reset",
      "productive.thing",
    ]) {
      expect([name, eventPriority(name)]).toEqual([name, undefined]);
    }
    // A sale's reservation is sent as "internal" (last of all in Medusa): the normal priority.
    for (const name of ["created", "updated", "deleted"])
      expect(eventPriority(`inventory.reservation-item.${name}`)).toBe(100);
    expect(BULK_EVENT_PRIORITY).toBeGreaterThan(100); // Medusa's default
  });
});
