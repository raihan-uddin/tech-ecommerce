import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { recordAudits } from "../../../lib/audit/record";
import {
  decodeUploadContent,
  listLibrary,
  MAX_MEDIA_BATCH,
  mediaHttpError,
  uploadLibraryFiles,
} from "../../../lib/media";

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(["image", "document"]).optional(),
  source: z.enum(["upload", "product", "banner", "logo"]).optional(),
  mime: z.string().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/media?q&kind&source&mime&limit&offset (`media.view`): the media library, newest
 * first, each file with where it is used. Photos already on products, brand logos and banners are
 * added to the library the first time it is read (by URL), so loader photos are listed too.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ListQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, parsed.error.issues[0]!.message);
  }
  const { limit, offset, ...filter } = parsed.data;
  const all = await listLibrary(req.scope, filter);
  res.json({ items: all.slice(offset, offset + limit), count: all.length, limit, offset });
}

const AltBody = z.object({
  en: z.string().max(200).optional(),
  bn: z.string().max(200).optional(),
});

export const UploadMediaBody = z
  .object({
    files: z
      .array(
        z
          .object({
            filename: z.string().min(1).max(200),
            /** The file's bytes, base64. */
            content: z.string().min(1),
            alt: AltBody.optional(),
            tags: z.array(z.string().max(48)).max(20).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_MEDIA_BATCH),
  })
  .strict();

/**
 * POST /admin/media {files: [{filename, content (base64), alt?, tags?}]} (`media.edit`): adds
 * images and PDF documents to the library. Every file is checked first by its bytes (JPEG, PNG,
 * WebP or AVIF up to 5 MB; a real PDF without scripts up to 10 MB; the declared name and type
 * are not trusted), then all are stored under generated keys. At most 4 files and 20 MB per
 * request; one refused file refuses the request. Audited with names and sizes only.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UploadMediaBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  try {
    const files = req.validatedBody.files.map((f) => ({
      filename: f.filename,
      buffer: decodeUploadContent(f.content, f.filename),
      ...(f.alt ? { alt: f.alt } : {}),
      ...(f.tags ? { tags: f.tags } : {}),
    }));
    const items = await uploadLibraryFiles(req.scope, files, actor.user_id);
    await recordAudits(
      req.scope,
      actor,
      items.map((m) => ({
        action: "media.upload",
        entity_type: "media",
        entity_id: m.id,
        after: { filename: m.filename, mime_type: m.mime_type, size_bytes: m.size_bytes },
      })),
    );
    res.status(201).json({ items });
  } catch (err) {
    throw mediaHttpError(err);
  }
}
