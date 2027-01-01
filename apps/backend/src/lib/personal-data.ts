import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
} from "@medusajs/framework/utils";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "./audit/record";
import { normalizeBdMobile } from "./bd-mobile";
import { paymentsHeld, turnKey } from "./cart-owner";
import { confirmedCustomerSql } from "./email-confirmation";
import { fingerprintOf, warningsOf } from "./customer-warnings";
import { emailHash } from "./email-opt-out";
import { moneyOfOrder, refundOpen, PAYMENT_UNCLEAR } from "./erase-refusals";
import { withOrderMetadataLock } from "./order-metadata";
import { realOrderNumber } from "./order-number";
import { openRefundsOf } from "./payments/gateway-refunds";
import { paymentWaiting } from "./payments/payment-checks";
import { openPaymentsOf } from "./payments/staff-notes";
import { heldOf } from "./payments/unsettled-payments";
import { deletePrivateFiles, listPrivateFiles } from "./private-files";
import { forgetRevocation } from "./session-revocation";
import { withLocks } from "./stock-lock";

// A customer's personal data, for an access request ("send me what you hold") and an erasure
// request ("delete my data"), security review M2. Staff side, Owner only, every run audited
// (api/admin/customers/[id]/personal-data, .../erase). What is kept and why:
// docs/runbooks/personal-data-requests.md.
//
// Erasure runs as one SQL transaction over every table that holds the person's details, so it
// either happens completely or not at all. All modules share this installation's database;
// the integration test (personal-data.spec.ts) fails if a table or column it names changes.

/** What replaces an email in rows that need one (alerts, requests): never deliverable. */
export const ERASED_EMAIL = "erased@erased.invalid";
/** What replaces the address or number of a stored notification: nothing is sent to it. */
export const ERASED_RECIPIENT = "erased";

// Why an erase is refused; nothing has changed then. Shown to the Owner (বাংলা: admin/lib/sdk.ts).
export const EMAIL_BEING_SENT = "An email is being sent, try again in a minute.";
/** An online payment that has no answer yet stops the erase for so long. */
const PAYMENT_HOURS = 24;
export const PAYMENT_IN_PROGRESS =
  "Nothing was erased. This customer started an online payment less than 24 hours ago, and it may still go through. Try again when the 24 hours are over.";
export const PAID_WITHOUT_ORDER =
  "Nothing was erased. This customer paid online, but no order was made. Go to Orders → Order queue and find the payment at the top. Have you sent all the money back? Then press “Record: I have sent this refund”. If the button there is “Done, remove from the list”, write what you did and press that. After that you can erase. A new payment can take 15 minutes to appear. If it is still not there, tell the developer.";
const POINTS_UNSEEN =
  "This customer still has open returns, warranties or amounts. Read them and confirm first.";
export const CHECKOUT_RUNNING =
  "Nothing was erased. This customer is placing an order right now. Try again in a minute.";
export const ERASE_TOO_SLOW =
  "The erase took too long and was stopped. Nothing was erased. Try again later. If it happens again, tell the developer.";

/** The order got a customer meanwhile: an erase of the order has given it one, or staff did. */
const ORDER_HAS_CUSTOMER =
  "Nothing was erased. This order has a customer now, or its personal data was already erased. Reload the page.";

/** Another Owner erased the customer, with the same request, just before. */
const ALREADY_ERASED = "This customer's personal data was already erased. Reload the page.";

const refused = (why: string) => new MedusaError(MedusaError.Types.NOT_ALLOWED, why);

/** The longest one statement of the erase may run or wait for a row; then all of it is undone. */
const STATEMENT_TIMEOUT = "20s";
/** PostgreSQL's code for a statement that was stopped (`statement_timeout`). */
const QUERY_CANCELED = "57014";

type Pg = {
  raw: (
    sql: string,
    bindings?: unknown[] | Record<string, unknown>,
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }>;
  transaction: <T>(fn: (trx: Pg) => Promise<T>) => Promise<T>;
};

const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const qOf = async (pg: Pg, sql: string, bindings: Record<string, unknown>) =>
  (await pg.raw(sql, bindings)).rows;

/** The customer's id, email and phone for a personal-data action; 404 when there is none. */
export const personalDataCustomer = (container: MedusaContainer, id: string) =>
  customerOf(pgOf(container), id);

type Who = { id: string; email: string | null; phone: string | null };

/** Also a customer record that was deleted (issue 2010): the details on their orders are still there. */
async function customerOf(pg: Pg, id: string): Promise<Who & Record<string, unknown>> {
  const { rows } = await pg.raw(
    `select id, email, phone, first_name, last_name, company_name, has_account, metadata,
            created_at, deleted_at
       from customer where id = ?`,
    [id],
  );
  if (!rows[0]) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Customer not found");
  return rows[0] as Who & Record<string, unknown>;
}

/** A mobile in the form 01…, however it was saved (01…, 8801…, +8801…). Null when there is none. */
export const MOBILE = (value: string) =>
  `nullif(regexp_replace(regexp_replace(${value}, '[^0-9]', '', 'g'), '^0*8801', '01'), '')`;
const PHONE_IS = (column: string, binding: string) =>
  `${MOBILE(column)} = ${MOBILE(`cast(:${binding} as text)`)}`;
/** A customer record with this customer's email or mobile. */
export const SAME_EMAIL = `lower(email) = lower(:email)`;
export const SAME_PHONE = PHONE_IS("phone", "phone");
/**
 * The `customer_id` of every order and every saved address with this customer's mobile, null for an
 * order without a customer. Often the only place with a guest's mobile: the record the checkout
 * makes for them has none. An erase empties these addresses. The matching order addresses are
 * collected once, so that many orders with one mobile stay fast.
 */
export const ADDRESSES_WITH_PHONE = `(
  with matching as materialized (select id from order_address where ${SAME_PHONE})
  select o.customer_id from "order" o
   where o.deleted_at is null
     and (o.shipping_address_id in (select id from matching)
          or o.billing_address_id in (select id from matching))
  union all
  select customer_id from customer_address where deleted_at is null and ${SAME_PHONE})`;

