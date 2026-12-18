import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { PAYMENT_METHOD_CODES } from "../../../../../lib/settings/schemas";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudits } from "../../../../../lib/audit/record";
import {
  decodeUploadContent,
  mediaHttpError,
  MediaValidationError,
  sniffLibraryImage,
  uploadLibraryFiles,
} from "../../../../../lib/media";
import { imageSize, MAX_LOGO_BYTES, MAX_LOGO_SIDE } from "../../../../../lib/theme-logos";

export const UploadPaymentLogoBody = z
  .object({
    /** The payment method the logo is for (recorded in the audit entry). */
    code: z.enum(PAYMENT_METHOD_CODES),
    filename: z.string().min(1).max(200),
    /** The file's bytes, base64: a 2 MB file is about 2.7 MB as base64. */
    content: z.string().min(1).max(2_800_000),
  })
  .strict();

/**
 * POST /admin/settings/payments/logo {code, filename, content (base64)} (`settings.edit`, issue
 * 1115) → `{url, width, height}`: adds a payment method's logo (Figma T-07 198:7760 "Gateway logo
 * (uploaded in admin)") to the media library, tagged `logo`. Checked by its bytes as the theme
 * logos: PNG, WebP or JPEG (no SVG), at most 2 MB and 4096 px a side. The checkout changes only
 * when Admin → Payments is saved with it. Audited as `media.upload`. Its own route so the staff
 * who edit payment settings need no media.edit.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UploadPaymentLogoBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  try {
    const { code, filename, content } = req.validatedBody;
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
          purpose: "payments.logo",
          method: code,
        },
      },
    ]);
    res.status(201).json({ url: item!.url, width: size.width, height: size.height });
  } catch (err) {
    throw mediaHttpError(err);
  }
}
