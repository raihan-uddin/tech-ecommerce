import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { useQuery } from "@tanstack/react-query";
import { PersonalDataCard, type OpenPoints } from "../components/personal-data-card";
import type { Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";

const NOTE: Pair = {
  en: "This customer was deleted from the customer list, but their details are still on their orders. Did the customer ask you to delete their data? Then erase it here: this covers all their orders, not only this one, and cannot be undone.",
  bn: "এই গ্রাহককে গ্রাহকের তালিকা থেকে মুছে ফেলা হয়েছিল, কিন্তু অর্ডারগুলোতে তাঁর তথ্য এখনো আছে। গ্রাহক কি নিজের তথ্য মুছে ফেলতে বলেছেন? তাহলে এখান থেকে মুছুন: এতে শুধু এই অর্ডার নয়, তাঁর সব অর্ডার থেকে তথ্য মুছে যায়, আর তা ফেরানো যায় না।",
};

/**
 * A customer record that was deleted has no page (issue 2010), so the Owner finds the card
 * "Personal data" on the page of the customer's order.
 */
const OrderDeletedCustomerWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { me } = usePermissions();
  const id = order.customer_id;
  const q = useQuery({
    queryKey: ["customer-open-points", id],
    queryFn: () => apiGet<{ open_points: OpenPoints }>(`/admin/customers/${id}/open-points`),
    // The order comes without the customer when the record is deleted.
    enabled: me?.role === OWNER_ROLE && !!id && !order.customer,
  });
  const points = q.data?.open_points;
  if (!id || !points?.deleted) return null;
  return <PersonalDataCard customer={{ id, erased: points.erased }} note={NOTE} />;
};

export const config = defineWidgetConfig({ zone: "order.details.after" });

export default OrderDeletedCustomerWidget;