/**
 * Whose is a row? One rule for the export, the erase and the count of what stays:
 * - A row with a customer id is that customer's only.
 * - A row without one (guest alerts, tickets, leads, sent emails) is this customer's by its email,
 *   when no other customer who is not deleted has that email too.
 * - By its phone, when nobody else has the phone (also not in a saved address, or on the address of
 *   an order), and only if the row's email is not another customer's: then the email says whose it
 *   is.
 *
 * "own" asks that. "any" asks for the same email or phone, whoever else has it: what is "any" but
 * not "own" stays, and is shown to the Owner (`keptForOthers`). `own_email` and `own_phone` are
 * null when somebody else has them, which matches nothing.
 */
type By = "own" | "any";
/** `table` is also how the query names the row (the table itself, or its alias). */
type Match = (table: string, by?: By) => string;
const GUEST_MATCH: Match = (table, by = "own") =>
  by === "any"
    ? `(lower(${table}.email) = lower(:email) or ${PHONE_IS(`${table}.phone`, "phone")})`
    : `(lower(${table}.email) = lower(:own_email)
        or (${PHONE_IS(`${table}.phone`, "own_phone")}
            and not exists (select 1 from customer other
                             where other.id <> :id and other.deleted_at is null
                               and lower(other.email) = lower(${table}.email))))`;
const DEMAND_MATCH: Match = (table, by) =>
  `(${table}.customer_id = :id or (${table}.customer_id is null and ${GUEST_MATCH(table, by)}))`;
const PRICE_MATCH: Match = (table, by = "own") =>
  `(${table}.customer_id = :id or (${table}.customer_id is null
    and lower(${table}.email) = lower(:${by === "any" ? "email" : "own_email"})))`;
const OWN_ORDERS = `(select id from "order" where customer_id = :id)`;
/** Parcel events (issue 483) of the customer's orders: cancelled parcels and withdrawn ones too. */
const PARCEL_EVENTS_MATCH = `fulfillment_id in
  (select ofl.fulfillment_id from order_fulfillment ofl join "order" o on o.id = ofl.order_id
    where o.customer_id = :id)`;
/**
 * A cart belongs to its order: the carts of the customer's orders, and the customer's own carts
 * except one whose order is another customer's.
 */
const OWN_CARTS = `(
  select cart_id from order_cart where order_id in ${OWN_ORDERS}
  union
  select c.id from cart c
   where c.customer_id = :id
     and not exists (select 1 from order_cart oc join "order" o on o.id = oc.order_id
                      where oc.cart_id = c.id and oc.deleted_at is null
                        and o.customer_id is distinct from :id))`;
/**
 * Every edit of an order's address or email makes a new row or value and leaves the old one in the
 * order's change history (`details` = `{type, old, new}`), the only place that still names it.
 */
const ORDER_EDITS = (type: string) => `
  select details->'old'${type} as v from order_change_action
   where action = 'UPDATE_ORDER_PROPERTIES' and order_id in ${OWN_ORDERS}
  union select details->'new'${type} from order_change_action
   where action = 'UPDATE_ORDER_PROPERTIES' and order_id in ${OWN_ORDERS}`;
/**
 * Sent-email records (`notification n`) of the customer. An order can have another email than the
 * account; a "new order" email to staff about the same order is not theirs, nor is an email about
 * another customer's order. A text about the order counts by the numbers of its own addresses.
 */
const OWN_EMAILS: Match = (_, by = "own") => `(n.receiver_id = :id
  or (n.receiver_id is null
      and (lower(n."to") = lower(:${by === "any" ? "email" : "own_email"})
           or (n."to" not like '%@%' and ${PHONE_IS('n."to"', by === "any" ? "phone" : "own_phone")}))
      and not exists (select 1 from "order" o
                       where n.resource_type = 'order' and o.id = n.resource_id
                         and o.customer_id <> :id))
  or (n.resource_type = 'order' and n.resource_id in ${OWN_ORDERS}
      and (lower(n."to") in (
             select lower(email) from "order" where customer_id = :id and email is not null
             union select lower(v) from (${ORDER_EDITS("#>>'{}'")}) edits where v like '%@%')
           or (n."to" not like '%@%' and ${MOBILE('n."to"')} in (
             select ${MOBILE("phone")} from order_address
              where id in (select shipping_address_id from "order" where customer_id = :id
                           union select billing_address_id from "order" where customer_id = :id
                           union select v from (${ORDER_EDITS("->>'id'")}) edits)
                and phone is not null)))))`;
/**
 * Medusa writes the whole record back, address included, when a send ends. So while one runs (a
 * new record, or one marked `_sending` by a later try) the erase waits.
 */
const BEING_SENT = `(n.status = 'pending' and n.created_at > now() - interval '1 minute')
  or cast(n.data->>'_sending' as timestamptz) > now() - interval '1 minute'`;
/**
 * What stays of an order's metadata: the language, the milestones, and of the call log and the
 * customer's own cancel what happened and when. Texts (the checkout note, staff notes, call notes,
 * the reason for the cancel) and any key staff typed in themselves go.
 */
const KEPT_ORDER_METADATA = `jsonb_strip_nulls(jsonb_build_object(
  'locale', metadata->'locale',
  'tracking', metadata->'tracking',
  'pickup_ready', metadata->'pickup_ready',
  'customer_cancel', case when jsonb_typeof(metadata->'customer_cancel') = 'object'
    then (metadata->'customer_cancel') - 'reason' end,
  'cod_call', case when jsonb_typeof(metadata->'cod_call') = 'array' then
    (select jsonb_agg(c - 'note') from jsonb_array_elements(metadata->'cod_call') c
      where jsonb_typeof(c) = 'object') end))`;
/**
 * Builder leads (issue 610) are a guest form with a mobile and no email or customer id: matched by
 * the customer's phone only.
 */
const LEAD_MATCH: Match = (table, by = "own") =>
  PHONE_IS(`${table}.phone`, by === "any" ? "phone" : "own_phone");
