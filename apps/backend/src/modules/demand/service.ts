import type { Context } from "@medusajs/framework/types";
import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { formatTicketNumber } from "../../lib/ticket-number";
import { ContactTicket, PriceAlert, ProductRequest, StockAlert } from "./models/demand";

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

  /** Demand board KPIs (#322). */
  @InjectManager()
  async summary(
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<DemandSummary> {
    const [row] = await sharedContext.manager!.execute<Record<keyof DemandSummary, string>[]>(
      `select
        (select count(*) from stock_alert where deleted_at is null and status = 'active') as alerts_active,
        (select count(*) from product_request where deleted_at is null and status = 'open') as requests_open,
        (select count(*) from product_request where deleted_at is null and status = 'called') as requests_called,
        (select count(*) from stock_alert where deleted_at is null and created_at > now() - interval '7 days')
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
