import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Courier API providers (#465): one interface for every courier that books parcels by API.
 * A parcel is a Medusa fulfilment, so one order can have several parcels with different couriers.
 * Providers only talk to the courier; `booking.ts` reads and writes the store's data.
 */

/** Store statuses of a parcel (#465), in the order a parcel normally moves through them. */
export const COURIER_STATUSES = [
  "packed",
  "handed_to_courier",
  "in_transit",
  "at_hub",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
  "returning",
  "returned",
  "cancelled",
] as const;
export type CourierStatus = (typeof COURIER_STATUSES)[number];

/** Nothing more will happen to the parcel: the status job stops asking. */
export const FINAL_STATUSES: readonly CourierStatus[] = ["delivered", "returned", "cancelled"];

export type Parcel = {
  /** Our reference on the courier's side: the order number ("1042", or "1042-2" for parcel 2). */
  reference: string;
  recipient_name: string;
  /** 01XXXXXXXXX */
  recipient_phone: string;
  recipient_address: string;
  /** Whole taka to collect from the customer; 0 when nothing is due. */
  cod_amount: number;
  item_quantity: number;
  item_description: string;
  /** What the parcel's items are worth, in whole taka, for couriers that insure by value. */
  declared_value?: number;
  /** The courier's own names for where the parcel goes (see `CourierProvider.destination`). */
  destination?: Record<string, string>;
};

export type Booking = {
  /** The courier's id for the parcel, used to ask for its status. */
  consignment_id: string;
  /** What the customer tracks with (the consignment id unless the courier has its own code). */
  tracking_number: string;
  raw_status: string | null;
};

export type Tracking = {
  /** null = a courier status we do not map: the store status stays as it was. */
  status: CourierStatus | null;
  raw_status: string;
};

/** What the courier charges for a parcel, in whole taka. */
export type Quote = { delivery_fee: number; cod_fee: number | null };

/** A place the courier delivers to, in the courier's own numbering. */
export type Area = { id: string; name: string };

/**
 * One courier. `book` and `track` are what every courier has; the rest is there only when the
 * courier's API document has it, so callers ask `"cancel" in provider` before offering it.
 * `quote` and `areas` take the courier's own query names (see each provider).
 */
export interface CourierProvider {
  book(parcel: Parcel): Promise<Booking>;
  track(consignmentId: string): Promise<Tracking>;
  /** Proves the saved keys work without booking anything; throws a CourierError when not. */
  check?(): Promise<void>;
  /** Cancels a booked parcel on the courier's side; throws when the courier refuses. */
  cancel?(consignmentId: string, reason: string): Promise<void>;
  quote?(params: Record<string, string>): Promise<Quote>;
  areas?(params: Record<string, string>): Promise<Area[]>;
  /**
   * What staff must give for each parcel because the shop's address does not hold it, in the
   * courier's own names (see `areas`). Booking is refused until every one is given.
   */
  destination?: readonly string[];
}

/** The optional calls, by the name the admin API uses. */
export const COURIER_ACTIONS = ["check", "cancel", "quote", "areas"] as const;
export type CourierAction = (typeof COURIER_ACTIONS)[number];

/**
 * A courier's status callback. The store never takes a status from the callback itself: an
 * accepted callback only makes the store ask the courier's API about that parcel now, so a
 * leaked callback secret cannot change an order.
 */
export type CourierWebhook = {
  /** The connector field that holds the callback secret; the callback is off while it is empty. */
  secretField: string;
  /** Does the request carry the secret the way this courier's document says? */
  authentic(
    req: { headers: Record<string, unknown>; query: Record<string, unknown> },
    values: Record<string, string>,
  ): boolean;
  /**
   * The fields of the callback's body that are stored (ids, statuses, times). Never a name, a
   * phone number or an address: anything not listed here is dropped before the row is written.
   */
  keep: readonly string[];
  /** The parcel a callback is about; null when it is about something else (a test call, a store). */
  parcel(body: Record<string, unknown>): { consignment_id: string; reference: string } | null;
  /** The answer the courier expects (default: 200, no headers). */
  answer?(values: Record<string, string>): { status: number; headers?: Record<string, string> };
};

/** Decrypted connector values → provider. Server only. */
export type ProviderFactory = (values: Record<string, string>) => CourierProvider;

/** A failure staff can act on. The message never holds keys, only the courier's own wording. */
export class CourierError extends Error {
  /**
   * `refused` = the courier clearly said no (see `isRefusal`), so nothing was booked. Without it
   * (no answer, a 5xx, an answer we cannot read) a booking may exist on the courier's side.
   */
  constructor(
    message: string,
    readonly refused = false,
  ) {
    super(message);
    this.name = "CourierError";
  }
}

/** Text from a courier is capped before it is stored or shown. */
export const MAX_ID = 64;
export const MAX_RAW_STATUS = 100;
/** A clear "no". Not 408 (timed out) nor 409 (conflict: the parcel may be there already). */
export const isRefusal = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 409;

/** A courier id as text, or null when it is missing or longer than an id can be. */
export function courierId(value: unknown): string | null {
  const id = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  return id && id.length <= MAX_ID ? id : null;
}

/** The courier's status wording, cut to a sane length; null when there is none. */
export function rawStatus(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_RAW_STATUS) : null;
}

const TIMEOUT_MS = 15_000;
/** Waits before a second and third try of a safe request. Tests set this to zeros. */
export const retry = { delaysMs: [300, 1200] };

export type CourierResponse = { status: number; body: Record<string, unknown> };

/**
 * One JSON call to a courier. `retries: true` (reads and token requests only) tries again after a
 * network error, a timeout, 429 or 5xx. Creating a parcel is never retried here: a second try
 * after a lost answer could book the parcel twice, so staff decide.
 */
export async function courierFetch(
  courier: string,
  url: string,
  init: { method: "GET" | "POST" | "PATCH"; headers: Record<string, string>; body?: unknown },
  { retries = false } = {},
): Promise<CourierResponse> {
  const attempts = retries ? retry.delaysMs.length + 1 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: init.method,
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // Never followed: a redirect to another host would carry the courier's key headers there.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < attempts) {
        await wait(attempt);
        continue;
      }
      const body = (await res.json().catch(() => null)) as unknown;
      return {
        status: res.status,
        body: body && typeof body === "object" ? (body as Record<string, unknown>) : {},
      };
    } catch {
      if (attempt < attempts) {
        await wait(attempt);
        continue;
      }
      throw new CourierError(`${courier} did not answer.`);
    }
  }
}

const wait = (attempt: number) =>
  new Promise((r) => setTimeout(r, retry.delaysMs[attempt - 1] ?? 0));

/** The courier's own reasons from an error body (`message`, `errors: {field: [text]}`), as text. */
export function courierReasons(body: Record<string, unknown>): string {
  const errors = body.errors && typeof body.errors === "object" ? body.errors : {};
  const details = Object.values(errors)
    .flat()
    .filter((e): e is string => typeof e === "string");
  const text = details.length
    ? details.join(" ")
    : typeof body.message === "string"
      ? body.message
      : "";
  return text.slice(0, 300);
}

/** Two secrets compared without telling how many characters matched. */
export function sameSecret(given: unknown, saved: string | undefined): boolean {
  if (typeof given !== "string" || !saved) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(saved).digest();
  return timingSafeEqual(a, b);
}