/** The number of an order (`o`), or null while it has none (issue 2271). */
const REAL_NUMBER = `case when o.display_id > 0 then o.display_id end`;
/** Checkout addresses (`a`) that no cart uses any more. */
const LOOSE = `not exists (select 1 from cart c where c.shipping_address_id = a.id)
            and not exists (select 1 from cart c where c.billing_address_id = a.id)`;

/**
 * The values the matches above bind. Alerts, requests, tickets and leads store a mobile as
 * "01XXXXXXXXX", so a customer saved in another form (+880…, an old import) is matched in that form.
 * An empty or whitespace-only email or phone binds null, which matches nothing: erased leads and
 * product requests hold "" (issue 1614).
 */
export const named = (who: Who) => ({
  id: who.id,
  email: who.email?.trim() ? who.email : null,
  phone: who.phone?.trim() ? (normalizeBdMobile(who.phone) ?? who.phone) : null,
});

type Matched = ReturnType<typeof named> & { own_email: string | null; own_phone: string | null };

/**
 * `named`, and which of the two are nobody else's: no other customer who is not deleted has it, and
 * for the phone, no saved address or order of anybody else.
 */
async function matched(pg: Pick<Pg, "raw">, customer: Who): Promise<Matched> {
  const who = named(customer);
  const { rows } = await pg.raw(
    `select exists (select 1 from customer
                     where id <> :id and deleted_at is null and ${SAME_EMAIL}) as email,
            exists (select 1 from customer
                     where id <> :id and deleted_at is null and ${SAME_PHONE})
              or exists (select 1 from ${ADDRESSES_WITH_PHONE} theirs
                          where theirs.customer_id is distinct from :id) as phone`,
    who,
  );
  return {
    ...who,
    own_email: rows[0]?.email ? null : who.email,
    own_phone: rows[0]?.phone ? null : who.phone,
  };
}

const KEPT_KINDS = ["tickets", "leads", "requests", "alerts", "emails", "addresses"] as const;
type KeptKind = (typeof KEPT_KINDS)[number];
/** Rows that stay because somebody else has the same email or phone, per kind. */
export type KeptForOthers = Record<KeptKind, number>;
type KeptRow = { kind: KeptKind; id: string; label: string; created_at: Date };

/**
 * What an erase of this customer leaves because somebody else has the same email or phone; read
 * before the erase. `label` tells rows of a kind apart without what somebody wrote.
 */
export async function listKeptForOthers(
  container: MedusaContainer,
  customer: Who,
): Promise<KeptRow[]> {
  const pg = pgOf(container);
  const who = await matched(pg, customer);
  const kept = (kind: KeptKind, table: string, label: string, match: Match) =>
    `select '${kind}' as kind, id, ${label} as label, created_at from ${table}
      where ${match(table, "any")} and not coalesce(${match(table)}, false)`;
  const { rows } = await pg.raw(
    `${kept("tickets", "contact_ticket", "concat_ws(' ', ticket_number, topic)", GUEST_MATCH)}
     union all ${kept("leads", "builder_lead", "lead_number || ' ' || kind", LEAD_MATCH)}
     union all ${kept("requests", "product_request", "coalesce(product_id, '')", DEMAND_MATCH)}
     union all ${kept("alerts", "stock_alert", "'stock ' || product_id", DEMAND_MATCH)}
     union all ${kept("alerts", "price_alert", "'price ' || product_id", PRICE_MATCH)}
     union all ${kept("emails", "notification n", "coalesce(template, '')", OWN_EMAILS)}
     union all select 'addresses' as kind, a.id, '' as label, a.created_at from cart_address a
      where cast(:own_phone as text) is null and ${PHONE_IS("a.phone", "phone")}
        and a.customer_id is null and ${LOOSE}
     order by kind, created_at, id`,
    who,
  );
  return rows as KeptRow[];
}

export async function keptForOthers(
  container: MedusaContainer,
  customer: Who,
): Promise<KeptForOthers> {
  const rows = await listKeptForOthers(container, customer);
  return Object.fromEntries(
    KEPT_KINDS.map((kind) => [kind, rows.filter((r) => r.kind === kind).length]),
  ) as KeptForOthers;
}

