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
  listFilterPageViews,
  MAX_FILTER_PAGES,
  type FilterPageIntro,
  type FilterPageView,
} from "../../lib/filter-pages";
import { revalidateStorefront } from "../../lib/settings/revalidate";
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
const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** What an audit entry shows: the handles as they were at the time, and the text. */
const snapshot = (p: FilterPageView) => ({
  category_id: p.category_id,
  brand_id: p.brand_id,
  category: p.category?.handle ?? null,
  brand: p.brand?.handle ?? null,
  intro: p.intro,
});

async function viewOf(container: MedusaContainer, id: string): Promise<FilterPageView> {
  const [view] = await listFilterPageViews(container, { id });
  if (!view) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Filter page not found");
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

type CreateInput = {
  data: { category_id: string; brand_id: string; intro: FilterPageIntro };
  actor: AuditActor;
};

const createFilterPageStep = createStep(
  "create-filter-page",
  async ({ data }: CreateInput, { container }) => {
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories({ id: data.category_id }, { select: ["id"], take: 1 });
    if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");
    const [brand] = await container
      .resolve<BrandModuleService>(BRAND_MODULE)
      .listBrands({ id: data.brand_id }, { select: ["id"], take: 1 });
    if (!brand) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Brand not found");

    const [taken, count] = await Promise.all([
      pages(container).listFilterPages(
        { category_id: data.category_id, brand_id: data.brand_id },
        { select: ["id"], take: 1 },
      ),
      pages(container).listAndCountFilterPages({}, { select: ["id"], take: 1 }),
    ]);
    if (taken.length) throw invalid("This category already has a page for that brand.");
    if (count[1] >= MAX_FILTER_PAGES) throw invalid("The filter page list is full.");

    const row = await pages(container).createFilterPages(data);
    return new StepResponse(await viewOf(container, row.id), row.id);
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

type UpdateInput = { id: string; intro: FilterPageIntro; actor: AuditActor };

const updateFilterPageStep = createStep(
  "update-filter-page",
  async ({ id, intro }: UpdateInput, { container }) => {
    const before = await viewOf(container, id);
    await pages(container).updateFilterPages({ id, intro });
    return new StepResponse({ before, after: { ...before, intro } }, { id, intro: before.intro });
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
