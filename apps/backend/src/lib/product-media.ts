/**
 * The product video and 360° view (issue 733): an uploaded `.mp4` and the 360° photos must be
 * files in this installation's media storage (S3_FILE_URL, `media.<domain>`), never another
 * host. YouTube and Vimeo links (saved as `https://youtu.be/<id>` and `https://vimeo.com/<id>`
 * by the content schema) are not files. Runs after the content schema, on its cleaned values.
 */

// Exactly the forms the content schema saves for YouTube and Vimeo: anything else is a file
// (`https://vimeo.com/evil.mp4` and `https://youtu.be/x/../evil.mp4` included) and gets the host check.
const STREAM = /^https:\/\/(youtu\.be\/[A-Za-z0-9_-]{11}|vimeo\.com\/\d{6,12})$/;

/** Why the video or 360° photos cannot be saved, or null. `mediaUrl` = S3_FILE_URL. */
export function productMediaProblem(
  changes: Record<string, unknown>,
  mediaUrl: string | undefined,
): string | null {
  const files: { where: string; url: string }[] = [];
  const video = changes.video_url;
  if (typeof video === "string" && video && !STREAM.test(video)) {
    files.push({ where: "video_url", url: video });
  }
  if (Array.isArray(changes.view_360)) {
    changes.view_360.forEach((url, i) => {
      if (typeof url === "string") files.push({ where: `view_360.${i}`, url });
    });
  }
  if (!files.length) return null;
  let host: string;
  try {
    host = new URL(mediaUrl ?? "").host;
  } catch {
    return `${files[0]!.where}: uploaded videos and 360° photos are not set up on this installation (S3_FILE_URL)`;
  }
  for (const { where, url } of files) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      // A path on the storefront is not in the media storage either.
    }
    if (!parsed || parsed.protocol !== "https:" || parsed.host !== host) {
      return `${where}: only files uploaded to this shop's media storage (${host})`;
    }
  }
  return null;
}
