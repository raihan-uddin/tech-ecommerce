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
  /**
   * The API's own message of a 400, for code that places the error next to a field (issue
   * 2316). Never shown: it can name internals.
   */
  readonly detail: string | null;
  /**
   * The API's own `code` of a 409 (`below_margin`, `sale_changed` …), for code that says which
   * conflict it was (issue 2390). Null when it sent none (another save still running).
   */
  readonly code: string | null;
  /** The size a 413 `file_too_large` allows (issue 2337); null when it did not say. */
  readonly maxBytes: number | null;
  constructor(
    status: number,
    detail: string | null = null,
    code: string | null = null,
    maxBytes: number | null = null,
  ) {
    super(`admin api ${status}`);
    this.state = stateOf(status);
    this.status = status;
    this.detail = detail;
    this.code = code;
    this.maxBytes = maxBytes;
  }
}
