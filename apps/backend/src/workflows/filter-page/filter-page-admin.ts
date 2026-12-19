import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  attributePageSlug,
  canonicalNumber,
  listFacetChoices,
  listFilterPageViews,
  MAX_FILTER_PAGES,
  type FilterPageIntro,
  type FilterPageView,
  type TextPair,
} from "../../lib/filter-pages";
import { categoryPublicPaths, type CategoryHandleRow } from "../../lib/redirects";
import { revalidateStorefront } from "../../lib/settings/revalidate";
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import type AttributeModuleService from "../../modules/attribute/service";
import { BRAND_MODULE } from "../../modules/brand";
import type BrandModuleService from "../../modules/brand/service";
import { FILTER_PAGE_MODULE } from "../../modules/filter-page";
import type FilterPageModuleService from "../../modules/filter-page/service";
import { syncSlugRedirectsStep } from "../redirect/redirect-admin";

// Filter landing pages admin (issues 311, 859). Every write records an audit entry (fail-closed)
// and then drops the storefront's cached list, so the page, the menus and the sitemap follow.
// Adding a page removes an old redirect on its address; deleting one leaves a 301 to its category
// (issue 1126). Both are undone with the write.

const pages = (c: MedusaContainer) => c.resolve<FilterPageModuleService>(FILTER_PAGE_MODULE);
/** An address segment staff may type (technical-seo-spec §2). */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);
const missing = (message: string) => new MedusaError(MedusaError.Types.NOT_FOUND, message);

/** What an audit entry shows: the handles as they were at the time, and the text. */
const snapshot = (p: FilterPageView) => ({
  category_id: p.category_id,
  brand_id: p.brand_id,
  attribute_id: p.attribute_id,
  attribute_value: p.attribute_value,
  category: p.category?.handle ?? null,
  brand: p.brand?.handle ?? null,
  attribute: p.attribute?.key ?? null,
  value: p.attribute?.value ?? null,
  slug: p.slug,
  published: p.published,
  intro: p.intro,
  seo_title: p.seo_title,
  h1: p.h1,
  seo_description: p.seo_description,
  target_query: p.target_query,
  search_volume: p.search_volume,
  demand_notes: p.demand_notes,
});

/** The columns a write replaces as a whole. Null clears an override or a demand field. */
type Columns = {
  intro: FilterPageIntro;
  seo_title: TextPair | null;
  h1: TextPair | null;
  seo_description: TextPair | null;
  published: boolean;
  target_query: string | null;
  search_volume: number | null;
  demand_notes: string | null;
};

const columnsOf = (p: FilterPageView): Columns => ({
  intro: p.intro,
  seo_title: p.seo_title,
  h1: p.h1,
  seo_description: p.seo_description,
  published: p.published,
  target_query: p.target_query,
  search_volume: p.search_volume,
  demand_notes: p.demand_notes,
});

async function viewOf(container: MedusaContainer, id: string): Promise<FilterPageView> {
  const [view] = await listFilterPageViews(container, { id });
  if (!view) throw missing("Filter page not found");
  return view;
}

const revalidateStep = createStep(
  "revalidate-storefront-filter-pages",
  async (_input: Record<string, never>, { container }) => {
    // Best effort (never throws): the storefront's own cache lifetime applies otherwise.
    await revalidateStorefront(
      ["listing"],
      container.resolve<Logger>(ContainerRegistrationKeys.LOGGER),
    );
    return new StepResponse(undefined);
  },
);

export type CreateData = {
  category_id: string;
  brand_id?: string;
  attribute_id?: string;
  value?: string;
} & Columns;

type CreateInput = { data: CreateData; actor: AuditActor };

