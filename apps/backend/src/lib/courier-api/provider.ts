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

export interface CourierProvider {
  book(parcel: Parcel): Promise<Booking>;
  track(consignmentId: string): Promise<Tracking>;
}

/** Decrypted connector values → provider. Server only. */
export type ProviderFactory = (values: Record<string, string>) => CourierProvider;

/** A failure staff can act on. The message never holds keys, only the courier's own wording. */
export class CourierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CourierError";
  }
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
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: unknown },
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
      throw new CourierError(`${courier} did not answer. Try again in a minute.`);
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
