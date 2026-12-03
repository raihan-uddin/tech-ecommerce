import { z } from "@medusajs/framework/zod";

/** A count sheet as CSV text (the admin reads the chosen file in the browser). */
const csv = z.string().min(1).max(2_000_000);

export const PreviewStockCountBody = z.object({ csv }).strict();
/** `token` comes from the preview: the apply is refused if the diff is no longer the same. */
export const ApplyStockCountBody = z.object({ csv, token: z.string().length(64) }).strict();
