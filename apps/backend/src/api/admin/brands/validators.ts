import { z } from "@medusajs/framework/zod";
import { ExpectedUpdatedAt } from "../../../lib/brand-stale-write";

// Brands admin bodies (#299). description is {en, bn}; handle is the /brand/{handle} slug.

const handle = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lower-case letters, digits and single dashes");

/** An absolute http(s) URL only: no javascript:, data: or other schemes (#689 review). */
const httpUrl = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .url()
    .refine((v) => /^https?:\/\//i.test(v), "Use an http:// or https:// address");

const fields = {
  name: z.string().trim().min(1).max(100),
  handle,
  logo_url: httpUrl(1000).nullable(),
  description: z
    .object({ en: z.string().max(5000), bn: z.string().max(5000) })
    .strict()
    .nullable(),
  website: httpUrl(500).nullable(),
  is_active: z.boolean(),
  rank: z.number().int().min(0).max(1_000_000),
};

/** A URL slug from a brand name ("TP-Link" → "tp-link"). */
export function toHandle(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const CreateBrandBody = z
  .object({ ...fields, handle: handle.optional() })
  .partial()
  .required({ name: true })
  .strict();

export const UpdateBrandBody = z
  .object({ ...fields, expected_updated_at: ExpectedUpdatedAt })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== "expected_updated_at"), {
    message: "Send at least one field",
  });
