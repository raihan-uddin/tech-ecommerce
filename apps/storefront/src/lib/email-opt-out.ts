/** What the page's one form can answer. `dead`: the link does not work (any more). */
export type StopTopic = "reviews" | "alerts";
export type StopState =
  | { status: "idle" | "incomplete" | "dead" | "error" }
  | { status: "stopped" | "started"; topic: StopTopic }
  | { status: "rate"; minutes: number };

/** A whole token, as far as this page can tell; the backend checks it. */
export const isStopToken = (token: string) => /^[\w.-]{40,200}$/.test(token);
