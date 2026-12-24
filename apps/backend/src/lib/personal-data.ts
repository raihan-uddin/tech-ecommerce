import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { normalizeBdMobile } from "./bd-mobile";
import { recordAuditInTransaction, actorEmail, type AuditActor } from "./audit/record";
import { emailHash } from "./email-opt-out";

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
export const personalDataCustomer = (container: MedusaContainer, id: string): Promise<Who> =>
  customerOf(pgOf(container), id);

type Who = { id: string; email: string | null; phone: string | null };

async function customerOf(pg: Pg, id: string): Promise<Who & Record<string, unknown>> {
  const { rows } = await pg.raw(
    `select id, email, phone, first_name, last_name, company_name, has_account, metadata,
            created_at
       from customer where id = ? and deleted_at is null`,
    [id],
  );
  if (!rows[0]) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Customer not found");
  return rows[0] as Who & Record<string, unknown>;
}

/**
 * Alerts and requests are matched by the account and by its email and phone: a guest sign-up
 * has no account. Staff confirm that the person controls that email and phone first (runbook).
 */
const DEMAND_MATCH = (alias = "") =>
  `(${alias}customer_id = :id or lower(${alias}email) = lower(:email)` +
  ` or (cast(:phone as text) is not null and ${alias}phone = :phone))`;
const PRICE_MATCH = `(customer_id = :id or lower(email) = lower(:email))`;
/**
 * Contact tickets have no customer id (the form is a guest). Match the email or the phone
 * only, never `customer_id`, so another person's ticket is not included.
 */
const CONTACT_MATCH = `(lower(email) = lower(:email) or (cast(:phone as text) is not null and phone = :phone))`;
/** The return-item actions of the customer's orders: `internal_note` holds the return's note. */
const RETURN_NOTE_ACTIONS = `action = 'RETURN_ITEM' and internal_note is not null
  and order_id in (select id from "order" where customer_id = :id)`;
/**
 * Builder leads (issue 610) are a guest form with a mobile and no email or customer id: matched by
 * the customer's phone only.
 */
const LEAD_MATCH = `(cast(:phone as text) is not null and phone = :phone)`;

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

