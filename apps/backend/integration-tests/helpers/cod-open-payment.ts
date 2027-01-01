import { TestEventUtils, type medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  capturePaymentWorkflow,
  createOrderPaymentCollectionWorkflow,
} from "@medusajs/medusa/core-flows";
import { COD_PROVIDER, DELIVERY_DHAKA, SHOWROOM_PROVIDER } from "../../src/lib/seed-store";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import openCashBesideOnline from "../../src/subscribers/open-cash-beside-online";
import { placeOrder, recordAdvance } from "./checkout";
import { staffUser } from "./staff";

// The shop, the orders and the money of the cod-open-payment*.spec.ts files (issue 1845). Orders
// here are n × 5,000 + 80 delivery taka. Test data only.

export type Money = {
  summary: { pending_difference: number };
  payment_collections: {
    id: string;
    status: string;
    amount: number;
    payments: {
      id: string;
      amount: number;
      canceled_at: string | null;
      captured_at: string | null;
      captures: { amount: number }[];
    }[];
  }[];
};

type Runner = Parameters<Parameters<typeof medusaIntegrationTestRunner>[0]["testSuite"]>[0];

/** What every test of these files uses. Call it in the `describe`: it sets its own hooks. */
export function cashOrderShop({ api, getContainer }: Pick<Runner, "api" | "getContainer">) {
  let owner: Awaited<ReturnType<typeof staffUser>>;
  const opts = () => ({ headers: owner.headers, validateStatus: () => true });
  const send = (path: string, body: object = {}) => api.post(path, body, opts());
  const post = async (path: string, body: object = {}) => {
    const res = await send(path, body);
    expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
    return res.data;
  };
  const graph = async <T>(fields: string[], id: string) =>
    (
      await getContainer()
        .resolve(ContainerRegistrationKeys.QUERY)
        .graph({ entity: "order", fields, filters: { id } })
    ).data[0] as unknown as T;

  beforeEach(async () => {
    await seedRoles(getContainer());
    owner = await staffUser(getContainer(), "owner");
  });
  afterEach(() => jest.restoreAllMocks());

  const newOrder = async (quantity = 2, provider = COD_PROVIDER, option = DELIVERY_DHAKA) =>
    (await placeOrder(api, getContainer(), { option, provider, quantity })).order.id;
  const itemOf = async (id: string) =>
    (await graph<{ items: { id: string }[] }>(["items.id"], id)).items[0]!.id;
  const payments = async (id: string) =>
    await graph<Money>(
      [
        "summary.*",
        "payment_collections.*",
        "payment_collections.payments.*",
        "payment_collections.payments.captures.amount",
      ],
      id,
    );
  /** Owed, the open amounts (one per open payment), what was recorded, collections to be paid. */
  const money = async (id: string) => {
    const o = await payments(id);
    const all = o.payment_collections.flatMap((c) => c.payments);
    const got = (p: (typeof all)[number]) =>
      p.captures.reduce((sum, c) => sum + Number(c.amount), 0);
    return {
      owed: Number(o.summary.pending_difference),
      open: all
        .filter((p) => !p.canceled_at && !p.captured_at)
        .map((p) => Number(p.amount) - got(p)),
      recorded: all.reduce((sum, p) => sum + got(p), 0),
      waiting: o.payment_collections.filter((c) => c.status === "not_paid").length,
    };
  };
  const openPayment = async (id: string) =>
    (await payments(id)).payment_collections
      .flatMap((c) => c.payments)
      .find((p) => !p.canceled_at && !p.captured_at)!.id;
  const advance = (id: string, amount?: number, staff = owner) =>
    recordAdvance(api, id, staff, amount);
  const capture = async (id: string, amount?: number) =>
    send(`/admin/payments/${await openPayment(id)}/capture`, amount ? { amount } : {});

  const beginEdit = async (id: string, quantity: number) => {
    await post("/admin/order-edits", { order_id: id });
    await post(`/admin/order-edits/${id}/items/item/${await itemOf(id)}`, { quantity });
  };
  const edit = async (id: string, quantity: number) => {
    await beginEdit(id, quantity);
    await post(`/admin/order-edits/${id}/confirm`);
  };
  const pack = async (id: string, quantity: number) => {
    const items = [{ id: await itemOf(id), quantity }];
    const read = async () =>
      (await graph<{ fulfillments: { id: string }[] }>(["fulfillments.id"], id)).fulfillments.map(
        (f) => f.id,
      );
    const known = await read();
    await post(`/admin/orders/${id}/fulfillments`, { items });
    const parcel = (await read()).find((f) => !known.includes(f))!;
    const base = `/admin/orders/${id}/fulfillments/${parcel}`;
    return {
      id: parcel,
      cancel: () => send(`${base}/cancel`),
      ship: () =>
        post(`${base}/shipments`, {
          items,
          labels: [{ tracking_number: "TRACK-001", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        }),
      deliver: () => post(`${base}/mark-as-delivered`),
    };
  };
  const beginReturn = async (id: string, quantity: number) => {
    const r = (await post("/admin/returns", { order_id: id })).return.id as string;
    const items = [{ id: await itemOf(id), quantity }];
    await post(`/admin/returns/${r}/request-items`, { items });
    return { id: r, items };
  };
  const receive = async (r: { id: string; items: object[] }) => {
    await post(`/admin/returns/${r.id}/receive`);
    await post(`/admin/returns/${r.id}/receive-items`, { items: r.items });
    await post(`/admin/returns/${r.id}/receive/confirm`);
  };
  const parcelCash = async (id: string) =>
    (await api.get(`/admin/orders/${id}/parcel-cash`, opts())).data as {
      parcels: { cod_amount: number | null; sent: number | null }[];
      uncollected: number | null;
    };
  const audits = (id: string) =>
    getContainer()
      .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
      .listAuditEntries({ action: "payment.cash_due_changed", entity_id: id });

  /** "Cash received" as the order page sends it, with the open amount that it shows. */
  const collected = async (id: string, amount: number, staff = owner, more = {}) => {
    const path = `/admin/orders/${id}/cash-collected`;
    const open = (await api.get(path, opts())).data.cash?.open ?? 1;
    return api.post(
      path,
      { amount, open, ...more },
      { headers: staff.headers, validateStatus: () => true },
    );
  };
  const cashRows = async () =>
    (
      (await api.get("/admin/cod-cash", opts())).data.orders as {
        order_id: string;
        amount: number | null;
      }[]
    ).map((r) => [r.order_id, r.amount]);
  const bringBack = async (id: string, quantity: number) => {
    const r = await beginReturn(id, quantity);
    await post(`/admin/returns/${r.id}/request`);
    await receive(r);
  };
  const credit = (id: string, amount: number) =>
    post(`/admin/orders/${id}/credit-lines`, {
      amount,
      reference: "goodwill",
      reference_id: "test",
    });

  const received = (id: string, action = "payment.cash_choice") =>
    getContainer()
      .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
      .listAuditEntries({ action, entity_id: id });

  const paidLess = async (id: string) =>
    (
      (await api.get("/admin/cod-cash", opts())).data.paid_less as {
        order_id: string;
        to_collect: number;
        paid: number;
      }[]
    )
      .filter((r) => r.order_id === id)
      .map((r) => [r.to_collect, r.paid]);

  const lessRow = async (id: string) =>
    (
      (await api.get("/admin/cod-cash", opts())).data.paid_less as {
        order_id: string;
        payment_id: string;
        late: number;
        recorded: number;
      }[]
    ).find((r) => r.order_id === id)!;
  /** Money that came in after staff said that the customer paid less (issue 1965). */
  const later = async (id: string, amount: unknown, missing: number, staff = owner) => {
    const { payment_id, recorded } = await lessRow(id);
    return api.post(
      `/admin/orders/${id}/late-cash`,
      { payment_id, amount, missing, recorded },
      { headers: staff.headers, validateStatus: () => true },
    );
  };

  const next = async (id: string) =>
    (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash;

  /** Staff accept an exchange of `quantity` units for as many at another price. */
  const exchange = async (
    id: string,
    quantity: number,
    unit_price: number,
    delivery = 0,
    line?: string,
  ) => {
    // The oldest line first: the ids are made in order.
    const lines = async () =>
      (
        await graph<{ items: { id: string; variant_id: string }[] }>(
          ["items.id", "items.variant_id"],
          id,
        )
      ).items.sort((a, b) => (a.id < b.id ? -1 : 1));
    const all = await lines();
    const old = line ? all.find((l) => l.id === line) : all[0];
    const change = (await post("/admin/exchanges", { order_id: id })).exchange.id as string;
    const items = [{ id: old!.id, quantity }];
    const { return: back } = await post(`/admin/exchanges/${change}/inbound/items`, { items });
    await post(`/admin/exchanges/${change}/outbound/items`, {
      items: [{ variant_id: old!.variant_id, quantity, unit_price }],
    });
    if (delivery) {
      const options = await getContainer()
        .resolve(Modules.FULFILLMENT)
        .listShippingOptions({}, { relations: ["type"] });
      await post(`/admin/exchanges/${change}/outbound/shipping-method`, {
        shipping_option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id,
        custom_amount: delivery,
      });
    }
    await post(`/admin/exchanges/${change}/request`);
    const added = (await lines()).at(-1)!.id;
    return { change, back: { id: back.id as string, items }, added };
  };
  const packLine = async (id: string, line: string, quantity: number) => {
    await post(`/admin/orders/${id}/fulfillments`, { items: [{ id: line, quantity }] });
    const { fulfillments } = await graph<{
      fulfillments: { id: string; created_at: string }[];
    }>(["fulfillments.id", "fulfillments.created_at"], id);
    return fulfillments.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0]!.id;
  };
  const cashOf = async (id: string, parcel: string) => {
    const { parcels } = (await api.get(`/admin/orders/${id}/parcel-cash`, opts())).data;
    return (parcels as { id: string; cod_amount: number | null }[]).find((p) => p.id === parcel)!
      .cod_amount;
  };
  /** An order of `quantity` units, delivered and paid: in advance, or at the door. */
  const paidOrder = async (when: "before" | "after", quantity: number) => {
    const id = await newOrder(quantity);
    if (when === "before") expect((await advance(id)).status).toBe(200);
    const parcel = await pack(id, quantity);
    await parcel.ship();
    await parcel.deliver();
    if (when === "after") expect((await capture(id)).status).toBe(200);
    expect(await money(id)).toMatchObject({ owed: 0, open: [] });
    return id;
  };

  const shipLine = (id: string, parcel: string, line: string) =>
    post(`/admin/orders/${id}/fulfillments/${parcel}/shipments`, {
      items: [{ id: line, quantity: 1 }],
      labels: [{ tracking_number: "TRACK-002", tracking_url: "", label_url: "" }],
      additional_data: { courier: "Pathao" },
    });

  // Money before the delivery: only as an advance (issue 1921).
  const advanceOf = async (id: string) =>
    (await api.get(`/admin/orders/${id}/advance`, opts())).data.advance;
  const refusedAs = (res: { status: number; data: { code?: string } }) => [
    res.status,
    res.data.code,
  ];

  const setPayment = (id: string, set: string) =>
    getContainer()
      .resolve(ContainerRegistrationKeys.PG_CONNECTION)
      .raw(`update payment set ${set} where id = ?`, [id]);
  /** Also waits for what the shop does by itself after this event. */
  const heard = async (event: string, job: () => Promise<unknown>) => {
    const bus = getContainer().resolve(Modules.EVENT_BUS);
    const done = TestEventUtils.waitSubscribersExecution(event, bus as never);
    done.catch(() => undefined); // when the job fails, the event never comes
    await job();
    await done;
  };

  /** A bKash payment of 2,000 beside the cash one, as a row only: no gateway is asked. */
  const besideBkash = async (id: string, state: "captured" | "cancelled" | "open") => {
    const module = getContainer().resolve(Modules.PAYMENT);
    const { result } = await createOrderPaymentCollectionWorkflow(getContainer()).run({
      input: { order_id: id, amount: 2000 },
    });
    const session = await module.createPaymentSession(result[0]!.id, {
      provider_id: SHOWROOM_PROVIDER,
      amount: 2000,
      currency_code: "bdt",
      data: {},
    });
    const { id: payment } = (await module.authorizePaymentSession(session.id, {}))!;
    if (state === "captured") {
      await heard("payment.captured", () =>
        capturePaymentWorkflow(getContainer()).run({ input: { payment_id: payment } }),
      );
    }
    if (state === "cancelled") await module.cancelPayment(payment);
    await setPayment(payment, `provider_id = 'pp_bkash_default'`);
    if (state === "captured") {
      // Heard above while the row still said "showroom".
      const event = { name: "payment.captured", data: { id: payment } };
      await openCashBesideOnline({ event, container: getContainer() } as never);
    }
    return payment;
  };

  return {
    /** The owner of this test: read it in a `beforeEach`. */
    now: () => ({ owner }),
    opts,
    send,
    post,
    graph,
    newOrder,
    itemOf,
    payments,
    money,
    openPayment,
    advance,
    capture,
    beginEdit,
    edit,
    pack,
    beginReturn,
    receive,
    parcelCash,
    audits,
    collected,
    cashRows,
    bringBack,
    credit,
    received,
    paidLess,
    lessRow,
    later,
    next,
    exchange,
    packLine,
    cashOf,
    paidOrder,
    shipLine,
    advanceOf,
    refusedAs,
    setPayment,
    heard,
    besideBkash,
  };
}
export type CashOrderShop = ReturnType<typeof cashOrderShop>;
