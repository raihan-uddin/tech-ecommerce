import { z } from "@medusajs/framework/zod";

// "X vs Y" comparison bodies (issue 194). The verdict's own rules (plain text, length, both
// languages) and the author link are checked in lib/comparisons.

const handle = z.string().trim().min(1).max(200);
const fields = {
  verdict: z.object({ en: z.string(), bn: z.string() }).strict(),
  author_name: z.string().trim().min(1).max(100),
  author_url: z.string().max(500).nullable().optional(),
  // The page's written content (issue 194); its shape and limits are checked by checkedContent.
  content: z.record(z.string(), z.unknown()).nullable().optional(),
  published: z.boolean().default(false),
};

export const CreateComparisonBody = z
  .object({ product_a: handle, product_b: handle, ...fields })
  .strict();
export const UpdateComparisonBody = z.object(fields).strict();
