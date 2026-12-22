import { mp4Url, type ProductVideo } from "@technova/clients/content-rules";

// Where the product video plays (issue 907; issue 733 added Vimeo and uploaded MP4s). Nothing of
// the host loads before the visitor taps play; these are the addresses used after that.

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{6,12}$/;

/**
 * The player frame's address: YouTube's privacy mode (youtube-nocookie.com) or Vimeo's
 * do-not-track mode (`dnt=1`); null for an uploaded `.mp4` (played by the browser) or a bad id.
 */
export function embedSrc(video: ProductVideo, autoplay: boolean): string | null {
  if (video.kind === "youtube") {
    return YOUTUBE_ID.test(video.id)
      ? `https://www.youtube-nocookie.com/embed/${video.id}?${autoplay ? "autoplay=1&" : ""}rel=0`
      : null;
  }
  if (video.kind === "vimeo") {
    return VIMEO_ID.test(video.id)
      ? `https://player.vimeo.com/video/${video.id}?dnt=1${autoplay ? "&autoplay=1" : ""}`
      : null;
  }
  return null;
}

/** The video's own page, for when the frame is blocked; null for an uploaded `.mp4`. */
export function watchHref(video: ProductVideo): string | null {
  if (video.kind === "youtube" && YOUTUBE_ID.test(video.id)) {
    return `https://www.youtube.com/watch?v=${video.id}`;
  }
  if (video.kind === "vimeo" && VIMEO_ID.test(video.id)) return `https://vimeo.com/${video.id}`;
  return null;
}

/** Whether the video can be played at all: a real id, or an `.mp4` address. */
export const playable = (video: ProductVideo) =>
  video.kind === "mp4" ? mp4Url(video.src) !== null : embedSrc(video, false) !== null;
