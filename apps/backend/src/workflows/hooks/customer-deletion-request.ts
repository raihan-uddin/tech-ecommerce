import { deleteCustomersWorkflow } from "@medusajs/medusa/core-flows";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";

/** Deleting a customer record in the admin takes its open deletion request along (issue 223). */
deleteCustomersWorkflow.hooks.customersDeleted(async ({ ids }, { container }) => {
  await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .deleteAccountDeletionRequests({ customer_id: ids });
});
