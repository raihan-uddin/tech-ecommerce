import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import productBrandLink from "../../links/product-brand";
import { BRAND_MODULE } from "../../modules/brand";
import { syncSearchStep } from "../search/sync-search-step";
import type BrandModuleService from "../../modules/brand/service";

// Brands admin (#299, `catalogue.edit`). Each write ends with a fail-closed audit entry (#294).

export type BrandFields = {
  name?: string;
  handle?: string;
  logo_url?: string | null;
  description?: { en: string; bn: string } | null;
  website?: string | null;
  is_active?: boolean;
  rank?: number;
};

export const BRAND_FIELDS = [
  "id",
  "name",
  "handle",
  "logo_url",
  "website",
  "is_active",
  "rank",
  "description",
] as const;

type Brand = Record<(typeof BRAND_FIELDS)[number], unknown> & { id: string };
const pick = (b: Brand): Brand =>
  Object.fromEntries(BRAND_FIELDS.map((f) => [f, b[f] ?? null])) as Brand;

const brands = (c: MedusaContainer) => c.resolve<BrandModuleService>(BRAND_MODULE);

/** 400 when another brand already has this name or handle. */
async function assertUnique(c: MedusaContainer, data: BrandFields, exceptId?: string) {
  const or = [
    ...(data.name ? [{ name: data.name }] : []),
    ...(data.handle ? [{ handle: data.handle }] : []),
  ];
  if (!or.length) return;
  const clash = (await brands(c).listBrands({ $or: or }, { select: ["id"] })).find(
    (b) => b.id !== exceptId,
  );
  if (clash) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Another brand already has this name or handle.",
    );
  }
}

type CreateInput = { data: BrandFields & { name: string; handle: string }; actor: AuditActor };

const createBrandStep = createStep(
  "create-brand",
  async ({ data }: CreateInput, { container }) => {
    await assertUnique(container, data);
    const brand = await brands(container).createBrands(data);
    return new StepResponse(pick(brand as unknown as Brand), brand.id);
  },
  async (id, { container }) => {
    if (id) await brands(container).deleteBrands(id);
  },
);

export const createBrandWorkflow = createWorkflow("create-brand", (input: CreateInput) => {
  const brand = createBrandStep(input);
  recordAuditStep(
    transform({ input, brand }, ({ input, brand }) => ({
      actor: input.actor,
      action: "brand.create",
      entity_type: "brand",
      entity_id: brand.id,
      after: brand,
    })),
  );
  return new WorkflowResponse(brand);
});

type UpdateInput = { id: string; data: BrandFields; actor: AuditActor };

const updateBrandStep = createStep(
  "update-brand",
  async ({ id, data }: UpdateInput, { container }) => {
    const before = pick((await brands(container).retrieveBrand(id)) as unknown as Brand);
    await assertUnique(container, data, id);
    const after = pick((await brands(container).updateBrands({ id, ...data })) as unknown as Brand);
    return new StepResponse({ before, after }, before);
  },
  async (before, { container }) => {
    if (before) await brands(container).updateBrands(before as never);
  },
);

export const updateBrandWorkflow = createWorkflow("update-brand", (input: UpdateInput) => {
  const result = updateBrandStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "brand.update",
      entity_type: "brand",
      entity_id: input.id,
      before: result.before,
      after: result.after,
    })),
  );
  syncSearchStep(transform({ input }, ({ input }) => ({ brand_ids: [input.id] })));
  return new WorkflowResponse(transform({ result }, ({ result }) => result.after));
});

type DeleteInput = { id: string; actor: AuditActor };

const deleteBrandStep = createStep(
  "delete-brand",
  async ({ id }: DeleteInput, { container }) => {
    const before = pick((await brands(container).retrieveBrand(id)) as unknown as Brand);
    const { data: links } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: productBrandLink.entryPoint,
      fields: ["product_id"],
      filters: { brand_id: id },
      pagination: { take: 1 },
    });
    if (links.length) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "This brand still has products. Move them to another brand first.",
      );
    }
    await brands(container).softDeleteBrands(id);
    return new StepResponse(before, id);
  },
  async (id, { container }) => {
    if (id) await brands(container).restoreBrands(id);
  },
);

export const deleteBrandWorkflow = createWorkflow("delete-brand", (input: DeleteInput) => {
  const before = deleteBrandStep(input);
  recordAuditStep(
    transform({ input, before }, ({ input, before }) => ({
      actor: input.actor,
      action: "brand.delete",
      entity_type: "brand",
      entity_id: input.id,
      before,
    })),
  );
  syncSearchStep(transform({ input }, ({ input }) => ({ brand_ids: [input.id] })));
  return new WorkflowResponse(before);
});