/** The attribute value as this category already knows it, or a refusal. */
async function attributeValue(
  container: MedusaContainer,
  categoryId: string,
  attributeId: string,
  raw: string,
): Promise<{ value: string; slug: string }> {
  const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const [attribute] = await attributes.listAttributes(
    { id: attributeId },
    { select: ["id", "key", "type", "unit"], take: 1 },
  );
  if (!attribute) throw missing("Attribute not found");
  const [link] = await attributes.listCategoryAttributes(
    { category_id: categoryId, attribute_id: attributeId },
    { select: ["is_facet"], take: 1 },
  );
  if (!link || link.is_facet === false) {
    throw invalid("This attribute is not a filter on that category.");
  }
  let value = raw.trim();
  if (attribute.type === "number") {
    const n = canonicalNumber(value);
    if (n === null) throw invalid("Use a number, such as 4 or 16.");
    value = n;
  }
  if (attribute.type === "boolean" && value !== "true" && value !== "false") {
    throw invalid("Use true or false.");
  }
  const choices = await listFacetChoices(container, categoryId);
  const known = choices.find((c) => c.id === attributeId)?.values.some((v) => v.value === value);
  if (!known) throw invalid("That value is not on this category.");
  const slug = attributePageSlug(attribute.key, value, attribute.unit);
  if (!slug) throw invalid("That value cannot be a page address.");
  return { value, slug };
}

async function assertAddressFree(
  container: MedusaContainer,
  categoryId: string,
  slug: string,
  exceptId?: string,
) {
  const categories = (await container
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      {},
      { select: ["id", "handle", "parent_category_id", "is_active", "is_internal"], take: null },
    )) as CategoryHandleRow[];
  const paths = categoryPublicPaths(categories);
  const categoryPath = paths.get(categoryId);
  if (!categoryPath) throw missing("Category not found");
  const wanted = `${categoryPath}/${slug}`;
  if ([...paths.values()].includes(wanted)) {
    throw invalid("That address is already a category.");
  }
  const brands = await container
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands({}, { select: ["handle"], take: null });
  if (brands.some((b) => b.handle === slug)) {
    throw invalid("That address is already a brand.");
  }
  const existing = await listFilterPageViews(container, { category_id: categoryId });
  if (existing.some((p) => p.slug === slug && p.id !== exceptId)) {
    throw invalid("This category already has a page at that address.");
  }
}

const createFilterPageStep = createStep(
  "create-filter-page",
  async ({ data }: CreateInput, { container }) => {
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories({ id: data.category_id }, { select: ["id"], take: 1 });
    if (!category) throw missing("Category not found");

    const row: {
      category_id: string;
      brand_id: string | null;
      attribute_id: string | null;
      attribute_value: string | null;
      slug: string | null;
    } & Columns = {
      category_id: data.category_id,
      brand_id: null,
      attribute_id: null,
      attribute_value: null,
      slug: null,
      intro: data.intro,
      seo_title: data.seo_title,
      h1: data.h1,
      seo_description: data.seo_description,
      published: data.published,
      target_query: data.target_query,
      search_volume: data.search_volume,
      demand_notes: data.demand_notes,
    };

    if (data.brand_id) {
      const [brand] = await container
        .resolve<BrandModuleService>(BRAND_MODULE)
        .listBrands({ id: data.brand_id }, { select: ["id"], take: 1 });
      if (!brand) throw missing("Brand not found");
      const taken = await pages(container).listFilterPages(
        { category_id: data.category_id, brand_id: data.brand_id },
        { select: ["id"], take: 1 },
      );
      if (taken.length) throw invalid("This category already has a page for that brand.");
      row.brand_id = data.brand_id;
    } else {
      const { value, slug } = await attributeValue(
        container,
        data.category_id,
        data.attribute_id!,
        data.value!,
      );
      // The same value is a clearer refusal than "that address", which is for a different filter
      // whose slug happens to match.
      const taken = await pages(container).listFilterPages(
        { category_id: data.category_id, attribute_id: data.attribute_id, attribute_value: value },
        { select: ["id"], take: 1 },
      );
      if (taken.length) throw invalid("This category already has a page for that value.");
      await assertAddressFree(container, data.category_id, slug);
      row.attribute_id = data.attribute_id!;
      row.attribute_value = value;
      row.slug = slug;
    }

    const count = await pages(container).listAndCountFilterPages({}, { select: ["id"], take: 1 });
    if (count[1] >= MAX_FILTER_PAGES) throw invalid("The filter page list is full.");

    const created = await pages(container).createFilterPages(row);
    return new StepResponse(await viewOf(container, created.id), created.id);
  },
  async (id, { container }) => {
    if (id) await pages(container).deleteFilterPages(id);
  },
);

