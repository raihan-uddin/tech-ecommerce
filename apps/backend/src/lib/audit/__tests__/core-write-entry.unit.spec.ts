import { AUDIT_LOG_MODULE } from "../../../modules/audit-log";
import { auditBody, auditCoreWrites } from "../core-writes";

/** Sends one change through the audit and returns the entries it writes. */
async function saved(method: string, originalUrl: string, body: unknown) {
  const write = jest.fn().mockResolvedValue([]);
  const logger = { warn: jest.fn(), error: jest.fn() };
  const scope = {
    resolve: (key: string) =>
      key === AUDIT_LOG_MODULE
        ? { createAuditEntries: write }
        : key === "logger"
          ? logger
          : { graph: async () => ({ data: [] }) },
  };
  const res = { statusCode: 200, locals: {} as { auditWritten?: unknown }, end: jest.fn() };
  const req = { method, originalUrl, url: originalUrl, get: () => undefined, body, scope };
  await auditCoreWrites(req as never, res as never, jest.fn());
  res.end();
  await res.locals.auditWritten;
  expect(write).toHaveBeenCalledTimes(1);
  return { entries: write.mock.calls[0]![0] as object[], logger };
}

const unreadable = () =>
  Object.defineProperty({}, "metadata", {
    enumerable: true,
    get: () => {
      throw new RangeError("private");
    },
  });

it.each([
  ["/admin/product-categories", "product-categories.create", "product-categories"],
  ["/admin/products/batch", "price.batch", "product_variant"],
])(
  "%s: an entry that cannot be made is written without its values",
  async (path, action, entity_type) => {
    const { entries, logger } = await saved("POST", path, unreadable());
    expect(entries).toMatchObject([
      { action, entity_type, entity_id: null, before: null, after: { _unstorable: true } },
    ]);
    expect(logger.warn.mock.calls).toEqual([
      ["[audit] entry without its values: error=RangeError"],
    ]);
  },
);

it("an entry that can be made has its values", async () => {
  const { entries, logger } = await saved("POST", "/admin/product-categories", { rank: 1 });
  expect(entries).toMatchObject([{ after: { rank: 1 } }]);
  expect(logger.warn).not.toHaveBeenCalled();
});

it("personal data is found at every level, also very deep", () => {
  const nest = (core: unknown) => {
    let body = core;
    for (let i = 0; i < 100_000; i++) body = i % 2 ? [body] : { a: body };
    return { metadata: body };
  };
  const plain = nest("x");
  expect(auditBody("/admin/x", plain)).toBe(plain);
  expect(auditBody("/admin/x", nest({ phone: "x" }))).toEqual({
    fields: ["metadata"],
  });
});
