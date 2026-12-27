# 6. Coupons (কুপন)

[এই পেজটি বাংলায় পড়ুন](bn/06-coupons.md)

Where: **Promotions**. Only the Owner can open it. Customers type the code in the cart. A cart takes one coupon.

**For now, do not make a coupon with a limit**, neither a limit for everybody together nor one per customer. We tell you when you can. Use an end date and a minimum order instead.

Only one promotion that reduces the delivery charge can be active at a time. This also applies when the two are for different customer groups. For a second one, choose dates that don't overlap.

## Create a coupon

1. **Promotions → Create**.
2. Choose **Percentage off order** (for example 10%) or **Amount off order** (for example ৳300). Press **Continue**.
3. **Method**: leave it on **Promotion code**. With **Automatic**, every customer gets the discount without a code. It also comes on top of a coupon, and it lowers the phone and showroom orders that staff make.
4. **Status**: leave it on **Draft** until everything is ready.
5. **Code**: short and easy to read aloud on the phone, for example `WELCOME10`.
6. Only for **Amount off order**: next to **Currency Code**, choose **Bangladeshi Taka**. The form shows dollars until you do.
7. Type the discount under **Promotion Value**. Leave **Usage Limit** empty. Press **Continue**.

   ![The coupon form with Bangladeshi Taka, the discount, and an empty Usage Limit](img/06-coupon.webp)

8. Choose **New Campaign**. Fill in **Name** and **Identifier** (a short name such as `eid-2027`), and the **Start date** and **End date**. The month comes first: 12/31/2026 is 31 December. Check the time beside the end date too: the coupon stops at that minute. Leave **Limit** empty.
9. Press **Save**. The page of the coupon opens.

No end date? Then choose **Without Campaign** in step 8. The coupon works until you stop it.

## Minimum order

On the page of the coupon, find the card **Minimum order**. Type the smallest total of the items in whole taka, without delivery, and press **Save**. Empty = no minimum. If the cart is too small, the customer sees which amount is needed.

Did you choose **Amount off order**? Then always set a minimum order, well above the discount. Without it, a coupon of ৳300 makes a cart of ৳250 free.

## Test it, then start it

1. Press **Edit** in the menu of the first box, set **Status** to **Active** and press **Save**.
2. On the shop, put a product in the cart and type the code. Check the discount and the total.
3. Try it with a cart below the minimum order too. The code must be refused.
4. Is something wrong? Set **Status** to **Inactive** at once and correct it.

A coupon also works on a bulk price. Do you have a flash deal or bulk prices? Test the coupon with such a product, so that the discount does not become too large.

## The Margin card

The card **Margin** on the page of the promotion compares the prices after the discount with your cost prices plus the minimum margin from **Settings → Business & legal → Pricing**. It also says how many products it could not check because they have no cost price.

- If the discount takes a product below that limit, you cannot save the promotion as **Active**. Set **Status** to **Draft**, save, and look at the products in the card. Then make the discount smaller, or set a higher minimum order for **Amount off order** (that does not help here if even one product on the shop has **Discountable** switched off).
- Do you want the discount all the same, for example to clear old stock? Type the reason in the card and press **Switch on anyway**. The reason goes to the activity log, so do not write cost prices there.
- **Already below without this promotion, and even cheaper with it** counts products whose price today is too low even without this discount. It can also be a flash deal or a bulk price. They do not stop the promotion, unless it would give one away for ৳0. The table shows what they would sell for. Check their prices.
- The card uses today's prices and looks at this promotion only. Look again when you start a flash deal, lower a price or enter a higher cost price.

## Show the code on the shop

In the card **Offers page**, switch on **Publish this code on the Offers & Deals page** and press **Save**. Every visitor then sees the code. Leave it off for a code that only some customers should get. A code with conditions, for example for a customer group, is never listed there.

## Other kinds of promotions

In step 2 you can also choose other kinds. Test each one as described above.

- **Free shipping**: set **Method** to **Automatic** here. The admin refuses free shipping with a code. Every customer then gets free delivery without a code, so give it an end date. Do you want free delivery only from a certain amount? Then fill in **Free delivery on orders from (৳)** in **Settings → Business & legal → Delivery** instead.
- **Amount off products** and **Percentage off product**: **Maximum Quantity** starts at 1. Then only one piece gets the discount, also when the customer buys three. Type a higher number yourself.
- **Buy X Get Y**: the free product is not added by itself. Tell customers to put it in the cart too. Does a customer return the product they bought? Before you approve the refund, check whether the free product came back too. The admin does not check this: it shows the full price as the refund, also when the customer keeps the free product.

**A condition with Product Category**, in any promotion or coupon: products that are only in one of its subcategories do not count. After you save, the page of the promotion names the subcategories that are missing. Press **Add subcategories** there.

## Stop a coupon

Press **Edit** in the menu of the first box, set **Status** to **Inactive** and press **Save**. The code stops working at once. A coupon with an end date stops by itself on that date.

## Coupons with a limit (not yet)

This is how a limit works, for when we tell you that you can use it:

- **Usage Limit** counts all customers together. `100` means: after 100 orders the code stops. `1` means one single order in the whole shop, **not** one per customer.
- For a limit per customer, choose **Usage** under **Campaign Budget**, type the **Limit**, and choose **Customer** under **Limit usage per**.
- A limit per customer counts per account, not per phone number. A customer who is not logged in is asked to log in.
- A use counts when the order is placed. In an order that staff make, it counts when you press **Convert to order**. Has the code no use left? Then the order stays a draft, and a message says which code to remove. A cancelled order still counts as a use.
- A limit per email address counts capital and small letters as the same address. Only a use from before this rule, under an address typed with capitals, is not found: that customer can use the code once more.

## Good habits

- Use one code for one purpose. Then you can see how well it works.
- Give every large discount an end date and a minimum order.