export const createFilterPageWorkflow = createWorkflow(
  "create-filter-page",
  (input: CreateInput) => {
    const created = createFilterPageStep(input);
    recordAuditStep(
      transform({ input, created }, ({ input, created }) => ({
        actor: input.actor,
        action: "filter_page.create",
        entity_type: "filter_page",
        entity_id: created.id,
        after: snapshot(created),
      })),
    );
    // The storefront redirects before it looks for a page, so a page the shop shows wins its
    // address back. A page that is not shown yet keeps the redirect (as a draft category does).
    // Unpublished still has the address: the shop shows it as noindex.
    syncSlugRedirectsStep(
      transform({ input, created }, ({ input, created }) => ({
        moves: [],
        livePaths: created.live && created.path ? [created.path] : [],
        actor: input.actor,
      })),
    );
    // After the audit, so a failed audit rolls the write back and does not refresh the cache.
    revalidateStep({});
    return new WorkflowResponse(created);
  },
);

/** `slug` is an attribute page's address; a brand page's is the brand handle. */
export type UpdatePatch = Partial<Columns> & { slug?: string };
type UpdateInput = { id: string; patch: UpdatePatch; actor: AuditActor };

const updateFilterPageStep = createStep(
  "update-filter-page",
  async ({ id, patch }: UpdateInput, { container }) => {
    const before = await viewOf(container, id);
    const [stored] = await pages(container).listFilterPages({ id }, { select: ["slug"], take: 1 });
    const previous = { id, ...columnsOf(before), slug: (stored?.slug as string | null) ?? null };
    const { slug, ...columns } = patch;
    const update: UpdatePatch = { ...columns };
    if (slug !== undefined && slug !== before.slug) {
      if (!before.attribute_id) {
        throw invalid("A brand page's address is the brand's handle. Change it on the brand.");
      }
      if (!SLUG.test(slug)) {
        throw invalid("Use lowercase letters, digits and single hyphens, such as 4mp.");
      }
      await assertAddressFree(container, before.category_id, slug, id);
      update.slug = slug;
    }
    await pages(container).updateFilterPages({ id, ...update });
    return new StepResponse({ before, after: await viewOf(container, id) }, previous);
  },
  async (previous, { container }) => {
    if (previous) await pages(container).updateFilterPages(previous);
  },
);

export const updateFilterPageWorkflow = createWorkflow(
  "update-filter-page",
  (input: UpdateInput) => {
    const result = updateFilterPageStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "filter_page.update",
        entity_type: "filter_page",
        entity_id: input.id,
        before: snapshot(result.before),
        after: snapshot(result.after),
      })),
    );
    // A new address: the old one (and every older address that pointed at it) moves with a 301
    // in one hop, and a redirect on the new address is removed while the shop shows the page.
    syncSlugRedirectsStep(
      transform({ input, result }, ({ input, result }) => {
        const from = result.before.path;
        const to = result.after.path;
        const moved = !!from && !!to && from !== to;
        return {
          moves: moved ? [{ from_path: from, to_path: to }] : [],
          livePaths: moved && result.after.live ? [to] : [],
          actor: input.actor,
        };
      }),
    );
    revalidateStep({});
    return new WorkflowResponse(transform({ result }, ({ result }) => result.after));
  },
);

type DeleteInput = { id: string; actor: AuditActor };

const deleteFilterPageStep = createStep(
  "delete-filter-page",
  async ({ id }: DeleteInput, { container }) => {
    const before = await viewOf(container, id);
    await pages(container).softDeleteFilterPages(id);
    return new StepResponse(before, id);
  },
  async (id, { container }) => {
    if (id) await pages(container).restoreFilterPages(id);
  },
);

export const deleteFilterPageWorkflow = createWorkflow(
  "delete-filter-page",
  (input: DeleteInput) => {
    const before = deleteFilterPageStep(input);
    recordAuditStep(
      transform({ input, before }, ({ input, before }) => ({
        actor: input.actor,
        action: "filter_page.delete",
        entity_type: "filter_page",
        entity_id: input.id,
        before: snapshot(before),
      })),
    );
    // The address goes to its category page instead of "not found". Old addresses that pointed
    // at the page follow in one hop.
    syncSlugRedirectsStep(
      transform({ input, before }, ({ input, before }) => ({
        moves: before.path
          ? [
              {
                from_path: before.path,
                to_path: before.path.slice(0, before.path.lastIndexOf("/")),
              },
            ]
          : [],
        livePaths: [],
        actor: input.actor,
      })),
    );
    revalidateStep({});
    return new WorkflowResponse(before);
  },
);
