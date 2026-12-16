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
  listComparisonViews,
  MAX_COMPARISONS,
  type ComparisonContent,
  type ComparisonView,
  type Verdict,
} from "../../lib/comparisons";
import { revalidateStorefront } from "../../lib/settings/revalidate";
import { COMPARISON_MODULE } from "../../modules/comparison";
import type ComparisonModuleService from "../../modules/comparison/service";
import { syncSlugRedirectsStep } from "../redirect/redirect-admin";

// "X vs Y" comparison pages admin (issue 194), built like the filter pages: every write records
// an audit entry (fail-closed), then drops the storefront's cached list, so the page and the
// sitemap follow. The reverse order (`/compare/{b}-vs-{a}`) is saved as an ordinary 301 rule to
// the page, so the storefront's proxy answers it like any other redirect; deleting a page sends
// its address to the first product's page. Both are undone with the write.

const pages = (c: MedusaContainer) => c.resolve<ComparisonModuleService>(COMPARISON_MODULE);
const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** What an audit entry shows: the products' handles at the time, and the text. */
const snapshot = (c: ComparisonView) => ({
  product_a: c.product_a?.handle ?? c.product_a_id,
  product_b: c.product_b?.handle ?? c.product_b_id,
  verdict: c.verdict,
  author_name: c.author_name,
  author_url: c.author_url,
  content: c.content,
  published: c.published,
});

async function viewOf(container: MedusaContainer, id: string): Promise<ComparisonView> {
  const [view] = await listComparisonViews(container, { id });
  if (!view) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Comparison not found");
  return view;
}

const revalidateStep = createStep(
  "revalidate-storefront-comparisons",
  async (_input: Record<string, never>, { container }) => {
    // Best effort (never throws): the storefront's own cache lifetime applies otherwise.
    await revalidateStorefront(
      ["listing"],
      container.resolve<Logger>(ContainerRegistrationKeys.LOGGER),
    );
    return new StepResponse(undefined);
  },
);

export type ComparisonFields = {
  verdict: Verdict;
  author_name: string;
  author_url: string | null;
  /** Left out = unchanged (update) or none (create). */
  content?: ComparisonContent | null;
  published: boolean;
};

type CreateInput = {
  data: ComparisonFields & { product_a: string; product_b: string };
  actor: AuditActor;
};

const createComparisonStep = createStep(
  "create-comparison",
  async ({ data }: CreateInput, { container }) => {
    const { product_a, product_b, ...fields } = data;
    if (product_a === product_b) throw invalid("Choose two different products.");
    const found = await container
      .resolve(Modules.PRODUCT)
      .listProducts({ handle: [product_a, product_b] }, { select: ["id", "handle"], take: 2 });
    const idOf = (handle: string) => {
      const p = found.find((x) => x.handle === handle);
      if (!p) throw new MedusaError(MedusaError.Types.NOT_FOUND, `No product "${handle}"`);
      return p.id;
    };
    const product_a_id = idOf(product_a);
    const product_b_id = idOf(product_b);

    const [either, count] = await Promise.all([
      pages(container).listComparisons(
        {
          $or: [
            { product_a_id, product_b_id },
            { product_a_id: product_b_id, product_b_id: product_a_id },
          ],
        },
        { select: ["id"], take: 1 },
      ),
      pages(container).listAndCountComparisons({}, { select: ["id"], take: 1 }),
    ]);
    if (either.length) throw invalid("These two products already have a comparison.");
    if (count[1] >= MAX_COMPARISONS) throw invalid("The comparison list is full.");

    const row = await pages(container).createComparisons({
      product_a_id,
      product_b_id,
      ...fields,
    });
    return new StepResponse(await viewOf(container, row.id), row.id);
  },
  async (id, { container }) => {
    if (id) await pages(container).deleteComparisons(id);
  },
);

export const createComparisonWorkflow = createWorkflow(
  "create-comparison",
  (input: CreateInput) => {
    const created = createComparisonStep(input);
    recordAuditStep(
      transform({ input, created }, ({ input, created }) => ({
        actor: input.actor,
        action: "comparison.create",
        entity_type: "comparison",
        entity_id: created.id,
        after: snapshot(created),
      })),
    );
    syncSlugRedirectsStep(
      transform({ input, created }, ({ input, created }) => ({
        moves:
          created.path && created.product_a && created.product_b
            ? [
                {
                  from_path: `/compare/${created.product_b.handle}-vs-${created.product_a.handle}`,
                  to_path: created.path,
                },
              ]
            : [],
        livePaths: created.path ? [created.path] : [],
        actor: input.actor,
      })),
    );
    // After the audit, so a failed audit rolls the write back and does not refresh the cache.
    revalidateStep({});
    return new WorkflowResponse(created);
  },
);

type UpdateInput = { id: string; data: ComparisonFields; actor: AuditActor };

const updateComparisonStep = createStep(
  "update-comparison",
  async ({ id, data }: UpdateInput, { container }) => {
    const before = await viewOf(container, id);
    await pages(container).updateComparisons({ id, ...data });
    const previous = {
      id,
      verdict: before.verdict,
      author_name: before.author_name,
      author_url: before.author_url,
      content: before.content,
      published: before.published,
    };
    return new StepResponse({ before, after: await viewOf(container, id) }, previous);
  },
  async (previous, { container }) => {
    if (previous) await pages(container).updateComparisons(previous);
  },
);

export const updateComparisonWorkflow = createWorkflow(
  "update-comparison",
  (input: UpdateInput) => {
    const result = updateComparisonStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "comparison.update",
        entity_type: "comparison",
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

const deleteComparisonStep = createStep(
  "delete-comparison",
  async ({ id }: DeleteInput, { container }) => {
    const before = await viewOf(container, id);
    await pages(container).softDeleteComparisons(id);
    return new StepResponse(before, id);
  },
  async (id, { container }) => {
    if (id) await pages(container).restoreComparisons(id);
  },
);

export const deleteComparisonWorkflow = createWorkflow(
  "delete-comparison",
  (input: DeleteInput) => {
    const before = deleteComparisonStep(input);
    recordAuditStep(
      transform({ input, before }, ({ input, before }) => ({
        actor: input.actor,
        action: "comparison.delete",
        entity_type: "comparison",
        entity_id: input.id,
        before: snapshot(before),
      })),
    );
    syncSlugRedirectsStep(
      transform({ input, before }, ({ input, before }) => ({
        moves:
          before.path && before.product_a
            ? [{ from_path: before.path, to_path: `/${before.product_a.handle}` }]
            : [],
        livePaths: [],
        actor: input.actor,
      })),
    );
    revalidateStep({});
    return new WorkflowResponse(before);
  },
);
