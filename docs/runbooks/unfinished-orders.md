# Runbook: orders that were not finished

**Use it when:** staff get the email "… orders were not finished", or an order in the admin says "This order was not finished".

Something went wrong while a customer was ordering. The order is there, but it has no payment record. The customer may have seen an error, may not have got an email, and may have ordered again.

## What staff do

1. Search the customer's mobile number in the orders: is there a second order for the same products?
2. **Call the customer before anything is packed.**
3. Cancel the unfinished order: it may still hold the stock. Then, if they want the products and there is no second order, take the order by phone (Orders → Drafts).
4. An online payment was started: look up its reference in the gateway's merchant panel first ([online-payments.md](online-payments.md)). Send money back only by hand, after somebody checked it.

## What the shop does by itself

The job `unfinished-orders` runs every 10 minutes and looks at what is older than 10 minutes. Every repair is in the activity log.

| Found                                               | What happens                                                                                      | Activity log              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------- |
| Stock held for an order line that does not exist    | The stock is released                                                                             | `stock.hold_released`     |
| A cart, or its payment, that belongs to an order that does not exist | The cart can be ordered again. Not while an online payment of it was started in the last 24 hours | `cart.order_link_removed` |
| An order from the shop without a payment record     | Nothing is changed. One email with a list goes to the order-alert addresses, each order once      | –                         |

- A customer who presses "Place order" again does not wait for the job: such a cart is freed first, with the same activity entry (issue 2119).
- At most 50 repairs of each kind per run. The first run in a shop also finds old ones.
- Phone orders, orders of 0 taka and pickup orders are not listed. No order-alert address saved: no email, only the notice on the order.
- Log lines start with `[unfinished orders]`.
