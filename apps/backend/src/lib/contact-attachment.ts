import { randomUUID } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { pdfProblem, sanitizeFilename } from "./media";
import { sniffImage } from "./upload-types";

/**
 * One file on a contact ticket (#851). Not the public media library: 5 MB, JPEG/PNG/WebP/PDF
 * only (no GIF, AVIF, SVG or HTML), stored with `access: "private"` under a generated
 * `contact-ticket-<uuid>` name. Staff download it through the demand ticket route.
 */

export const MAX_CONTACT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** Base64 of a 5 MB file is about 6.7 MB. The zod cap matches, so a larger body never decodes. */
export const MAX_CONTACT_ATTACHMENT_BASE64 = 7_000_000;

export const FILE_TOO_LARGE =
  "That file is larger than 5 MB. Choose a smaller PNG, JPEG, WebP or PDF.";
export const FILE_TYPE =
  "That file type is not allowed. Use a PNG, JPEG, WebP or PDF. SVG and HTML files are not accepted.";

const IMAGE_OK = new Set(["image/jpeg", "image/png", "image/webp"]);

export type AttachmentRejection = {
  ok: false;
  code: "file_too_large" | "file_type";
  message: string;
};
export type CheckedAttachment = {
  ok: true;
  bytes: Buffer;
  mime: string;
  ext: string;
  filename: string;
};

/** Magic-byte check. `content_base64` is the raw file, not a data URL. */
export function checkContactAttachment(input: {
  filename: string;
  content_base64: string;
}): CheckedAttachment | AttachmentRejection {
  const b64 = input.content_base64.replace(/\s/g, "");
  if (b64.length > MAX_CONTACT_ATTACHMENT_BASE64) {
    return { ok: false, code: "file_too_large", message: FILE_TOO_LARGE };
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    return { ok: false, code: "file_type", message: FILE_TYPE };
  }
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length > MAX_CONTACT_ATTACHMENT_BYTES) {
    return { ok: false, code: "file_too_large", message: FILE_TOO_LARGE };
  }
  if (bytes.length === 0) return { ok: false, code: "file_type", message: FILE_TYPE };

  const image = sniffImage(bytes);
  if (image && IMAGE_OK.has(image.mime)) {
    return {
      ok: true,
      bytes,
      mime: image.mime,
      ext: image.ext,
      filename: sanitizeFilename(input.filename, image.ext),
    };
  }
  if (image) return { ok: false, code: "file_type", message: FILE_TYPE };

  if (/^%PDF-/.test(bytes.toString("latin1", 0, 5))) {
    const problem = pdfProblem(bytes);
    if (problem) {
      return {
        ok: false,
        code: "file_type",
        message: `That PDF cannot be accepted: it ${problem}.`,
      };
    }
    return {
      ok: true,
      bytes,
      mime: "application/pdf",
      ext: "pdf",
      filename: sanitizeFilename(input.filename, "pdf"),
    };
  }

  const head = bytes.toString("latin1", 0, Math.min(bytes.length, 512)).toLowerCase();
  if (/<svg|<!doctype|<html|<script/.test(head)) {
    return { ok: false, code: "file_type", message: FILE_TYPE };
  }
  return { ok: false, code: "file_type", message: FILE_TYPE };
}

/** Puts the checked file in the private bucket. The returned id contains `contact-ticket-`. */
export async function storeContactAttachment(
  scope: MedusaContainer,
  file: CheckedAttachment,
): Promise<string> {
  const [stored] = await scope.resolve(Modules.FILE).createFiles([
    {
      filename: `contact-ticket-${randomUUID()}.${file.ext}`,
      mimeType: file.mime,
      content: file.bytes.toString("base64"),
      access: "private" as const,
    },
  ]);
  if (!stored?.id || !stored.id.includes("contact-ticket-")) {
    throw new Error("contact attachment was not stored");
  }
  return stored.id;
}

/** Best-effort delete. A leftover private object is not a public URL. */
export async function deleteContactAttachment(scope: MedusaContainer, key: string): Promise<void> {
  try {
    await scope.resolve(Modules.FILE).deleteFiles(key);
  } catch {
    // The ticket row is the source of truth. A leftover private object is not served publicly.
  }
}
