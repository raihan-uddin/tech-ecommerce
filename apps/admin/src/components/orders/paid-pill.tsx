import { formatPrice } from "@technova/ui";
import { ORDERS } from "../../lib/messages.ts";
import type { QueueRow } from "../../lib/orders.ts";
import { Pill } from "./pill.tsx";

/** Paid, or how much too much came in: that is never shown as plain "Paid" (issue 2522). */
export function PaidPill({ row }: { row: Pick<QueueRow, "paid" | "paid_too_much"> }) {
  if (row.paid_too_much > 0) {
    return (
      <Pill tone="warning" title={ORDERS.paidTooMuchHelp}>
        {ORDERS.paidTooMuch(formatPrice(row.paid_too_much))}
      </Pill>
    );
  }
  return row.paid ? <Pill tone="success">{ORDERS.paid}</Pill> : null;
}
