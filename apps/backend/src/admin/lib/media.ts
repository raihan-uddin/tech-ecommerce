// Media library screen helpers (issue 808): what the browser checks before it sends a file, and
// the shapes the API returns. The server checks every file again by its bytes; this only saves
// staff a round trip and says why in plain words.

import { MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES } from "../../lib/upload-limits";
import type { Text } from "./i18n";

export type MediaUsage = {
  type: "product" | "banner" | "logo" | "theme" | "payment" | "category" | "brand";
  id: string;
  title: string;
  /** The name in Bangla, when it differs. */
  title_bn?: string;
  handle?: string;
};

export type ProductDocument = {
  media_id: string;
  url: string;
  title: { en: string; bn?: string };
  size_bytes: number | null;
};

export type MediaItem = {
  id: string;
  url: string;
  filename: string;
  mime_type: string;
  kind: string;
  source: "upload" | "product" | "banner" | "logo";
  size_bytes: number | null;
  alt: { en?: string; bn?: string } | null;
  tags: string[] | null;
  used_in: MediaUsage[];
};

// The server's limits (issue 2337), so the page and the API say the same.
export { MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES };
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export const PDF_TYPE = "application/pdf";

/** The reason a file cannot be uploaded (an image or a PDF), or null when it can. */
export function uploadProblem(file: { name: string; type: string; size: number }): Text | null {
  const isPdf = file.type === PDF_TYPE;
  if (!isPdf && !IMAGE_TYPES.includes(file.type as (typeof IMAGE_TYPES)[number])) {
    return {
      en: `${file.name}: only JPEG, PNG, WebP or AVIF images and PDF documents can be added.`,
      bn: `${file.name}: শুধু JPEG, PNG, WebP বা AVIF ছবি এবং PDF ডকুমেন্ট যোগ করা যায়।`,
    };
  }
  if (file.size === 0) {
    return { en: `${file.name}: the file is empty.`, bn: `${file.name}: ফাইলটি ফাঁকা।` };
  }
  const max = isPdf ? MAX_DOCUMENT_BYTES : MAX_IMAGE_BYTES;
  if (file.size > max) {
    return {
      en: `${file.name}: larger than ${max / (1024 * 1024)} MB.`,
      bn: `${file.name}: ${max / (1024 * 1024)} MB-এর বেশি বড়।`,
    };
  }
  return null;
}

/** "1.4 MB", "820 KB", "—" for an unknown size. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The file's bytes as base64 (no `data:` prefix), the form `POST /admin/media` takes. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Where a file is used, as one line: "Hikvision Dome 4MP, Winter sale and 2 more". */
export function usageSummary(used: readonly MediaUsage[], more: (n: number) => string): string {
  if (!used.length) return "";
  const shown = used.slice(0, 2).map((u) => u.title);
  const rest = used.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} ${more(rest)}` : shown.join(", ");
}

/** The name of a place in both languages. */
export const usageTitle = (u: MediaUsage): Text => ({ en: u.title, bn: u.title_bn ?? u.title });

/** What kind of place uses the file, shown after its name. */
export const USAGE_LABEL: Record<MediaUsage["type"], Text> = {
  product: { en: "product", bn: "প্রোডাক্ট" },
  logo: { en: "brand logo", bn: "ব্র্যান্ডের লোগো" },
  banner: { en: "banner", bn: "ব্যানার" },
  theme: { en: "logo", bn: "লোগো" },
  payment: { en: "payment method logo", bn: "পেমেন্ট পদ্ধতির লোগো" },
  category: { en: "category sharing image", bn: "ক্যাটাগরির শেয়ার করার ছবি" },
  brand: { en: "brand sharing image", bn: "ব্র্যান্ডের শেয়ার করার ছবি" },
};

/** Whether a kept theme version uses the file: staff cannot remove it there themselves. */
export const inKeptVersion = (used: readonly MediaUsage[]): boolean =>
  used.some((u) => u.type === "theme" && u.id.startsWith("version-"));

/** The label of a file's source, for the badge. */
export const SOURCE_LABEL: Record<MediaItem["source"], Text> = {
  upload: { en: "Uploaded", bn: "আপলোড করা" },
  product: { en: "Product photo", bn: "প্রোডাক্টের ছবি" },
  logo: { en: "Brand logo", bn: "ব্র্যান্ডের লোগো" },
  banner: { en: "Banner", bn: "ব্যানার" },
};
