import { auditRowsWithRetry, recordAuditWithRetry } from "../record";

describe("a lost entry (every try failed)", () => {
  const lose = async (entity_id: string | null) => {
    const write = jest.fn().mockRejectedValue(new Error("no connection for 01700000000"));
    const logger = { error: jest.fn(), warn: jest.fn() };
    const container = {
      resolve: (key: string) => (key === "logger" ? logger : { createAuditEntries: write }),
    } as unknown as Parameters<typeof recordAuditWithRetry>[0];
    const result = await recordAuditWithRetry(
      container,
      {
        actor: { user_id: null, role: null, ip: "192.0.2.1" },
        action: "stock.adjust",
        entity_type: "inventory_level",
        entity_id,
        before: { stocked_quantity: 5 },
        after: { stocked_quantity: 7 },
      },
      [0],
    );
    expect(result).toBe("lost"); // never throws
    expect(write).toHaveBeenCalledTimes(3); // two tries, the minimal entry, and nothing after it
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/0170|192\.0/);
    return logger.error.mock.calls[0]![0] as string;
  };
  const line = "[audit] ALERT: entry lost after 3 attempts: action=stock.adjust id=";

  it("logs one alert line with the action, the record id and the number of entries only", async () => {
    expect(await lose("iitem_01A:sloc_01B")).toBe(`${line}iitem_01A:sloc_01B entries=1`);
  });

  it.each([null, "01700000000", "someone@example.test", "a name"])(
    "leaves out what is not a record id: %s",
    async (id) => expect(await lose(id)).toBe(`${line}none entries=1`),
  );
});

it.each([
  [["iitem_01A", "iitem_01B", "iitem_01C"], "none"],
  [["plist_01A", "plist_01A", "plist_01A"], "plist_01A"],
])(
  "a lost save with several entries says how many, and the record when it is one (%#)",
  async (ids, id) => {
    const logger = { error: jest.fn(), warn: jest.fn() };
    const createAuditEntries = jest.fn().mockRejectedValue(new Error("down"));
    const container = {
      resolve: (k: string) => (k === "logger" ? logger : { createAuditEntries }),
    };
    const entry = { actor: { user_id: null, role: null }, action: "stock.batch", entity_type: "x" };
    const entries = ids.map((entity_id) => ({ ...entry, entity_id }));
    expect(await auditRowsWithRetry(container as never, entries, [])).toBe("lost");
    expect(logger.error.mock.calls).toEqual([
      [`[audit] ALERT: entry lost after 2 attempts: action=stock.batch id=${id} entries=3`],
    ]);
  },
);

it.each([
  ["p".repeat(101), null],
  ["iitem_01A:sloc_01B", "iitem_01A:sloc_01B"],
])("the minimal entry leaves out an id that is too long to store (%#)", async (entity_id, kept) => {
  const write = jest.fn().mockRejectedValueOnce(new Error("too long")).mockResolvedValue([]);
  const container = { resolve: () => ({ createAuditEntries: write }) };
  const result = await recordAuditWithRetry(
    container as never,
    { actor: { user_id: null, role: null }, action: "x.delete", entity_type: "x", entity_id },
    [],
  );
  expect(result).toBe("minimal");
  expect(write.mock.calls[1]![0]).toMatchObject([
    { entity_id: kept, after: { _unstorable: true } },
  ]);
});
