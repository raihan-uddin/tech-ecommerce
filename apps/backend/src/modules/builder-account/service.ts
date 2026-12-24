import type { Context } from "@medusajs/framework/types";
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import { formatQuotationNumber } from "../../lib/quotation";
import { Quotation } from "./models/quotation";
import { SavedPackage } from "./models/saved-package";
import { SharedPackage } from "./models/shared-package";

type NewSavedPackage = {
  customer_id: string;
  name: string;
  request: Record<string, unknown>;
  total_at_save: number;
  lines_at_save: Record<string, unknown>;
  status_at_save: "ok" | "blocked" | "incomplete";
};

/**
 * First key of the saved-package lock (issue 1523). The two-key form `(int4, int4)` is its own lock
 * space in Postgres, apart from the one-key locks of the audit chain (`hashtext(...)`) and theme
 * writes (`THEME_LOCK`), so a customer id can never hash onto them. The number only has to be the
 * same in every process and unique among two-key locks (this is the only one).
 */
export const SAVED_PACKAGE_LOCK = 1523;

class BuilderAccountModuleService extends MedusaService({
  SavedPackage,
  Quotation,
  SharedPackage,
}) {
  /**
   * Saves a package unless the customer already has `max` (issue 1506). The count and the insert
   * run in one transaction under a lock on the customer, so parallel saves cannot pass the cap.
   * Null when the customer is at the cap.
   */
  @InjectTransactionManager()
  async createSavedPackageCapped(
    data: NewSavedPackage,
    max: number,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ) {
    const manager = sharedContext.transactionManager!;
    await manager.execute(`select pg_advisory_xact_lock(?, hashtext(?))`, [
      SAVED_PACKAGE_LOCK,
      data.customer_id,
    ]);
    const [row] = await manager.execute<{ n: string }[]>(
      `select count(*)::text as n from saved_package where customer_id = ? and deleted_at is null`,
      [data.customer_id],
    );
    if (Number(row!.n) >= max) return null;
    const created = await this.createSavedPackages(data, sharedContext);
    // Read back in the transaction: the created entity lacks the column defaults (`builder`).
    return this.retrieveSavedPackage(created.id, {}, sharedContext);
  }

  /**
   * Renames a customer's package or saves an edited one over it; another customer's is not found. Medusa merges a JSON column on update, so
   * `request` is written whole first, in the same transaction: an answer left out must go.
   */
  @InjectTransactionManager()
  async replaceSavedPackage(
    { customer_id, ...data }: { id: string; customer_id: string } & Partial<NewSavedPackage>,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ) {
    const [own] = await this.listSavedPackages(
      { id: data.id, customer_id },
      { select: ["id"], take: 1 },
      sharedContext,
    );
    if (!own) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Package not found");
    if (data.request) {
      await sharedContext.transactionManager!.execute(
        `update saved_package set request = cast(? as jsonb)
         where id = ? and customer_id = ? and deleted_at is null`,
        [JSON.stringify(data.request), data.id, customer_id],
      );
    }
    return await this.updateSavedPackages(data, sharedContext);
  }

  /**
   * Withdraws a share link (issue 1786): the row is soft-deleted and no quotation points at it.
   * Its fingerprint is freed too, so sharing the same package again makes a new row with a new
   * code, whatever the unique index covers. Returns the quotations that had the link; a second
   * call finds none.
   */
  @InjectTransactionManager()
  async withdrawShareLink(
    code: string,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<string[]> {
    const manager = sharedContext.transactionManager!;
    await manager.execute(
      `update shared_package
          set deleted_at = now(), updated_at = now(), fingerprint = 'withdrawn:' || id
        where code = ? and deleted_at is null`,
      [code],
    );
    const rows = await manager.execute<{ id: string }[]>(
      `update quotation set share_code = null, updated_at = now()
        where share_code = ? and deleted_at is null returning id`,
      [code],
    );
    return rows.map((r) => r.id);
  }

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
