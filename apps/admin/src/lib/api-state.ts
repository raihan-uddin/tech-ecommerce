/** What a screen shows when the API does not give it data (issue 2310). */
export type ApiState = "session" | "forbidden" | "conflict" | "unavailable" | "error";

export function stateOf(status: number): ApiState {
  if (status === 401) return "session";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  return "error";
}

/** Thrown by adminFetch for every answer that is not 2xx, and when there is no answer. */
export class ApiError extends Error {
  readonly state: ApiState;
  readonly status: number;
  constructor(status: number) {
    super(`admin api ${status}`);
    this.state = stateOf(status);
    this.status = status;
  }
}
