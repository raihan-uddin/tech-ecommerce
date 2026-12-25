import { logger } from "@medusajs/framework/logger";
import { register } from "../../../instrumentation";

it("the log gets no statement, and an info line no email or phone number", () => {
  const written: string[] = [];
  const keep = (entry: unknown) =>
    void written.push(entry instanceof Error ? entry.message : String(entry));
  const real = { info: logger.info, warn: logger.warn, error: logger.error };
  Object.assign(logger, { info: keep, warn: keep, error: keep });
  try {
    register();
    logger.info("Customer with email: rahim@shop.test, already exists.");
    logger.info("Customer with phone: 01712345678, already exists.");
    logger.info("Server is ready on port: 9000");
    logger.info("Run of 2026-12-25 07:53 for 01712345678");
    const line = `report failed: insert into "cart" ("n") values ('Rahim') - refused`;
    logger.warn(line);
    logger.error(line);
  } finally {
    Object.assign(logger, real);
  }
  const cleaned = "report failed: Database error, table cart: refused";
  expect(written).toEqual([
    "Customer with email: [email], already exists.",
    "Customer with phone: [number], already exists.",
    "Server is ready on port: 9000",
    "Run of 2026-12-25 07:53 for [number]",
    cleaned,
    cleaned,
  ]);
});
