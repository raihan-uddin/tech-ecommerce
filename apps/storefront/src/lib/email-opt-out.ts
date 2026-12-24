export type StopTopic = "reviews" | "alerts";

/** What the page's one form can answer. */
export type StopState =
  /** `dead`: the link does not work (any more). `late`: the 15 minutes to undo are over. */
  | { status: "idle" | "incomplete" | "dead" | "late" }
  /** `undo`: the token that takes back this very stop. */
  | { status: "stopped"; topic: StopTopic; undo: string }
  | { status: "undone"; topic: StopTopic }
  /** The button stays: `stopped` is there when it was the undo that did not get through. */
  | { status: "error"; stopped?: { topic: StopTopic; undo: string } }
  | { status: "rate"; minutes: number; stopped?: { topic: StopTopic; undo: string } };

/**
 * A whole token, as far as this app can tell; the backend checks it. The 43 characters of the
 * signature are last, so a link that was cut off anywhere is told from one that no longer works.
 */
export const isStopToken = (token: string) => /^[\w.-]{1,156}\.[\w-]{43}$/.test(token);