/** Everything this installation holds about the customer, as one JSON document. */
export async function exportPersonalData(container: MedusaContainer, customerId: string) {
  const pg = pgOf(container);
  const customer = await customerOf(pg, customerId);
  const who = named(customer);
  const q = async (sql: string, bindings: unknown[] | Record<string, unknown>) =>
    (await pg.raw(sql, bindings)).rows;

  const addresses = await q(
    `select address_name, first_name, last_name, company, phone, address_1, address_2, city,
            province, postal_code, country_code, is_default_shipping, is_default_billing,
            created_at
       from customer_address where customer_id = ? and deleted_at is null order by created_at`,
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
       from stock_alert where ${DEMAND_MATCH()} and deleted_at is null order by created_at`,
    who,
  );
  const priceAlerts = await q(
    `select variant_id, product_id, email, target_amount, locale, status, notified_at, created_at
       from price_alert where ${PRICE_MATCH} and deleted_at is null order by created_at`,
    who,
  );
  const requests = await q(
    `select variant_id, product_id, product_text, quantity, name, phone, email, note, locale,
            status, created_at
       from product_request where ${DEMAND_MATCH()} and deleted_at is null order by created_at`,
    who,
  );
  const contactTickets = await q(
    `select ticket_number, topic, message, attachment_name, locale, status, created_at
       from contact_ticket where ${CONTACT_MATCH} and deleted_at is null order by created_at`,
    who,
  );
  const builderLeads = await q(
    `select lead_number, kind, name, phone, area, preferred_date, note, package, locale, status,
            created_at
       from builder_lead where ${LEAD_MATCH} and deleted_at is null order by created_at`,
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
    `select email, confirmed_at, source, token_email, token_expires_at
       from customer_email_confirmation where customer_id = ? and deleted_at is null`,
    [customerId],
  );
  // By address, not by account (issue 1738). The erase keeps these rows on purpose: they hold a
  // hash and say "do not write to this address", which must outlive the account.
  const emailOptOuts = who.email
    ? await q(
        `select topic, created_at from email_opt_out
          where email_hash = ? and deleted_at is null order by created_at`,
        [emailHash(who.email)],
      )
    : [];
  const quotations = await q(
    `select number, title, lines, subtotal, total, locale, status, quoted_at, expires_at,
            accepted_at
       from quotation where customer_id = ? and deleted_at is null order by quoted_at`,
    [customerId],
  );
  // What the customer wrote when asking for a return (issue 230): on the open change's action, and
  // copied to the return item once staff confirm. Requests staff cancelled are soft-deleted but
  // still held, so they are listed too. Returns begun by staff hold staff notes: left out.
  const returnNotes = await q(
    `select order_number, note, min(created_at) as created_at from (
       select o.display_id as order_number, a.internal_note as note, a.created_at
         from order_change_action a
         join order_change c on c.id = a.order_change_id
         join "order" o on o.id = c.order_id
        where o.customer_id = :id and c.created_by = :id and a.action = 'RETURN_ITEM'
       union all
       select o.display_id, ri.note, ri.created_at
         from return_item ri
         join "return" r on r.id = ri.return_id
         join "order" o on o.id = r.order_id
        where o.customer_id = :id and r.created_by = :id
     ) notes
      where note is not null group by order_number, note order by created_at`,
    { id: customerId },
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
    orders,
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
    email_opt_outs: emailOptOuts,
    deletion_request: deletionRequest,
  };
}

/** Orders that are neither delivered (or collected) nor cancelled: erasing would stop them. */
export async function openOrders(container: MedusaContainer, customerId: string) {
  const pg = pgOf(container);
  const { rows } = await pg.raw(
    `select o.display_id from "order" o
      where o.customer_id = ? and o.deleted_at is null and o.is_draft_order = false
        and o.canceled_at is null and o.status not in ('canceled', 'completed', 'archived')
        and not exists (
          select 1 from order_fulfillment ofl join fulfillment f on f.id = ofl.fulfillment_id
           where ofl.order_id = o.id and ofl.deleted_at is null and f.deleted_at is null
             and f.delivered_at is not null and f.canceled_at is null)
      order by o.display_id`,
    [customerId],
  );
  return rows.map((r) => Number(r.display_id));
}

export type EraseResult = Record<string, number>;

/**
 * Removes the customer's personal details everywhere, keeping the rows the shop must keep
 * (orders and their amounts, reviews' and questions' text, demand counts). Refused (400 not_allowed) while
 * an order is still open. Running it again changes nothing more.
 *
 * With the customer's own request (issue 223) the request is taken first: when it was withdrawn or
 * closed meanwhile, nothing is erased (409). `request` in the answer is where and in which
 * language to tell them. Without `requestId`, an open request the Owner has not seen refuses too.
 * The audit entry commits with the erase.
 */
export async function erasePersonalData(
  container: MedusaContainer,
  customerId: string,
  { actor, requestId }: { actor: AuditActor; requestId?: string },
): Promise<{
  erased: EraseResult;
  request: { email: string | null; locale: "en" | "bn" } | null;
}> {
  const pg = pgOf(container);
  const customer = await customerOf(pg, customerId);
  const open = await openOrders(container, customerId);
  if (open.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `Orders ${open.map((n) => `#${n}`).join(", ")} are not delivered or cancelled yet. ` +
        "Finish or cancel them first.",
    );
  }
  const staffEmail = await actorEmail(container, actor.user_id);
  const who = named(customer);
  const at = new Date().toISOString();
  const ticketFiles = await qOf(
    pg,
    `select attachment_key from contact_ticket
      where ${CONTACT_MATCH} and deleted_at is null and attachment_key is not null`,
    who,
  );

  const quotationFiles: Record<string, unknown>[] = [];
  let request: { email: string | null; locale: "en" | "bn" } | null = null;
  const out = await pg.transaction(async (trx) => {
    if (requestId) {
      const { rows } = await trx.raw(
        `delete from account_deletion_request
          where id = :request_id and customer_id = :id and deleted_at is null returning locale`,
        { request_id: requestId, id: customerId },
      );
      if (!rows[0]) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "The customer withdrew the request, or it was closed. Nothing was erased.",
        );
      }
      request = { email: customer.email, locale: rows[0].locale === "bn" ? "bn" : "en" };
    }
    // A new request waits for this lock and then finds the account erased
    // (lib/account-deletion-request.ts), so none is left behind.
    await trx.raw(`select 1 from customer where id = :id for update`, { id: customerId });
    if (!requestId) {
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
    const run = async (sql: string, bindings: Record<string, unknown>) =>
      (await trx.raw(sql, bindings)).rowCount ?? 0;
    const blankAddress = `first_name = null, last_name = null, company = null, phone = null,
      address_1 = null, address_2 = null, postal_code = null, metadata = null, updated_at = now()`;
    const out: EraseResult = {};

    out.order_addresses = await run(
      `update order_address set ${blankAddress}
        where id in (select shipping_address_id from "order" where customer_id = :id
                     union select billing_address_id from "order" where customer_id = :id)`,
      { id: customerId },
    );
    out.orders = await run(
      `update "order" set email = null, updated_at = now() where customer_id = :id`,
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
        where id in (select shipping_address_id from cart where customer_id = :id
                     union select billing_address_id from cart where customer_id = :id)`,
      { id: customerId },
    );
    out.carts = await run(
      `update cart set email = null, updated_at = now() where customer_id = :id`,
      { id: customerId },
    );
    out.return_notes =
      (await run(
        `update order_change_action set internal_note = null, updated_at = now()
          where ${RETURN_NOTE_ACTIONS}`,
        { id: customerId },
      )) +
      (await run(
        `update return_item set note = null, updated_at = now()
          where note is not null and return_id in
                (select r.id from "return" r join "order" o on o.id = r.order_id
                  where o.customer_id = :id)`,
        { id: customerId },
      ));
    out.notifications = await run(
      `update notification set "to" = 'erased', updated_at = now()
        where receiver_id = :id or "to" = :email or (cast(:phone as text) is not null and "to" = :phone)`,
      who,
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
        where ${DEMAND_MATCH()} and email <> '${ERASED_EMAIL}'`,
      who,
    );
    out.price_alerts = await run(
      `update price_alert set email = '${ERASED_EMAIL}', customer_id = null,
              status = case when status in ('active', 'sending') then 'cancelled' else status end,
              updated_at = now()
        where ${PRICE_MATCH} and email <> '${ERASED_EMAIL}'`,
      who,
    );
    out.product_requests = await run(
      `update product_request set name = 'Erased', phone = '', email = null, note = null,
              staff_note = null, customer_id = null, updated_at = now()
        where ${DEMAND_MATCH()}`,
      who,
    );
    out.contact_tickets = await run(
      `update contact_ticket set name = 'Erased', phone = null, email = null, order_number = null,
              message = '', staff_note = null, attachment_key = null, attachment_name = null,
              attachment_mime = null, updated_at = now()
        where ${CONTACT_MATCH}`,
      who,
    );
    out.builder_leads = await run(
      `update builder_lead set name = 'Erased', phone = '', area = '', note = null,
              staff_note = null, updated_at = now()
        where ${LEAD_MATCH}`,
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
    // The files of exactly the rows deleted here (review L3: no quotation made in between is missed).
    const quotations = await trx.raw(
      `delete from quotation where customer_id = :id returning pdf_file_id`,
      { id: customerId },
    );
    quotationFiles.push(...quotations.rows);
    out.quotations = quotations.rowCount ?? quotations.rows.length;
    out.customer_addresses = await run(
      `update customer_address set ${blankAddress}, address_name = null, deleted_at = now()
        where customer_id = :id and deleted_at is null`,
      { id: customerId },
    );
    // No more sign-in: the login rows are the phone and email themselves.
    out.logins = await run(
      `delete from provider_identity where auth_identity_id in
         (select id from auth_identity where app_metadata->>'customer_id' = :id)`,
      { id: customerId },
    );
    await run(`delete from auth_identity where app_metadata->>'customer_id' = :id`, {
      id: customerId,
    });
    out.customer = await run(
      `update customer set first_name = null, last_name = null, email = null, phone = null,
              company_name = null, metadata = cast(:meta as jsonb), updated_at = now()
        where id = :id`,
      { id: customerId, meta: JSON.stringify({ erased_at: at }) },
    );
    await recordAuditInTransaction(
      trx as never,
      { actor, action: "customer.erase", entity_type: "customer", entity_id: customerId },
      staffEmail,
    );
    return out;
  });

  const files = container.resolve(Modules.FILE);
  for (const row of quotationFiles) {
    if (typeof row.pdf_file_id !== "string" || !row.pdf_file_id) continue;
    try {
      await files.deleteFiles(row.pdf_file_id);
    } catch {
      // The quotation row is gone. A leftover private object is not public.
    }
  }
  for (const row of ticketFiles) {
    const key = row.attachment_key;
    if (typeof key !== "string" || !key) continue;
    try {
      await files.deleteFiles(key);
    } catch {
      // The ticket no longer points at the file. A leftover private object is not public.
    }
  }
  return { erased: out, request };
}