/** Everything this installation holds about the customer, as one JSON document. */
export async function exportPersonalData(container: MedusaContainer, customerId: string) {
  const pg = pgOf(container);
  const customer = await customerOf(pg, customerId);
  const who = await matched(pg, customer);
  const q = async (sql: string, bindings: unknown[] | Record<string, unknown>) =>
    (await pg.raw(sql, bindings)).rows;

  const addresses = await q(
    `select address_name, first_name, last_name, company, phone, address_1, address_2, city,
            province, postal_code, country_code, is_default_shipping, is_default_billing,
            created_at
       from customer_address
      where customer_id = ? and (deleted_at is null or address_1 is not null) order by created_at`,
    [customerId],
  );
  const logins = await q(
    `select p.provider, p.entity_id as login, p.created_at
       from provider_identity p join auth_identity a on a.id = p.auth_identity_id
      where a.app_metadata->>'customer_id' = ? and p.deleted_at is null and a.deleted_at is null`,
    [customerId],
  );
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "created_at",
      "status",
      "email",
      "currency_code",
      "total",
      "shipping_total",
      "discount_total",
      "items.title",
      "items.variant_sku",
      "items.quantity",
      "items.unit_price",
      "shipping_address.*",
      "billing_address.*",
    ],
    filters: { customer_id: customerId },
  });
  const reviews = await q(
    `select product_id, author_name, rating, title, text, status, created_at, deleted_at
       from product_review where customer_id = ? order by created_at`,
    [customerId],
  );
  const questions = await q(
    `select product_id, author_name, question, status, answer, created_at, deleted_at
       from product_question where customer_id = ? order by created_at`,
    [customerId],
  );
  // Whether staff stopped the customer from writing reviews and questions (issue 326).
  const reviewBlocks = await q(
    `select created_at from review_block where customer_id = ? and deleted_at is null`,
    [customerId],
  );
  const stockAlerts = await q(
    `select variant_id, product_id, email, phone, locale, status, notified_at, created_at
       from stock_alert where ${DEMAND_MATCH("stock_alert")} and deleted_at is null order by created_at`,
    who,
  );
  const priceAlerts = await q(
    `select variant_id, product_id, email, target_amount, locale, status, notified_at, created_at
       from price_alert where ${PRICE_MATCH("price_alert")} and deleted_at is null order by created_at`,
    who,
  );
  const requests = await q(
    `select variant_id, product_id, product_text, quantity, name, phone, email, note, locale,
            status, created_at
       from product_request where ${DEMAND_MATCH("product_request")} and deleted_at is null order by created_at`,
    who,
  );
  const contactTickets = await q(
    `select ticket_number, topic, message, attachment_name, locale, status, created_at
       from contact_ticket where ${GUEST_MATCH("contact_ticket")} and deleted_at is null order by created_at`,
    who,
  );
  const builderLeads = await q(
    `select lead_number, kind, name, phone, area, preferred_date, note, package, locale, status,
            created_at
       from builder_lead where ${LEAD_MATCH("builder_lead")} and deleted_at is null order by created_at`,
    who,
  );
  const wishlist = await q(
    `select variant_id, product_id, added_amount, created_at
       from wishlist_item where customer_id = ? and deleted_at is null order by created_at`,
    [customerId],
  );
  const savedPackages = await q(
    `select name, builder, request, total_at_save, lines_at_save, created_at, updated_at
       from saved_package where customer_id = ? and deleted_at is null order by created_at`,
    [customerId],
  );
  const emailChanges = await q(
    `select old_email, new_email, created_at, expires_at, consumed_at
       from email_change_token where customer_id = ? and deleted_at is null order by created_at`,
    [customerId],
  );
  const emailConfirmation = await q(
    `select email, confirmed_at, source, holder_email, token_email, token_expires_at
       from customer_email_confirmation where customer_id = ? and deleted_at is null`,
    [customerId],
  );
  // By address, not by account (issue 1738). The erase keeps these rows on purpose: they hold a
  // hash and say "do not write to this address", which must outlive the account.
  const emailOptOuts = who.own_email
    ? await q(
        `select topic, created_at from email_opt_out
          where email_hash = ? and deleted_at is null order by created_at`,
        [emailHash(who.own_email)],
      )
    : [];
  const quotations = await q(
    `select number, title, builder, lines, requested, subtotal, total, locale, status, quoted_at, expires_at,
            accepted_at
       from quotation where customer_id = ? and deleted_at is null order by quoted_at`,
    [customerId],
  );
  // What the customer wrote when asking for a return (issue 230): on the open change's action, and
  // copied to the return item once staff confirm. Requests staff cancelled are soft-deleted but
  // still held, so they are listed too. Returns begun by staff hold staff notes: left out.
  const returnNotes = await q(
    `select order_number, note, min(created_at) as created_at from (
       select ${REAL_NUMBER} as order_number, a.internal_note as note, a.created_at
         from order_change_action a
         join order_change c on c.id = a.order_change_id
         join "order" o on o.id = c.order_id
        where o.customer_id = :id and c.created_by = :id and a.action = 'RETURN_ITEM'
       union all
       select ${REAL_NUMBER}, ri.note, ri.created_at
         from return_item ri
         join "return" r on r.id = ri.return_id
         join "order" o on o.id = r.order_id
        where o.customer_id = :id and r.created_by = :id
     ) notes
      where note is not null group by order_number, note order by created_at`,
    { id: customerId },
  );
  // What staff entered about the customer's parcels (issue 483), internal notes too: a note can
  // be about the person. Withdrawn ones are still held, so they are listed.
  const parcelEvents = await q(
    `select ${REAL_NUMBER} as order_number, e.status, e.branch, e.note, e.happened_at
       from shipment_event e
       join order_fulfillment ofl on ofl.fulfillment_id = e.fulfillment_id
       join "order" o on o.id = ofl.order_id
      where o.customer_id = ? order by e.happened_at, e.created_at`,
    [customerId],
  );
  // What staff told the customer about a return (issue 1835), also one core soft-deleted.
  const returnMessages = await q(
    `select ${REAL_NUMBER} as order_number, n.message, n.finished_at, n.updated_at
       from return_notice n
       join "return" r on r.id = n.return_id
       join "order" o on o.id = r.order_id
      where o.customer_id = ? and (n.message is not null or n.finished_at is not null)
      order by n.created_at`,
    [customerId],
  );

  const deletionRequest = await q(
    `select locale, created_at from account_deletion_request
      where customer_id = ? and deleted_at is null`,
    [customerId],
  );

  const { id, email, phone, first_name, last_name, company_name, has_account, created_at } =
    customer;
  return {
    exported_at: new Date().toISOString(),
    customer: { id, email, phone, first_name, last_name, company_name, has_account, created_at },
    logins,
    addresses,
    orders: orders.map((o) => ({
      ...o,
      display_id: realOrderNumber(o.display_id as unknown as number),
    })),
    reviews,
    questions,
    review_blocks: reviewBlocks,
    stock_alerts: stockAlerts,
    price_alerts: priceAlerts,
    product_requests: requests,
    contact_tickets: contactTickets,
    builder_leads: builderLeads,
    wishlist,
    saved_packages: savedPackages,
    quotations,
    email_changes: emailChanges,
    email_confirmation: emailConfirmation,
    return_notes: returnNotes,
    parcel_events: parcelEvents,
    return_messages: returnMessages,
    email_opt_outs: emailOptOuts,
    deletion_request: deletionRequest,
  };
}

