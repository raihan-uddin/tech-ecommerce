import type { Context } from "@medusajs/framework/types";
import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { formatLeadNumber, formatTicketNumber } from "../../lib/ticket-number";
import {
  AccountDeletionRequest,
  BuilderLead,
  ContactTicket,
  PriceAlert,
  PrivateFileDeletion,
  ProductRequest,
  StockAlert,
} from "./models/demand";

export type DemandSummary = {
  alerts_active: number;
  requests_open: number;
  requests_called: number;
  /** Alerts and requests created in the last 7 days. */
  created_last_7d: number;
};

class DemandModuleService extends MedusaService({
  StockAlert,
  ProductRequest,
  PriceAlert,
  ContactTicket,
  BuilderLead,
  AccountDeletionRequest,
  PrivateFileDeletion,
}) {
  /**
   * The next contact ticket number (`C-YYYY-NNNNN`, #851). The sequence is global; the year is
   * Asia/Dhaka. A failed insert still consumes a number, which is fine: numbers need only be unique.
   */
  @InjectManager()
  async nextTicketNumber(
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<string> {
    const [row] = await sharedContext.manager!.execute<{ n: string }[]>(
      `select nextval('contact_ticket_no_seq')::text as n`,
    );
    return formatTicketNumber(Number(row!.n));
  }

  /** The next builder lead's request number (`R-YYYY-NNNNN`, issue 610); same rules as tickets. */
  @InjectManager()
  async nextLeadNumber(
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<string> {
    const [row] = await sharedContext.manager!.execute<{ n: string }[]>(
      `select nextval('builder_lead_no_seq')::text as n`,
    );
    return formatLeadNumber(Number(row!.n));
  }

  /**
   * Claims these waiting alerts for sending (`active` → `sending`) in one statement, oldest
   * first (issue 857). Rows are locked in queue order, so a second run (another worker) waits for
   * the first, then finds them no longer `active`: each alert is claimed once, and two runs
   * cannot deadlock. The caller names the alerts (the ones of restocked variants that may be
   * emailed, issue 1588), so one that is held, or signed up meanwhile, waits for a later run.
   */
  @InjectManager()
  async claimStockAlerts(
    alertIds: string[],
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<{ id: string; variant_id: string; product_id: string; email: string }[]> {
    if (!alertIds.length) return [];
    const rows = await sharedContext.manager!.execute<
      { id: string; variant_id: string; product_id: string; email: string; created_at: Date }[]
    >(
      `update stock_alert set status = 'sending', updated_at = now()
        where id in (
          select id from stock_alert
          where deleted_at is null and status = 'active' and id in (${alertIds.map(() => "?").join(", ")})
          order by created_at, id
          for update
        )
        returning id, variant_id, product_id, email, created_at`,
      alertIds,
    );
    // RETURNING has no order: sign-up order, id as the tie-break.
    return rows
      .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at) || (a.id < b.id ? -1 : 1))
      .map(({ id, variant_id, product_id, email }) => ({ id, variant_id, product_id, email }));
  }

  /**
   * People waiting for this product (issue 817): distinct addresses with an active stock alert
   * on any of its variants. A guest row and an account row with one address count once.
   */
  @InjectManager()
  async waitingCount(
    productId: string,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<number> {
    const [row] = await sharedContext.manager!.execute<{ n: string }[]>(
      `select count(distinct email)::text as n from stock_alert
        where deleted_at is null and status = 'active' and product_id = ?`,
      [productId],
    );
    return Number(row!.n);
  }

  /**
   * Demand board KPIs (#322). An alert that moved to its account's new address (lib/alert-emails.ts)
   * has a second row with the same `created_at`: one sign-up.
   */
  @InjectManager()
  async summary(
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<DemandSummary> {
    const [row] = await sharedContext.manager!.execute<Record<keyof DemandSummary, string>[]>(
      `select
        (select count(*) from stock_alert where deleted_at is null and status = 'active') as alerts_active,
        (select count(*) from product_request where deleted_at is null and status = 'open') as requests_open,
        (select count(*) from product_request where deleted_at is null and status = 'called') as requests_called,
        (select count(distinct (coalesce(customer_id, id), variant_id, created_at))
           from stock_alert where deleted_at is null and created_at > now() - interval '7 days')
          + (select count(*) from product_request where deleted_at is null and created_at > now() - interval '7 days')
          as created_last_7d`,
    );
    return {
      alerts_active: Number(row!.alerts_active),
      requests_open: Number(row!.requests_open),
      requests_called: Number(row!.requests_called),
      created_last_7d: Number(row!.created_last_7d),
    };
  }
}

export default DemandModuleService;
