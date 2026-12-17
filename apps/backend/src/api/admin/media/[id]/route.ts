import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudits } from "../../../../lib/audit/record";
import {
  deleteLibraryItem,
  getLibraryItem,
  mediaHttpError,
  MediaValidationError,
  normalizeAlt,
  normalizeTags,
} from "../../../../lib/media";
import { MEDIA_MODULE } from "../../../../modules/media";
import type MediaModuleService from "../../../../modules/media/service";

const notFound = () =>
  new MedusaError(MedusaError.Types.NOT_FOUND, "This file is not in the library.");

/** GET /admin/media/:id (`media.view`): one file with where it is used. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const item = await getLibraryItem(req.scope, req.params.id!);
  if (!item) throw notFound();
  res.json({ item });
}

export const UpdateMediaBody = z
  .object({
    alt: z
      .object({ en: z.string().max(200).optional(), bn: z.string().max(200).optional() })
      .optional(),
    tags: z.array(z.string().max(48)).max(20).optional(),
  })
  .strict()
  .refine((b) => b.alt !== undefined || b.tags !== undefined, { message: "Nothing to change." });

/**
 * POST /admin/media/:id {alt?, tags?} (`media.edit`): the alt text (English and Bangla) and tags
 * of a file. The file itself, its address and its name never change here. Audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateMediaBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const before = await getLibraryItem(req.scope, id);
  if (!before) throw notFound();
  const { alt, tags } = req.validatedBody;
  const patch = {
    ...(alt !== undefined ? { alt: normalizeAlt(alt) as Record<string, unknown> | null } : {}),
    ...(tags !== undefined
      ? { tags: normalizeTags(tags) as unknown as Record<string, unknown> }
      : {}),
  };
  await req.scope.resolve<MediaModuleService>(MEDIA_MODULE).updateMediaItems({ id, ...patch });
  const item = await getLibraryItem(req.scope, id);
  await recordAudits(req.scope, auditActor(req), [
    {
      action: "media.update",
      entity_type: "media",
      entity_id: id,
      before: { filename: before.filename, alt: before.alt, tags: before.tags },
      after: { filename: before.filename, alt: item?.alt ?? null, tags: item?.tags ?? null },
    },
  ]);
  res.json({ item });
}

/**
 * DELETE /admin/media/:id (`media.edit`): removes a file from the library and from storage.
 * Refused with 409 while a product, brand logo or banner still uses it (checked now, on the live
 * data). Audited.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    const removed = await deleteLibraryItem(req.scope, req.params.id!);
    await recordAudits(req.scope, auditActor(req), [
      {
        action: "media.delete",
        entity_type: "media",
        entity_id: removed.id,
        before: { filename: removed.filename, mime_type: removed.mime_type },
      },
    ]);
    res.json({ id: removed.id, object: "media", deleted: true });
  } catch (err) {
    if (err instanceof MediaValidationError && err.status === 409) {
      // 409 with where the file is used, so the admin can show it.
      res.status(409).json({ type: "conflict", message: err.message, ...err.details });
      return;
    }
    throw mediaHttpError(err);
  }
}