/** Orders that are neither delivered (or collected) nor cancelled: erasing would stop them. */
export async function openOrders(pg: Pick<Pg, "raw">, id: string, whose: string = "o.customer_id") {
  const { rows } = await pg.raw(
    `select o.display_id from "order" o
      where ${whose} = ? and o.deleted_at is null and o.is_draft_order = false
        and o.canceled_at is null and o.status not in ('canceled', 'completed', 'archived')
        and not exists (
          select 1 from order_fulfillment ofl join fulfillment f on f.id = ofl.fulfillment_id
           where ofl.order_id = o.id and ofl.deleted_at is null and f.deleted_at is null
             and f.delivered_at is not null and f.canceled_at is null)
      order by o.display_id`,
    [id],
  );
  return rows.map((r) => Number(r.display_id));
}

/** An order that belongs to no customer record (issue 2059); 404 for any other, and for a draft. */
export async function orderWithoutCustomer(pg: Pick<Pg, "raw">, orderId: string) {
  const { rows } = await pg.raw(
    `select customer_id from "order" where id = ? and deleted_at is null and is_draft_order = false`,
    [orderId],
  );
  if (!rows[0]) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  if (rows[0].customer_id) throw new MedusaError(MedusaError.Types.CONFLICT, ORDER_HAS_CUSTOMER);
}

/** The customer's carts that can still become an order. */
const openCarts = async (pg: Pg, id: string) =>
  (
    await qOf(
      pg,
      `select id from cart
        where customer_id = :id and completed_at is null and deleted_at is null`,
      { id },
    )
  ).map((c) => String(c.id));

/** The carts an order was made from. */
const cartsOf = async (pg: Pg, orderId: string) =>
  (await qOf(pg, `select cart_id from order_cart where order_id = :id`, { id: orderId })).map((c) =>
    String(c.cart_id),
  );

/** The payments of these carts, for the rules of lib/cart-owner.ts. */
const paymentsOf = async (pg: Pg, cartIds: string[]) =>
  (
    await pg.raw(
      `select s.provider_id, s.status, s.created_at
         from cart_payment_collection cp
         join payment_session s on s.payment_collection_id = cp.payment_collection_id
        where cp.cart_id = any(?) and cp.deleted_at is null and s.deleted_at is null`,
      [cartIds],
    )
  ).rows as Parameters<typeof paymentsHeld>[0];

/** An online payment of this customer without an answer, also on a cart ordered another way since. */
const paymentStarted = async (pg: Pg, customerId: string): Promise<boolean> => {
  const { rows } = await pg.raw(
    `select s.provider_id, s.status, now() as created_at
       from cart
       join cart_payment_collection cp on cp.cart_id = cart.id and cp.deleted_at is null
       join payment_session s on s.payment_collection_id = cp.payment_collection_id
      where cart.customer_id = ? and s.deleted_at is null
        and s.status not in ('authorized', 'captured')
        and s.created_at > now() - make_interval(hours => ?::int)`,
    [customerId, PAYMENT_HOURS],
  );
  return paymentsHeld(rows as Parameters<typeof paymentsHeld>[0]).recent;
};

/** Whether the shop holds online money for one of these carts, none of which is an order. */
const moneyHeld = async (pg: Pg, cartIds: string[]): Promise<boolean> =>
  paymentsHeld(await paymentsOf(pg, cartIds)).taken;

export type EraseResult = Record<string, number>;

/** Where, and in which language, to tell a customer who asked for the erase that it is done. */
export type DoneRequest = { email: string | null; confirmed: boolean; locale: "en" | "bn" };

/**
 * Removes the customer's personal details everywhere, keeping the rows the shop must keep
 * (orders and their amounts, reviews' and questions' text, demand counts). Refused (400
 * not_allowed) while an order is still open, an online payment is under way (24 hours) or not
 * settled, a refund is open, or an email to them is being sent. Running it again is safe, and clears an order that came in since.
 * The audit entry commits with the erase.
 *
 * 409 while a return, a warranty or an amount is open and `pointsSeen` is not its fingerprint
 * (lib/customer-warnings.ts).
 *
 * With the customer's own request (issue 223) the request is taken first: when it was withdrawn or
 * closed meanwhile, nothing is erased (409). `request` in the answer is where and in which
 * language to tell them. Without `requestId`, an open request the Owner has not seen refuses too.
 *
 * `orderId`: an order without a customer record. The record is made here, empty and in the same
 * transaction, so a refusal leaves none behind; plain SQL, so nothing hears of a new customer.
 *
 * Locks, in this order: the turns of the open carts (`inTurn`, so a payment that starts is either
 * seen here or finds no cart), the carts (the key Medusa's checkout holds from start to end, so an
 * order is either seen here or its checkout finds no cart), the order without a customer, then the customer's
 * deletion request, then the customer's row.
 */
