# 6. Coupons (কুপন)

Where: **Promotions** (Medusa's own screen). Customers type the code in the cart.

## Create a coupon

1. **Promotions → Create**.
2. Type: a discount on the order. Give it a **code** (for example `WELCOME10`).
3. Set the discount: a percentage or a fixed amount in taka.
4. If you want a limit for all customers together, fill in **Usage Limit**. `100` means: after 100 orders the code stops, whoever ordered. `1` means one single order in the whole shop, **not** one per customer.
5. For a start and end date, or a limit per customer, choose **New Campaign** in the last step (see below). Without either: **Without Campaign**.
6. Set it **Active** and save. `[screenshot]`

## One use per customer

**Not yet:** do not start a coupon with this limit until checkout shows a changed total before the order (#1814).

In the last step (**Campaign → New Campaign**), under **Campaign Budget**:

1. Type: **Usage**.
2. **Limit**: `1` (or how many times each customer may use it).
3. **Limit usage per**: **Customer**.

Leave **Usage Limit** empty, or fill in the total for everybody as well.

What to expect:

- The customer must be **logged in** when typing the code. A guest sees a message that asks to log in. Say so when you announce the coupon.
- The limit counts per account, not per phone number. (সীমাটি প্রতি অ্যাকাউন্টে গোনা হয়, ফোন নম্বর অনুযায়ী নয়।) A use counts when the order is placed.
- It is a help against using a code twice by accident, not a guarantee. For a large discount always set a total **Usage Limit** too.

## Minimum order

On the promotion page find the card **Minimum order**. Type the smallest items total in whole taka (empty = no minimum) and save. Below it, the customer sees a message with the amount.

## Test it before you tell anyone

1. On the shop add a product to the cart and enter the code.
2. Check the discount line and the total.
3. Try a cart that is too small, and the code a second time if you set a limit: place an order with it first, because typing the code does not count yet.

A coupon also applies to a bulk price. Always test the cart total when a coupon meets a flash deal or a bulk price.

## Stop a coupon

Set it inactive, or give its campaign an end date in the past. The code stops working at once.

## Good habits

- Keep codes short and easy to read aloud on the phone.
- One purpose per code, so you can see how well it works.
- Do not give a coupon a very large discount without a **Usage Limit** for everybody together.
