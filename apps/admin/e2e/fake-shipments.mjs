// Orders → Shipments (issue 581) for e2e/fake-medusa.mjs: GET /admin/shipments (the route in
// apps/backend/src/api/admin/shipments), its figures per courier, and the labels' PDF. It filters,
// counts and limits as the route does. Made-up people and couriers' names only.

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * DAY).toISOString();
/** YYYY-MM-DD in Dhaka. */
const day = (ms) => new Date(ms + 6 * 3_600_000).toISOString().slice(0, 10);
const orderId = (i) => `order_01JG3Z8Q4W5E6R7T8Y9W0V${1000 + i}`;
const GROUPS = ["waiting", "booked", "on_the_way", "on_hold", "failed", "returning", "delivered"];

let options = {};
export const setShipmentsFake = (next) => (options = next);
export const resetShipments = () => (options = {});

/** Parcel `i` belongs to order #(1100 - i) of the orders' fake. */
function parcel(i, group, more = {}) {
  const courier = group === "waiting" ? null : "Pathao";
  const number = courier ? `DX${50_000 + i}` : null;
  return {
    id: `ful_${i}`,
    order_id: orderId(i),
    display_id: 1100 - i,
    parcel: { n: 1, count: 1 },
    packed_at: ago(i / 4),
    sent_at: courier ? ago(i / 4 - 0.1) : null,
    delivered_at: null,
    updated_at: ago(i / 5),
    customer: "Mitu Akter",
    phone: "01700000000",
    area: "Dhaka",
    courier,
    tracking_number: number,
    tracking_url: number ? `https://courier.example/${number}` : null,
    group,
    status: null,
    raw_status: null,
    by_hand: !!courier,
    by_api: false,
    own_delivery: false,
    carried_by: null,
    sandbox: false,
    booking_unclear: false,
    booking_cancelled: false,
    not_arrived: null,
    bookable: !courier,
    cod_amount: 2500 + i * 10,
    ...more,
  };
}
const delivered = (i, days, more) =>
  parcel(i, "delivered", {
    status: "delivered",
    cod_amount: 0,
    sent_at: ago(i / 4 + days),
    packed_at: ago(i / 4 + days),
    delivered_at: ago(i / 4),
    ...more,
  });
const STEADFAST = { courier: "Steadfast", by_hand: false, by_api: true };
const OWN = {
  courier: "Own delivery",
  own_delivery: true,
  tracking_number: null,
  tracking_url: null,
};
const PARCELS = [
  parcel(0, "waiting"),
  parcel(1, "waiting", { booking_unclear: true }),
  parcel(2, "booked", { ...STEADFAST, status: "packed", raw_status: "in_review" }),
  parcel(3, "on_the_way", { status: "handed_to_courier", parcel: { n: 1, count: 2 } }),
  parcel(4, "on_the_way", {
    status: "out_for_delivery",
    tracking_url: "javascript:alert(1)",
    cod_amount: null,
  }),
  parcel(5, "on_the_way", { ...OWN, status: "handed_to_courier", carried_by: "Test Rider" }),
  parcel(6, "on_hold", { ...STEADFAST, status: "failed_attempt", raw_status: "hold" }),
  parcel(7, "failed", { status: "failed_attempt" }),
  parcel(8, "returning", { not_arrived: "lost", cod_amount: 0 }),
  parcel(9, "returning", { ...STEADFAST, status: "returned", cod_amount: 0 }),
  parcel(10, "booked", { ...STEADFAST, status: "packed", sandbox: true, cod_amount: null }),
  // A test that was delivered, a booking cancelled before pickup, and one parcel packed again that
  // still has its courier's name: in the list, in no figure.
  delivered(57, 1, { sandbox: true }),
  parcel(58, "returning", { ...STEADFAST, status: "cancelled", booking_cancelled: true }),
  parcel(59, "waiting", { courier: "Pathao" }),
  delivered(11, 2, { failed_before: true }),
  delivered(12, 1),
  delivered(13, 0.4, OWN),
  delivered(14, 3, STEADFAST),
  // Older than a day's work: enough to fill a second page.
  ...Array.from({ length: 42 }, (_, n) => delivered(15 + n, 2, n % 2 ? STEADFAST : {})),
];

const isCounted = (r) => r.group !== "waiting" && !r.sandbox && !r.booking_cancelled;
const PUBLIC = (limited) => (row) => {
  const out = { ...row };
  delete out.failed_before;
  if (limited) delete out.phone;
  return out;
};

export const LABELS_PDF = "%PDF-1.4\n% labels\n%%EOF\n";

