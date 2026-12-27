/**
 * Minimal Meilisearch HTTP client for the backend indexer (ADR 0007). Uses the backend-scoped key
 * from the env (`MEILISEARCH_API_KEY` = the deploy script's `MEILI_ADMIN_KEY`, limited to the
 * `products` index). No SDK: the indexer needs five endpoints.
 */

export type MeiliConfig = { host: string; key: string; index: string };

/** null when search is not configured (e.g. a dev machine without Meilisearch): sync is skipped. */
export function meiliConfig(env = process.env): MeiliConfig | null {
  const host = env.MEILISEARCH_HOST?.replace(/\/+$/, "");
  if (!host) return null;
  return {
    host,
    key: env.MEILISEARCH_API_KEY ?? "",
    index: env.MEILISEARCH_INDEX || "products",
  };
}

export class MeiliError extends Error {
  constructor(
    message: string,
    /** Of a failed task: `invalid_request` (the documents), `internal` or `system` (the server). */
    readonly type?: string,
  ) {
    super(message);
  }
}

/** The longest one request may take (issue 2105); a task is waited for separately. */
export const REQUEST_TIMEOUT_MS = 30_000;

export async function meili<T = unknown>(
  cfg: MeiliConfig,
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(`${cfg.host}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A server that accepts the request and never answers must not hold the caller for ever.
    signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new MeiliError(`meilisearch ${method} ${path} → ${res.status} ${json?.code ?? ""}`);
  }
  return json as T;
}

/** Whether the server answers at all (issue 2105): `GET /health` within five seconds. */
export async function searchHealthy(cfg: MeiliConfig): Promise<boolean> {
  try {
    const health = await meili<{ status?: string }>(
      cfg,
      "GET",
      "/health",
      undefined,
      AbortSignal.timeout(5000),
    );
    return health?.status === "available";
  } catch {
    return false;
  }
}

/**
 * An error that says nothing about the documents sent, so it is the trouble of the whole run
 * and not of one product: no connection (`fetch failed`), a time limit, a 5xx, a wrong or
 * missing key (401, 403), no such index (404), too many requests (429), a full or broken disk
 * of the server. A TypeError of our own code is not one.
 */
export function noAnswer(err: unknown): boolean {
  if (err instanceof MeiliError)
    return /timed out|→ (5\d\d|401|403|404|429)\b|no_space_left_on_device|database_size_limit_reached|io_error|too_many_open_files/.test(
      err.message,
    );
  const { name, message } = (err ?? {}) as Partial<Error>;
  if (name === "TimeoutError" || name === "AbortError") return true;
  return name === "TypeError" && message === "fetch failed";
}

type Task = { taskUid: number };
type TaskStatus = {
  status: string;
  error?: { code?: string; type?: string; message?: string } | null;
};

/** Waits for an enqueued task; throws if it failed. */
export async function waitForTask(cfg: MeiliConfig, task: Task, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (let delay = 50; Date.now() < end; delay = Math.min(delay * 2, 1000)) {
    const t = await meili<TaskStatus>(cfg, "GET", `/tasks/${task.taskUid}`);
    if (t.status === "succeeded") return;
    if (t.status === "failed" || t.status === "canceled") {
      throw new MeiliError(
        `meilisearch task ${task.taskUid} ${t.status}: ${t.error?.code ?? ""}`,
        t.error?.type,
      );
    }
    await new Promise((r) => setTimeout(r, delay));
  }
  throw new MeiliError(`meilisearch task ${task.taskUid} timed out`);
}

const idx = (cfg: MeiliConfig) => `/indexes/${encodeURIComponent(cfg.index)}`;

export async function upsertDocuments(cfg: MeiliConfig, docs: object[]) {
  if (!docs.length) return;
  await waitForTask(
    cfg,
    await meili<Task>(cfg, "POST", `${idx(cfg)}/documents?primaryKey=id`, docs),
  );
}

export async function deleteDocuments(cfg: MeiliConfig, ids: string[]) {
  if (!ids.length) return;
  await waitForTask(cfg, await meili<Task>(cfg, "POST", `${idx(cfg)}/documents/delete-batch`, ids));
}

export async function updateSettings(cfg: MeiliConfig, settings: object) {
  await waitForTask(cfg, await meili<Task>(cfg, "PATCH", `${idx(cfg)}/settings`, settings));
}

/** Every document id in the index (the catalogue is small: ~1,200 products). */
export async function allDocumentIds(cfg: MeiliConfig): Promise<string[]> {
  const ids: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await meili<{ results: { id: string }[]; total: number }>(
      cfg,
      "GET",
      `${idx(cfg)}/documents?fields=id&limit=1000&offset=${offset}`,
    ).catch((e: Error) => {
      if (/→ 404/.test(e.message)) return { results: [], total: 0 }; // no index yet
      throw e;
    });
    ids.push(...page.results.map((d) => d.id));
    if (page.results.length < 1000) return ids;
  }
}

export function searchIndex<T = unknown>(cfg: MeiliConfig, params: object) {
  return meili<T>(cfg, "POST", `${idx(cfg)}/search`, params);
}
