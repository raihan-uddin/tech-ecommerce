import {
  IMPORT_REFUSED,
  IMPORT_RUNNING,
  type ImportRefusal,
} from "../../lib/product-import-problems";
import type { Text } from "./i18n";

// Medusa's import page shows only the text of an error, in a pop-up that goes away. This reads
// the server's list of problems (`src/lib/product-import-problems.ts`) from the answer itself.

/**
 * What the dialog shows: the problems of the file, that another import is running, or that this role
 * cannot set the prices of the file, since it cannot see cost prices (issue 2435).
 */
export type ImportNotice = { refusal: ImportRefusal } | { running: true } | { noCosts: true };

export const NOTHING_IMPORTED: Text = {
  en: "Nothing was imported.",
  bn: "কিছুই ইমপোর্ট করা হয়নি।",
};

/** The codes whose answer has a list of problems; the second is a price below the minimum margin. */
const LISTED = [IMPORT_REFUSED, "below_margin"];

const PATH = /^\/admin\/products\/imports(\/[^/]+\/confirm)?$/;

/** One of the two calls of the import page: the upload, or "Import". */
function isImportCall(input: RequestInfo | URL, init?: RequestInit): boolean {
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const method = init?.method ?? request?.method ?? "GET";
  if (method.toUpperCase() !== "POST") return false;
  const url = new URL(request ? request.url : String(input), window.location.href);
  return url.origin === window.location.origin && PATH.test(url.pathname);
}

function noticeOf(body: unknown): ImportNotice | null {
  const { code, problems, more } = (body ?? {}) as Partial<ImportRefusal> & { code?: string };
  if (code === IMPORT_RUNNING) return { running: true };
  if (code === "needs_cost_view") return { noCosts: true };
  if (!LISTED.includes(code!) || !Array.isArray(problems) || !problems.length) return null;
  return { refusal: { problems, more: Number(more) || 0 } };
}

/**
 * Watches the import page's calls while the product list is open. `show` opens the dialog and
 * returns the short text for Medusa's pop-up, or null when the dialog did not open. In that case,
 * and whenever something here fails, the page gets the answer as it came. Returns the undo.
 */
export function watchImports(show: (notice: ImportNotice) => string | null): () => void {
  const before = window.fetch;
  let active = true;
  const watched: typeof fetch = async (input, init) => {
    const answer = await before.call(window, input, init);
    try {
      if (!active || answer.ok || !isImportCall(input, init)) return answer;
      const body = await answer.clone().json();
      const notice = noticeOf(body);
      const message = notice && show(notice);
      if (!message) return answer;
      return new Response(JSON.stringify({ ...body, message }), {
        status: answer.status,
        statusText: answer.statusText,
        headers: { "content-type": "application/json" },
      });
    } catch {
      return answer;
    }
  };
  window.fetch = watched;
  return () => {
    active = false;
    // Something else may have wrapped it since: then ours stays below it and only passes on.
    if (window.fetch === watched) window.fetch = before;
  };
}
