import { bilingual } from "../lib/cms/admin-text.ts";

/** A phone photo of 50 megapixels has 10 to 25 MB (issue 2028). */
export const MAX_UPLOAD_MB = 30;

export const fileTooLarge = bilingual(
  `The file is too large: at most ${MAX_UPLOAD_MB} MB. Save the image with a lower quality or a smaller width and height, then try again.`,
  `ফাইলটি বেশি বড়: সর্বোচ্চ ${MAX_UPLOAD_MB} MB। ছবির কোয়ালিটি অথবা প্রস্থ ও উচ্চতা কমিয়ে সেভ করুন, তারপর আবার চেষ্টা করুন।`,
);

/**
 * The proxy's check, before a body is read: Next.js cuts one over `proxyClientMaxBodySize` off
 * (next.config.ts, 32 MB), and the CMS would only see a broken form. The other fields of the form
 * are small. Payload's own limit (payload.config.ts) also counts the file itself.
 */
export const uploadTooLarge = (contentLength: string | null) =>
  Number(contentLength) > MAX_UPLOAD_MB * 1e6 + 100_000;
