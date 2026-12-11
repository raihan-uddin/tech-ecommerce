import { z } from "@medusajs/framework/zod";

// Filter landing page bodies (issues 311, 859). The intro's own rules (plain text, length, both
// languages) are the shared `filter_page` schema, checked in the routes with lib/page-content.

const id = z.string().min(1).max(100);
const intro = z.object({ en: z.string(), bn: z.string() }).strict();

export const CreateFilterPageBody = z.object({ category_id: id, brand_id: id, intro }).strict();
export const UpdateFilterPageBody = z.object({ intro }).strict();
