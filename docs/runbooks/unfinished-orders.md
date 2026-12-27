# Runbook: orders that were not finished

**Use it when:** staff get the email "… orders were not finished", or an order in the admin says "This order was not finished".

Something went wrong while a customer was ordering. The order is there, but it has no payment record. The customer may have seen an error, may not have got an email, and may have ordered again.

## What staff do

1. Search the customer's mobile number in the orders: is there a second order for the same products?
2. **Call the customer before anything is packed.**
3. Cancel the unfinished order: it may still hold the stock. Then, if they want the products and there is no second order, take the order by phone (Orders → Drafts).
4. An online payment was started: look up its reference in the gateway's merchant panel first ([online-payments.md](online-payments.md)). Send money back only by hand, after somebody checked it.

The activity log of the order says `order.finished_late`: it was paid online and the shop finished it by itself. Treat it as a normal order. The same entry comes when staff counted such a payment for the order and its order messages went out then. Only when the entry says `stock_held: false`, check the stock before you promise a delivery day.

## What the shop does by itself

The job `unfinished-orders` runs every 10 minutes and looks at what is older than 10 minutes. Every repair is in the activity log.

| Found                                               | What happens                                                                                      | Activity log              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------- |
| Stock held for an order line that does not exist    | The stock is released                                                                             | `stock.hold_released`     |
| A cart, or its payment, that belongs to an order that does not exist | The cart can be ordered again. Not while an online payment of it was started in the last 24 hours | `cart.order_link_removed` |
| An order whose online payment is still open, or saved and not counted by the order, up to 3 days old | The gateway is asked. Paid, with the right reference and amount: the payment is saved and the customer gets the usual order messages | `order.late_payment_found`, then `order.finished_late` |
| An order from the shop without a payment record     | Nothing is changed. One email with a list goes to the order-alert addresses, each order once      | –                         |

- A customer who presses "Place order" again does not wait for the job: such a cart is freed first, with the same activity entry (issue 2119).
- A paid order is also finished when the customer presses "Place order" again, or when SSLCOMMERZ sends its message. The shop only asks the gateway: it never takes money a second time and never sends any back.
- Left to staff: cash orders, an order with another total than the payment (somebody edited it), a payment of another amount than the shop asked for, a payment that failed at first, and one the activity log already lists as "refund needed".
- An SSLCOMMERZ payment that arrives for an order that is cancelled, or paid in another way, becomes a "refund needed" entry (`payment.refund_needed`) on the order queue page. The shop sends nothing back by itself.
- `order.late_payment_found` without `order.finished_late` after 20 minutes: the repair was cut off and could not go on. Look at the order's payment and call us.
- At most 50 repairs of each kind per run. The first run in a shop also finds old ones.
- Phone orders, orders of 0 taka and pickup orders are not listed. No order-alert address saved: no email, only the notice on the order.
- Log lines start with `[unfinished orders]`.
