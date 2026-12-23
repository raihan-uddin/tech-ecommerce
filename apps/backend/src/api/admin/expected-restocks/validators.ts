import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { isCalendarDay, shopToday } from "../../../lib/expected-restock";

const quantity = z.number().int().min(1).max(100_000);
/** A calendar day, today or later: the shop never shows "Expected" with a day that has passed. */
const expected_date = z
  .string()
  .refine(isCalendarDay, "Enter the expected date as YYYY-MM-DD.")
  .refine((v) => v >= shopToday(), "The expected date cannot be in the past.");
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable();

const fields = {
  quantity,
  expected_date,
  supplier_name: text(200).optional(),
  reference: text(100).optional(),
};

export const CreateExpectedRestockBody = z
  .object({ variant_id: z.string().min(1), ...fields })
  .strict();

export const UpdateExpectedRestockBody = z
  .object(fields)
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to change.");

/** `quantity`: the units that arrived, when not the record's own quantity. */
export const ReceiveExpectedRestockBody = z
  .object({ location_id: z.string().min(1), quantity: quantity.optional() })
  .strict();

export const ListExpectedRestocksQuery = z.object({
  product_id: z.string().min(1).optional(),
  variant_id: z.string().min(1).optional(),
  status: z.enum(["open", "received", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** The parsed value, or a 400 with the first problem. */
export function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const where = issue.path.join(".");
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    where ? `${where}: ${issue.message}` : issue.message,
  );
}
