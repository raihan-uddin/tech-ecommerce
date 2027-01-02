import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { useQuery } from "@tanstack/react-query";
import { PersonalDataCard, type OpenPoints } from "../components/personal-data-card";
import type { Text as Pair } from "../lib/i18n";
import { orderCardKey } from "../lib/orders";
import { usePermissions } from "../lib/permissions";
import { apiGet } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";

const NOTE: Pair = {
  en: "This customer was deleted from the customer list, but their details are still on their orders. Did the customer ask you to delete their data? Then erase it here: this covers all their orders, not only this one, and cannot be undone.",
  bn: "এই গ্রাহককে গ্রাহকের তালিকা থেকে মুছে ফেলা হয়েছিল, কিন্তু অর্ডারগুলোতে তাঁর তথ্য এখনো আছে। গ্রাহক কি নিজের তথ্য মুছে ফেলতে বলেছেন? তাহলে এখান থেকে মুছুন: এতে শুধু এই অর্ডার নয়, তাঁর সব অর্ডার থেকে তথ্য মুছে যায়, আর তা ফেরানো যায় না।",
};

const NO_CUSTOMER: Pair = {
  en: "This order was placed without an account and without an email, so there is no customer page for it. Did this person ask you to delete their data? Then erase it here: this covers only this order, and cannot be undone. Look in Demand too: a message, request or alert they sent is not erased with it.",
  bn: "এই অর্ডার অ্যাকাউন্ট ও ইমেইল ছাড়া করা হয়েছিল, তাই এই গ্রাহকের কোনো পেজ নেই। গ্রাহক কি নিজের তথ্য মুছে ফেলতে বলেছেন? তাহলে এখান থেকে মুছুন: এতে শুধু এই অর্ডারের তথ্য মুছে যায়, আর তা ফেরানো যায় না। Demand পেজও দেখুন: গ্রাহকের পাঠানো মেসেজ, অনুরোধ বা অ্যালার্ট এতে মোছে না।",
};

/**
 * A customer record that was deleted has no page (issue 2010), so the Owner finds the card
 * "Personal data" on the page of the customer's order. An order without any record has it too, for
 * that order only (issue 2059).
 */
const OrderDeletedCustomerWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { me } = usePermissions();
  const id = order.customer_id;
  const q = useQuery({
    // Not the key of the card below: that one may ask for the order instead (issue 2516).
    queryKey: orderCardKey(order.id, "deleted-customer"),
    queryFn: () => apiGet<{ open_points: OpenPoints }>(`/admin/customers/${id}/open-points`),
    // The order comes without the customer when the record is deleted.
    enabled: me?.role === OWNER_ROLE && !!id && !order.customer,
  });
  const points = q.data?.open_points;
  if (!id) return <PersonalDataCard orderId={order.id} note={NO_CUSTOMER} />;
  if (!points?.deleted) return null;
  return (
    <PersonalDataCard customer={{ id, erased: points.erased }} orderId={order.id} note={NOTE} />
  );
};

export const config = defineWidgetConfig({ zone: "order.details.after" });

export default OrderDeletedCustomerWidget;
