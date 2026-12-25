import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types";
import { PersonalDataCard } from "../components/personal-data-card";

const CustomerPersonalDataWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => (
  <PersonalDataCard
    customer={{
      id: customer.id,
      erased: !!(customer.metadata as { erased_at?: string } | null)?.erased_at,
    }}
  />
);

export const config = defineWidgetConfig({ zone: "customer.details.after" });

export default CustomerPersonalDataWidget;
