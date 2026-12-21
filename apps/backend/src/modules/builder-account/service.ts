import type { Context } from "@medusajs/framework/types";
import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { formatQuotationNumber } from "../../lib/quotation";
import { Quotation } from "./models/quotation";
import { SavedPackage } from "./models/saved-package";

class BuilderAccountModuleService extends MedusaService({ SavedPackage, Quotation }) {
  /**
   * The next quotation number (`Q-YYYY-NNNNN`). The sequence is global; the year is Asia/Dhaka.
   * A failed insert still consumes a number, which is fine: numbers need only be unique.
   */
  @InjectManager()
  async nextQuotationNumber(
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<string> {
    const [row] = await sharedContext.manager!.execute<{ n: string }[]>(
      `select nextval('quotation_no_seq')::text as n`,
    );
    return formatQuotationNumber(Number(row!.n));
  }
}

export default BuilderAccountModuleService;
