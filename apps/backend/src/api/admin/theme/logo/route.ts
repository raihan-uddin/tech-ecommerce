import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudits } from "../../../../lib/audit/record";
import {
  decodeUploadContent,
  mediaHttpError,
  MediaValidationError,
  sniffLibraryImage,
  uploadLibraryFiles,
} from "../../../../lib/media";
import {
  imageSize,
  LOGO_SLOTS,
  markSizeProblem,
  MAX_LOGO_BYTES,
  MAX_LOGO_SIDE,
} from "../../../../lib/theme-logos";

export const UploadThemeLogoBody = z
  .object({
    filename: z.string().min(1).max(200),
    /** The file's bytes, base64. */
    content: z.string().min(1),
    /** The slot it is for (issue 1423): `mark` must also be square and at least 512 px. */
    slot: z.enum(LOGO_SLOTS).optional(),
  })
  .strict();

/**
 * POST /admin/theme/logo {filename, content (base64), slot?} (`theme.edit`, issue 357) → `{url,
 * width, height}`: adds a logo to the media library (tagged `logo`) for a Theme & Layout logo
 * slot. The file is checked by its bytes, never its name: PNG, WebP or JPEG (no SVG), at most 2 MB
 * and 4096 px a side; for `slot: "mark"` also square and at least 512 px (issue 1423). Nothing on the shop changes until the slot is saved in a draft and published.
 * Audited as `media.upload`, like any library upload. Its own route so theme editors (Developer)
 * need no media.edit.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UploadThemeLogoBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  try {
    const { filename, content, slot } = req.validatedBody;
    const buffer = decodeUploadContent(content, filename);
    const type = sniffLibraryImage(buffer);
    if (!type || type.mime === "image/avif") {
      throw new MediaValidationError("A logo must be a PNG, WebP or JPEG image.", 400);
    }
    if (buffer.length > MAX_LOGO_BYTES) {
      throw new MediaValidationError("A logo must be at most 2 MB.", 400);
    }
    const size = imageSize(buffer, type.mime);
    if (!size) throw new MediaValidationError("The image's size could not be read.", 400);
    if (size.width > MAX_LOGO_SIDE || size.height > MAX_LOGO_SIDE) {
      throw new MediaValidationError(`A logo must be at most ${MAX_LOGO_SIDE} px a side.`, 400);
    }
    const markProblem = slot === "mark" ? markSizeProblem(size) : null;
    if (markProblem) throw new MediaValidationError(markProblem, 400);
    const [item] = await uploadLibraryFiles(
      req.scope,
      [{ filename, buffer, tags: ["logo"] }],
      actor.user_id,
    );
    await recordAudits(req.scope, actor, [
      {
        action: "media.upload",
        entity_type: "media",
        entity_id: item!.id,
        after: {
          filename: item!.filename,
          mime_type: item!.mime_type,
          size_bytes: item!.size_bytes,
          purpose: "theme.logo",
          ...(slot ? { slot } : {}),
        },
      },
    ]);
    res.status(201).json({ url: item!.url, width: size.width, height: size.height });
  } catch (err) {
    throw mediaHttpError(err);
  }
}