/** `[status, body]` (a string body is a PDF), or null for another route. */
export function shipmentsRoute(req, url, me) {
  const ours = ["/admin/shipments", "/admin/shipments/performance", "/admin/parcel-labels"];
  if (req.method !== "GET" || !ours.includes(url.pathname)) return null;
  const can = (right) => me.permissions.includes(right);
  if (!can("orders.view")) return [403, { type: "not_allowed", message: "Not allowed" }];
  const q = url.searchParams;
  const all = options.empty ? [] : PARCELS;
  const within = (from, to) =>
    all.filter((r) => {
      const packed = day(Date.parse(r.packed_at));
      return (!from || packed >= from) && (!to || packed <= to);
    });

  if (url.pathname === "/admin/parcel-labels") {
    const ids = (q.get("order_ids") ?? "").split(",");
    const size = ["100x150", "a4"].includes(q.get("size"));
    if (!size || !ids.every((id) => all.some((r) => r.order_id === id))) {
      return [404, { type: "not_found", message: "Orders not found" }];
    }
    return [200, LABELS_PDF];
  }

  const own_location = !!options.own_location;
  const capped = !!options.capped;
  if (url.pathname === "/admin/shipments/performance") {
    const [from, to] = [day(NOW - 29 * DAY), day(NOW)];
    const packed = within(from, to);
    const real = packed.filter(isCounted);
    const couriers = [...new Set(real.map((r) => r.courier))].map((courier) => {
      const mine = real.filter((r) => r.courier === courier);
      const count = (is) => mine.filter(is).length;
      const took = mine
        .filter((r) => r.delivered_at)
        .map((r) => (Date.parse(r.delivered_at) - Date.parse(r.sent_at)) / DAY);
      const done = count((r) => r.group === "delivered");
      const returned = count((r) => r.group === "returning");
      return {
        courier,
        parcels: mine.length,
        open: mine.length - done - returned,
        booked: count((r) => r.group === "booked"),
        delivered: done,
        returned,
        lost: count((r) => r.not_arrived === "lost"),
        failed: count((r) => r.group === "failed" || r.failed_before),
        by_api: count((r) => r.by_api),
        days: took.length
          ? Math.round((took.reduce((a, b) => a + b, 0) / took.length) * 10) / 10
          : null,
        timed: took.length,
      };
    });
    couriers.sort((a, b) => b.parcels - a.parcels);
    const tests = packed.filter((r) => r.group !== "waiting" && r.sandbox).length;
    const cancelled = packed.filter((r) => r.booking_cancelled).length;
    return [200, { couriers, tests, cancelled, capped, from, to, own_location }];
  }

  const limited = !can("customers.export");
  const offset = Number(q.get("offset") ?? 0);
  const limit = Number(q.get("limit") ?? 50);
  if (limited && offset + limit > 200) return [403, { type: "not_allowed", message: "200 rows" }];
  const status = q.get("status") ?? "all";
  if (status !== "all" && !GROUPS.includes(status)) {
    return [400, { type: "invalid_data", message: "status" }];
  }
  let [from, to] = [q.get("from") ?? undefined, q.get("to") ?? undefined];
  if (limited) {
    to ??= day(NOW);
    const earliest = day(Date.parse(to) - 30 * DAY);
    from = from && from > earliest ? from : earliest;
  }
  const inDays = within(from, to);
  const courier = q.get("courier");
  const filtered = inDays.filter(
    (r) =>
      (!courier || r.courier === (courier === "none" ? null : courier)) &&
      (!q.has("counted") || isCounted(r)),
  );
  const rows = status === "all" ? filtered : filtered.filter((r) => r.group === status);
  const counts = { all: filtered.length };
  for (const g of GROUPS) counts[g] = filtered.filter((r) => r.group === g).length;
  const out = filtered.filter((r) =>
    ["booked", "on_the_way", "on_hold", "failed"].includes(r.group),
  );
  const cash = (list) => ({
    total: list.reduce((sum, r) => sum + (r.cod_amount ?? 0), 0),
    unsure: list.filter((r) => r.cod_amount === null).length,
  });
  const real = out.filter((r) => !r.sandbox);
  return [
    200,
    {
      shipments: rows.slice(offset, offset + limit).map(PUBLIC(!can("customers.view"))),
      count: rows.length,
      offset,
      limit,
      counts,
      cod: {
        ...cash(real.filter((r) => !r.own_delivery)),
        tests: out.length - real.length,
        own: cash(real.filter((r) => r.own_delivery)),
      },
      couriers: [...new Set(inDays.map((r) => r.courier).filter(Boolean))].sort(),
      capped,
      from,
      to,
      own_location,
    },
  ];
}
