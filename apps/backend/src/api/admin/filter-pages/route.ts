import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import {
  listFacetChoices,
  listFilterPageViews,
  type FilterPageIntro,
  type TextPair,
} from "../../../lib/filter-pages";
import { validateContent } from "../../../lib/page-content";
import {
  createFilterPageWorkflow,
  type CreateData,
  type UpdatePatch,
} from "../../../workflows/filter-page/filter-page-admin";
import type { CreateFilterPageBody } from "./validators";

type ContentBody = {
  intro?: { en: string; bn: string };
  seo_title?: { en: string; bn: string } | null;
  h1?: { en: string; bn: string } | null;
  seo_description?: { en: string; bn: string } | null;
  published?: boolean;
  target_query?: string | null;
  search_volume?: number | null;
  demand_notes?: string | null;
};

const CONTENT_KEYS = [
  "intro",
  "seo_title",
  "h1",
  "seo_description",
  "published",
  "target_query",
  "search_volume",
  "demand_notes",
] as const;

/** Both languages empty means "use the template". One empty language keeps the template there. */
function cleanPair(value: { en: string; bn: string } | null | undefined): TextPair | null {
  if (!value || (!value.en && !value.bn)) return null;
  return { en: value.en, bn: value.bn };
}

function cleanText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const text = value.trim();
  return text ? text : null;
}

/** The text fields, checked with the shared `filter_page` rules. A refusal is a 400. */
export function checkedContent(body: ContentBody): ContentBody {
  const input: Record<string, unknown> = {};
  for (const key of CONTENT_KEYS) {
    if (body[key] !== undefined) input[key] = body[key];
  }
  const check = validateContent("filter_page", input);
  if (!check.ok) throw new MedusaError(MedusaError.Types.INVALID_DATA, check.error);
  return check.value as ContentBody;
}

/** A create always stores every column. Omitted overrides and demand fields are empty. */
export function createColumns(body: ContentBody): Omit<CreateData, "category_id"> {
  const value = checkedContent(body);
  if (!value.intro) throw new MedusaError(MedusaError.Types.INVALID_DATA, "write this text");
  return {
    intro: value.intro as FilterPageIntro,
    seo_title: cleanPair(value.seo_title),
    h1: cleanPair(value.h1),
    seo_description: cleanPair(value.seo_description),
    published: value.published ?? true,
    target_query: cleanText(value.target_query),
    search_volume: value.search_volume ?? null,
    demand_notes: cleanText(value.demand_notes),
  };
}

/** An update replaces only the fields that were sent. */
export function updatePatch(body: ContentBody): UpdatePatch {
  const value = checkedContent(body);
  const patch: UpdatePatch = {};
  if (value.intro) patch.intro = value.intro;
  if ("seo_title" in value) patch.seo_title = cleanPair(value.seo_title);
  if ("h1" in value) patch.h1 = cleanPair(value.h1);
  if ("seo_description" in value) patch.seo_description = cleanPair(value.seo_description);
  if ("published" in value && value.published !== undefined) patch.published = value.published;
  if ("target_query" in value) patch.target_query = cleanText(value.target_query);
  if ("search_volume" in value) patch.search_volume = value.search_volume ?? null;
  if ("demand_notes" in value) patch.demand_notes = cleanText(value.demand_notes);
  return patch;
}

/**
 * GET /admin/filter-pages?category_id= (`catalogue.view`; issues 311, 859): the filter landing
 * pages, oldest first, each with its category, brand or attribute, site path and whether the
 * shop shows it now (`live`). With `category_id`, that category's pages and the attribute values
 * staff can turn into a page (`facets`).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const categoryId = req.query.category_id;
  if (categoryId !== undefined && (typeof categoryId !== "string" || !categoryId)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category_id must be one id");
  }
  const filter_pages = await listFilterPageViews(
    req.scope,
    categoryId ? { category_id: categoryId } : {},
  );
  const facets = categoryId ? await listFacetChoices(req.scope, categoryId) : undefined;
  res.json(facets ? { filter_pages, facets } : { filter_pages });
}

/**
 * POST /admin/filter-pages (`catalogue.edit`, or `catalogue.edit_content` with `content.publish`):
 * a new landing page for one brand or one attribute value. Refused (400) when that page already
 * exists, or the address is already a category or a brand. Audited as `filter_page.create`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateFilterPageBody>>,
  res: MedusaResponse,
) {
  const body = req.validatedBody;
  const columns = createColumns(body);
  const data: CreateData = body.brand_id
    ? { category_id: body.category_id, brand_id: body.brand_id, ...columns }
    : {
        category_id: body.category_id,
        attribute_id: body.attribute_id,
        value: body.value,
        ...columns,
      };
  const { result } = await createFilterPageWorkflow(req.scope).run({
    input: { data, actor: auditActor(req) },
  });
  res.status(201).json({ filter_page: result });
}
