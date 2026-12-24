import "server-only";
import { waitMinutes } from "./auth.ts";
import { serverEnv } from "./env.ts";

// Customer return request (issue 230): GET and POST /store/orders/:id/return-request on the
// backend, for the signed-in customer's own delivered order while the shop's return window is
// open. The backend decides; this maps its answers.

const BLOCKS = [
  "not_offered",
  "not_delivered",
  /** This customer's own request is waiting for staff. */
  "request_pending",
  "window_closed",
  /** Staff cancelled two requests on this order: the next one is by phone. */
  "request_limit",
  /** Staff have a change open on the order. */
  "change_open",
  "nothing_left",
] as const;
export type ReturnBlock = (typeof BLOCKS)[number];

/** What may be returned from one order now (the backend's `return_request`). */
export type ReturnInfo = {
  eligible: boolean;
  block: ReturnBlock | null;
  window_days: number | null;
  /** The last moment of the return window (ISO), null when there is none. */
  deadline: string | null;
  /** Some unit of this order is already in a return, or a request is waiting for staff. */
  requested: boolean;
  items: { id: string; title: string; thumbnail: string | null; returnable_quantity: number }[];
  reasons: { id: string; value: string; label: { en: string; bn: string } }[];
};

export type ReturnResult =
  | { status: "requested" }
  /** 409: why the backend does not take the request (`ReturnBlock`). */
  | { status: "refused"; reason: ReturnBlock }
  /** An item, a quantity or a reason the backend refused (400): the page was out of date. */
  | { status: "invalid" }
  | { status: "notFound" }
  | { status: "rate"; minutes: number }
  | { status: "error" };

export const RETURN_NOTE_MAX = 500;

export type ReturnBody = {
  items: { id: string; quantity: number }[];
  reason_id: string;
  note: string | null;
};

/**
 * The form as the backend takes it: each ticked item (`item` = its id) with its quantity
 * (`quantity:<id>`, 1 when the line has no quantity field), the reason and the trimmed note.
 * null when no item is ticked or no reason is chosen.
 */
export function returnBody(form: FormData): ReturnBody | null {
  const items = form
    .getAll("item")
    .filter((v): v is string => typeof v === "string" && /^[\w-]{1,100}$/.test(v))
    .map((id) => {
      const n = Number(form.get(`quantity:${id}`) ?? 1);
      return { id, quantity: Number.isInteger(n) && n > 0 ? n : 1 };
    });
  const reason = form.get("reason_id");
  const raw = form.get("note");
  const note = typeof raw === "string" ? raw.trim().slice(0, RETURN_NOTE_MAX) : "";
  if (!items.length || typeof reason !== "string" || !reason) return null;
  return { items, reason_id: reason.slice(0, 100), note: note || null };
}

/** The fields of the form that must be filled in, by name. */
export type ReturnErrors = { item?: "required"; reason_id?: "required" };

/** What `returnBody` misses in the form. */
export const returnErrors = (form: FormData): ReturnErrors => ({
  ...(form.get("item") ? {} : { item: "required" }),
  ...(form.get("reason_id") ? {} : { reason_id: "required" }),
});

/** Maps the backend's answer to a request; exported for tests. */
export async function returnResultOf(res: Response): Promise<ReturnResult> {
  if (res.ok) return { status: "requested" };
  if (res.status === 404) return { status: "notFound" };
  if (res.status === 400) return { status: "invalid" };
  if (res.status === 429) {
    return { status: "rate", minutes: waitMinutes(res.headers.get("retry-after")) };
  }
  if (res.status === 409) {
    const { reason } = (await res.json().catch(() => ({}))) as { reason?: unknown };
    const block = BLOCKS.find((b) => b === reason);
    if (block) return { status: "refused", reason: block };
  }
  return { status: "error" };
}

function call(id: string, headers: Record<string, string>, body?: ReturnBody) {
  const env = serverEnv();
  return fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/orders/${id}/return-request`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

const ORDER_ID = /^[\w-]{1,64}$/;

/**
 * What the customer may return from this order; null when the backend cannot say (not their
 * order, signed out, an outage): the page then offers nothing.
 */
export async function getReturnInfo(
  id: string,
  headers: Record<string, string>,
): Promise<ReturnInfo | null> {
  if (!ORDER_ID.test(id)) return null;
  try {
    const res = await call(id, headers);
    if (!res.ok) return null;
    return ((await res.json()) as { return_request?: ReturnInfo }).return_request ?? null;
  } catch (err) {
    console.error("return info failed", err);
    return null;
  }
}

export async function postReturnRequest(
  id: string,
  headers: Record<string, string>,
  body: ReturnBody,
): Promise<ReturnResult> {
  if (!ORDER_ID.test(id)) return { status: "notFound" };
  try {
    return await returnResultOf(await call(id, headers, body));
  } catch (err) {
    console.error("return request failed", err);
    return { status: "error" };
  }
}