export async function erasePersonalData(
  container: MedusaContainer,
  customerId: string,
  {
    actor,
    requestId,
    orderId,
    pointsSeen,
  }: { actor: AuditActor; requestId?: string; orderId?: string; pointsSeen?: string },
): Promise<{ erased: EraseResult; request: DoneRequest | null }> {
  const pg = pgOf(container);
  const staffEmail = await actorEmail(container, actor.user_id);
  const carts = orderId ? await cartsOf(pg, orderId) : await openCarts(pg, customerId);
  const at = new Date().toISOString();
  let files: string[] = [];
  let logins: string[] = [];
  let request: DoneRequest | null = null;
  const erase = async (trx: Pg) => {
    await trx.raw(`set local statement_timeout = '${STATEMENT_TIMEOUT}'`);
    if (orderId) {
      await trx.raw(`select 1 from "order" where id = ? for update`, [orderId]);
      await orderWithoutCustomer(trx, orderId);
      const ids = { id: customerId, order_id: orderId };
      await trx.raw(`insert into customer (id, has_account) values (:id, false)`, ids);
      await trx.raw(`update "order" set customer_id = :id where id = :order_id`, ids);
      await trx.raw(
        `update cart set customer_id = :id
          where customer_id is null
            and id in (select cart_id from order_cart where order_id = :order_id)`,
        ids,
      );
    }
    let locale: unknown;
    if (requestId) {
      const { rows } = await trx.raw(
        `delete from account_deletion_request
          where id = :request_id and customer_id = :id and deleted_at is null returning locale`,
        { request_id: requestId, id: customerId },
      );
      if (!rows[0]) {
        const { rows: before } = await trx.raw(
          `select 1 from customer where id = ? and metadata->>'erased_at' is not null`,
          [customerId],
        );
        if (before.length) {
          throw new MedusaError(MedusaError.Types.CONFLICT, ALREADY_ERASED);
        }
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "The customer withdrew the request, or it was closed. Nothing was erased.",
        );
      }
      locale = rows[0].locale;
    }
    // The checks run on the locked customer, so two erases take turns. A new request
    // waits for this lock and then finds the account erased (lib/account-deletion-request.ts), so
    // none is left behind.
    await trx.raw(`select 1 from customer where id = ? for update`, [customerId]);
    const customer = await customerOf(trx, customerId);
    if (requestId) {
      // Read before the erase takes the address and its confirmation.
      const [mail] = await qOf(trx, `select ${confirmedCustomerSql(":id")} as confirmed`, {
        id: customerId,
      });
      request = {
        email: customer.email,
        confirmed: mail?.confirmed === true,
        locale: locale === "bn" ? "bn" : "en",
      };
    } else {
      const { rows } = await trx.raw(
        `select 1 from account_deletion_request where customer_id = :id and deleted_at is null`,
        { id: customerId },
      );
      if (rows.length) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "The customer has asked for this meanwhile. Reload the page and check the request.",
        );
      }
    }
    const open = await openOrders(trx, customerId);
    if (open.length) {
      throw refused(
        `Orders ${open.map((n) => `#${n}`).join(", ")} are not delivered or cancelled yet. ` +
          "Finish or cancel them first.",
      );
    }
    // Closing a cart that is being paid, or was paid, would leave the money without an order.
    const unfinished = await openCarts(trx, customerId);
    // The refund first: until its outcome is known, nobody can say what the shop still holds.
    const [refund] = await openRefundsOf(undefined, { anyAge: true, customerId, on: trx });
    if (refund) throw refused(refundOpen(refund.display_id && Number(refund.display_id)));
    const held = await heldOf(customerId, trx);
    if (held?.order) throw refused(moneyOfOrder(held.order, held.listed));
    if (held || (await moneyHeld(trx, unfinished))) throw refused(PAID_WITHOUT_ORDER);
    // Also a payment whose session is gone: its page may still be open, or staff have it on their
    // list. In this order: one that the job closes between the two reads is then on the list.
    const waiting = await paymentWaiting(customerId, PAYMENT_HOURS, trx);
    const listed = await openPaymentsOf(customerId, trx);
    if (listed.paid) throw refused(PAID_WITHOUT_ORDER);
    if (listed.unclear) throw refused(PAYMENT_UNCLEAR);
    if (waiting || (await paymentStarted(trx, customerId))) throw refused(PAYMENT_IN_PROGRESS);
    // A cart made since the locks were taken is not locked.
    if (unfinished.some((id) => !carts.includes(id))) {
      throw refused(CHECKOUT_RUNNING);
    }
    const who = await matched(trx, customer);
    const sending = await qOf(
      trx,
      `select 1 from notification n where ${OWN_EMAILS("n")} and (${BEING_SENT}) limit 1`,
      who,
    );
    if (sending.length) throw refused(EMAIL_BEING_SENT);
    // On the locked customer: a point that came in since the Owner looked is not erased past.
    const points = fingerprintOf(await warningsOf(trx, { customerId }));
    if (points && points !== pointsSeen) {
      throw new MedusaError(MedusaError.Types.CONFLICT, POINTS_UNSEEN);
    }
    const run = async (sql: string, bindings: Record<string, unknown>) =>
      (await trx.raw(sql, bindings)).rowCount ?? 0;
    const blankAddress = `first_name = null, last_name = null, company = null, phone = null,
      address_1 = null, address_2 = null, postal_code = null, metadata = null, updated_at = now()`;
    const out: EraseResult = {};

    // An address typed again at checkout makes a new row and leaves the old one without a cart.
    // Nothing names its customer, so the versions are followed one by one: each has the mobile, or
    // the name and street, of one already found. Only rows without a cart are removed, and none with
    // the mobile of another customer, of their saved address or of an order that is not this
    // customer's.
    out.old_cart_addresses = await run(
      `with recursive others as materialized (
         select ${MOBILE("phone")} as phone from customer where id <> :id and deleted_at is null
         union
         select ${MOBILE("phone")} from customer_address
          where customer_id is distinct from :id and deleted_at is null
         union
         select ${MOBILE("oa.phone")} from "order" o join order_address oa on oa.id = o.shipping_address_id
          where o.customer_id is distinct from :id and o.deleted_at is null
         union
         select ${MOBILE("oa.phone")} from "order" o join order_address oa on oa.id = o.billing_address_id
          where o.customer_id is distinct from :id and o.deleted_at is null
       ), loose as (
         select a.id, ${MOBILE("a.phone")} as phone, lower(nullif(a.first_name, '')) as name,
                lower(nullif(a.address_1, '')) as street
           from cart_address a
          where ${LOOSE}
            and (a.customer_id is null or a.customer_id = :id)
            and not exists (select 1 from others where others.phone = ${MOBILE("a.phone")})
       ), own as (
         select '' as id, ${MOBILE("cast(:own_phone as text)")} as phone, null as name, null as street
         union
         select '', ${MOBILE("phone")}, lower(nullif(first_name, '')), lower(nullif(address_1, ''))
           from (
             select id, phone, first_name, address_1 from customer_address where customer_id = :id
             union all
             select id, phone, first_name, address_1 from order_address
              where id in (select shipping_address_id from "order" where customer_id = :id
                           union select billing_address_id from "order" where customer_id = :id)
             union all
             select id, phone, first_name, address_1 from cart_address
              where id in (select shipping_address_id from cart where id in ${OWN_CARTS}
                           union select billing_address_id from cart where id in ${OWN_CARTS})
           ) known
         union
         select l.id, l.phone, l.name, l.street from loose l join own
           on l.phone = own.phone or (l.name = own.name and l.street = own.street)
       )
       delete from cart_address where id in (select id from loose) and id in (select id from own)`,
      who,
    );
    // Before the addresses, the orders' own email and their history go: they say which records are
    // the customer's.
    out.notifications = await run(
      `update notification n set "to" = '${ERASED_RECIPIENT}', updated_at = now() where ${OWN_EMAILS("n")}`,
      who,
    );
    out.order_addresses = await run(
      `update order_address set ${blankAddress}
        where id in (select shipping_address_id from "order" where customer_id = :id
                     union select billing_address_id from "order" where customer_id = :id
                     union (select v from (${ORDER_EDITS("->>'id'")}) edits))
          and not exists (select 1 from "order" o where o.customer_id is distinct from :id
                           and o.shipping_address_id = order_address.id)
          and not exists (select 1 from "order" o where o.customer_id is distinct from :id
                           and o.billing_address_id = order_address.id)`,
      { id: customerId },
    );
    out.orders = await run(
      `update "order" set email = null, metadata = ${KEPT_ORDER_METADATA}, updated_at = now()
        where customer_id = :id`,
      { id: customerId },
    );
    // The change history keeps that something changed, when and by whom, not the old and new value.
    out.order_history = await run(
      `update order_change_action set details = details - 'old' - 'new' - 'original_email',
              updated_at = now()
        where action in ('UPDATE_ORDER_PROPERTIES', 'TRANSFER_CUSTOMER')
          and order_id in ${OWN_ORDERS}`,
      { id: customerId },
    );
    await run(
      `update order_change set internal_note = null, description = null, declined_reason = null,
              updated_at = now()
        where order_id in ${OWN_ORDERS}
          and coalesce(internal_note, description, declined_reason) is not null`,
      { id: customerId },
    );
    out.delivery_addresses = await run(
      `update fulfillment_address set ${blankAddress}
        where id in (select f.delivery_address_id from fulfillment f
                       join order_fulfillment ofl on ofl.fulfillment_id = f.id
                       join "order" o on o.id = ofl.order_id
                      where o.customer_id = :id)`,
      { id: customerId },
    );
    out.cart_addresses = await run(
      `update cart_address set ${blankAddress}
        where id in (select shipping_address_id from cart where id in ${OWN_CARTS}
                     union select billing_address_id from cart where id in ${OWN_CARTS})`,
      { id: customerId },
    );
    // A cart that is not an order yet ends here: finished later, it would put new details on the
    // erased customer.
    out.carts = await run(
      `update cart set email = null, updated_at = now(),
              metadata = jsonb_strip_nulls(jsonb_build_object('locale', metadata->'locale')),
              deleted_at = case when completed_at is null then coalesce(deleted_at, now())
                                else deleted_at end
        where id in ${OWN_CARTS}`,
      { id: customerId },
    );
    // What Medusa hands a payment provider about the customer. Amounts, references and the
    // provider's own data stay (refunds, the accounts). Also the Owner's note on a delivery charge that
    // was given up (issue 1942); its amount stays.
    out.payment_sessions = await run(
      `update payment_session set context = cast('{}' as jsonb), updated_at = now(),
              metadata = metadata #- '{paid_less,given_up,note}'
        where payment_collection_id in (
                select payment_collection_id from order_payment_collection
                 where order_id in ${OWN_ORDERS}
                union select payment_collection_id from cart_payment_collection
                 where cart_id in ${OWN_CARTS})`,
      { id: customerId },
    );
    out.account_holders = await run(
      `update account_holder set email = null, updated_at = now()
        where id in (select account_holder_id from customer_account_holder where customer_id = :id)`,
      { id: customerId },
    );
    // Medusa keeps a finished checkout run, cart included, for 3 days.
    out.checkout_runs = await run(
      `delete from workflow_execution
        where workflow_id = 'complete-cart'
          and context->'data'->'payload'->>'id' in ${OWN_CARTS}`,
      { id: customerId },
    );
    out.return_notes =
      (await run(
        `update order_change_action set internal_note = null, updated_at = now()
          where internal_note is not null and order_id in ${OWN_ORDERS}`,
        { id: customerId },
      )) +
      (await run(
        `update return_item set note = null, updated_at = now()
          where note is not null and return_id in
                (select r.id from "return" r join "order" o on o.id = r.order_id
                  where o.customer_id = :id)`,
        { id: customerId },
      )) +
      (await run(
        `update order_claim_item set note = null, updated_at = now()
          where note is not null
            and claim_id in (select id from order_claim where order_id in ${OWN_ORDERS})`,
        { id: customerId },
      )) +
      (await run(
        `update order_exchange_item set note = null, updated_at = now()
          where note is not null
            and exchange_id in (select id from order_exchange where order_id in ${OWN_ORDERS})`,
        { id: customerId },
      ));
    // Rows that are only a note go completely, before the notes are emptied: a row needs one of the
    // two (shipment_event_content_check). Status, time and branch stay with the order.
    out.parcel_notes =
      (await run(`delete from shipment_event where status is null and ${PARCEL_EVENTS_MATCH}`, {
        id: customerId,
      })) +
      (await run(
        `update shipment_event set note = null, note_public = false, updated_at = now()
          where note is not null and ${PARCEL_EVENTS_MATCH}`,
        { id: customerId },
      ));
    // Declined requests too, which core soft-deleted: no filter on the return's `deleted_at`.
    out.return_messages = await run(
      `update return_notice set message = null, updated_at = now()
        where message is not null and return_id in
              (select r.id from "return" r join "order" o on o.id = r.order_id
                where o.customer_id = :id)`,
      { id: customerId },
    );
    // Reviews and questions staff deleted (issue 326) are on no page: they go completely. So does
    // the block: the account can no longer sign in.
    for (const table of ["product_review", "product_question"]) {
      await run(`delete from ${table} where customer_id = :id and deleted_at is not null`, {
        id: customerId,
      });
    }
    out.review_blocks = await run(`delete from review_block where customer_id = :id`, {
      id: customerId,
    });
    out.reviews = await run(
      `update product_review set author_name = null, updated_at = now() where customer_id = :id`,
      { id: customerId },
    );
    out.questions = await run(
      `update product_question set author_name = null, updated_at = now() where customer_id = :id`,
      { id: customerId },
    );
    out.stock_alerts = await run(
      `update stock_alert set email = '${ERASED_EMAIL}', phone = null, customer_id = null,
              status = case when status in ('active', 'sending') then 'cancelled' else status end,
              updated_at = now()
        where ${DEMAND_MATCH("stock_alert")} and email <> '${ERASED_EMAIL}'`,
      who,
    );
    out.price_alerts = await run(
      `update price_alert set email = '${ERASED_EMAIL}', customer_id = null,
              status = case when status in ('active', 'sending') then 'cancelled' else status end,
              updated_at = now()
        where ${PRICE_MATCH("price_alert")} and email <> '${ERASED_EMAIL}'`,
      who,
    );
    out.product_requests = await run(
      `update product_request set name = 'Erased', phone = '', email = null, note = null,
              staff_note = null, customer_id = null, updated_at = now()
        where ${DEMAND_MATCH("product_request")}`,
      who,
    );
    // The files of exactly the tickets blanked here.
    const tickets = await trx.raw(
      `with own as (
         select id, attachment_key from contact_ticket where ${GUEST_MATCH("contact_ticket")} for update
       )
       update contact_ticket t
          set name = 'Erased', phone = null, email = null, order_number = null,
              message = '', staff_note = null, attachment_key = null, attachment_name = null,
              attachment_mime = null, updated_at = now()
         from own where t.id = own.id
       returning own.attachment_key`,
      who,
    );
    out.contact_tickets = tickets.rows.length;
    out.builder_leads = await run(
      `update builder_lead set name = 'Erased', phone = '', area = '', note = null,
              staff_note = null, updated_at = now()
        where ${LEAD_MATCH("builder_lead")}`,
      who,
    );
    out.wishlist = await run(`delete from wishlist_item where customer_id = :id`, {
      id: customerId,
    });
    out.email_change_tokens = await run(`delete from email_change_token where customer_id = :id`, {
      id: customerId,
    });
    out.email_confirmations = await run(
      `delete from customer_email_confirmation where customer_id = :id`,
      { id: customerId },
    );
    out.saved_packages = await run(`delete from saved_package where customer_id = :id`, {
      id: customerId,
    });
    // The links of these quotations end with them (issue 1786). A link of before that issue is one
    // per package, so another customer may have it too: it stays, and names nobody.
    out.quotation_links = await run(
      `update shared_package
          set deleted_at = now(), updated_at = now(), fingerprint = 'withdrawn:' || id
        where deleted_at is null and fingerprint like 'quotation:%'
          and code in (select share_code from quotation where customer_id = :id)`,
      { id: customerId },
    );
    // The files of exactly the rows deleted here (review L3: no quotation made in between is missed).
    const quotations = await trx.raw(
      `delete from quotation where customer_id = :id returning pdf_file_id`,
      { id: customerId },
    );
    files = await listPrivateFiles(trx, [
      ...tickets.rows.map((r) => r.attachment_key),
      ...quotations.rows.map((r) => r.pdf_file_id),
    ]);
    out.quotations = quotations.rowCount ?? quotations.rows.length;
    // Deleting the customer record deleted its addresses with it, but kept what they say.
    out.customer_addresses = await run(
      `update customer_address set ${blankAddress}, address_name = null,
              deleted_at = coalesce(deleted_at, now())
        where customer_id = :id
          and (deleted_at is null
               or coalesce(address_name, first_name, last_name, company, phone, address_1, address_2,
                           postal_code) is not null)`,
      { id: customerId },
    );
    // No more sign-in: the login rows are the phone and email themselves.
    out.logins = await run(
      `delete from provider_identity where auth_identity_id in
         (select id from auth_identity where app_metadata->>'customer_id' = :id)`,
      { id: customerId },
    );
    const { rows: gone } = await trx.raw(
      `delete from auth_identity where app_metadata->>'customer_id' = :id returning id`,
      { id: customerId },
    );
    logins = gone.map((l) => String(l.id));
    out.customer = await run(
      `update customer set first_name = null, last_name = null, email = null, phone = null,
              company_name = null, metadata = cast(:meta as jsonb), updated_at = now()
        where id = :id`,
      { id: customerId, meta: JSON.stringify({ erased_at: at }) },
    );
    await recordAuditInTransaction(
      trx as never,
      {
        actor,
        action: "customer.erase",
        entity_type: "customer",
        entity_id: customerId,
        ...(orderId && { after: { order_id: orderId } }),
      },
      staffEmail,
    );
    return out;
  };
  let out: EraseResult | undefined;
  const work = async () => {
    out = await pg.transaction(erase).catch((err: unknown) => {
      throw (err as { code?: unknown } | null)?.code === QUERY_CANCELED
        ? refused(ERASE_TOO_SLOW)
        : err;
    });
  };
  const busy = () => refused(CHECKOUT_RUNNING);
  await withLocks(
    container,
    carts.map(turnKey),
    () =>
      withLocks(
        container,
        carts,
        () => (orderId ? withOrderMetadataLock(container, orderId, work) : work()),
        busy,
      ),
    busy,
  ).catch((err: unknown) => {
    // A lock that got lost, or could not be given back, does not undo a committed erase: go on.
    if (!out) throw err;
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`erase of ${customerId} is done, but its cart lock failed: ${(err as Error).message}`);
  });
  // Their open sessions end with the next request (lib/session-revocation.ts).
  forgetRevocation(logins);

  await deletePrivateFiles(container, files);
  return { erased: out!, request };
}

/**
 * The same erase for one order that has no customer record (issue 2059), and only for that order:
 * the new record has no number or email, so nothing is matched by those.
 */
export const eraseOrderPersonalData = (
  container: MedusaContainer,
  orderId: string,
  more: { actor: AuditActor; pointsSeen?: string },
) => erasePersonalData(container, generateEntityId(undefined, "cus"), { ...more, orderId });
