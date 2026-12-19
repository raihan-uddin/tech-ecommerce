import { z } from "@medusajs/framework/zod";

// Filter landing page bodies (issues 311, 859). Text rules (plain text, length, Latin digits,
// both languages of the intro) are the shared `filter_page` schema, checked in the routes.

const id = z.string().min(1).max(100);
const intro = z.object({ en: z.string(), bn: z.string() }).strict();
const pair = z.object({ en: z.string(), bn: z.string() }).strict();

const fields = {
  seo_title: pair.nullable().optional(),
  h1: pair.nullable().optional(),
  seo_description: pair.nullable().optional(),
  published: z.boolean().optional(),
  target_query: z.string().nullable().optional(),
  search_volume: z.number().int().min(0).max(100_000_000).nullable().optional(),
  demand_notes: z.string().nullable().optional(),
};

export const CreateFilterPageBody = z
  .object({
    category_id: id,
    brand_id: id.optional(),
    attribute_id: id.optional(),
    value: z.string().min(1).max(80).optional(),
    intro,
    ...fields,
  })
  .strict()
  .superRefine((body, ctx) => {
    const brand = body.brand_id !== undefined;
    const attribute = body.attribute_id !== undefined || body.value !== undefined;
    if (brand === attribute) {
      ctx.addIssue({
        code: "custom",
        message: "Choose a brand or an attribute value.",
      });
    }
    if ((body.attribute_id === undefined) !== (body.value === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Send the attribute and its value together.",
      });
    }
  });

export const UpdateFilterPageBody = z
  .object({
    intro: intro.optional(),
    // An attribute page's address (`4mp`); the old one gets a 301. Checked in the workflow.
    slug: z.string().trim().min(1).max(80).optional(),
    ...fields,
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send a field to change.");
