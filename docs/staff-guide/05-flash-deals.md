# 5. Flash deals (ফ্ল্যাশ ডিল)

[এই পেজটি বাংলায় পড়ুন](bn/05-flash-deals.md)

A flash deal is a short sale with a start and an end. It shows on the home page with a countdown, and on the **Deals** page. Owner and Manager can make one (and Developer / our support).

## Create one

1. Open **Price Lists** in the menu and press **Create**.
2. Leave the type on **Sale**. Fill in **Title** and **Description**. **Status** must be **Active**.
3. Fill in the **start date** and the **expiry date**, both with a time. A flash deal needs both. The month comes first: 12/31/2026 is 31 December.
4. Leave **Customer availability** empty. A flash deal is for every customer.
5. Press **Continue**. Tick the products and press **Continue** again.
6. Type the deal price in the column **Price BDT**, lower than the normal price. Leave **Price Bangladesh** empty.

   ![The step Prices with the deal prices under Price BDT](img/05-deal-prices.webp)

7. Press **Save**. The page of the price list opens.
8. In the card **Flash deal**, switch on **Show as flash deal**.
9. If you want a limit, type a **deal quantity** for each product. Empty = no limit.
10. Press **Save**. The card now says **Live** or **Scheduled**.

    ![The card Flash deal, switched on and Live](img/05-flash-card-en.webp)

**Not saved because a deal price is below the minimum margin?** Raise the price. Or set **Status** to **Draft** and save. Then the Owner opens the price list, writes the reason in the card **Margin** and presses **Switch on anyway**.

**With Show as flash deal switched off**, customers still pay the deal price from the start time, and the deal quantity does not limit anything. To stop a deal, set the price list to **Draft** (see below).

## From the product screen (one product)

In the new admin ([chapter 13](13-new-admin.md)), open the product. The card **Sale** puts this one product on sale. A product with several variants has one **Sale** card for each variant. Owner and Manager can use it. A role that may change prices but not see the cost can only end or cancel a sale; other roles that may see prices can only look.

1. Choose **Price (৳)** or **% off** and type the sale price or the percentage (a whole number, 1 to 90). The card shows the other number as you type. The sale price is saved as shown.
2. Fill in **Starts** and **Ends** (Bangladesh time).
3. For a flash deal, switch on **Show as a flash deal** and type the **Deal quantity**. It cannot stay empty here.
4. Press **Save sale**. While the sale runs, the card and the **Cash price** tile show "৳X now, was ৳Y until …". Before it starts, only the card shows it: "৳X from … until …".

- The sale price must be lower than the normal price, which the card shows under the field.
- Below cost plus the minimum margin, the card warns you. Only the Owner can save such a sale, with a reason. The activity log keeps the reason, so do not write cost prices there.
- **End sale** stops a running sale now. **Cancel sale** stops one that has not started.
- If the product is also in a campaign, the card says so. Customers get the lower price, and sales never add up. If the campaign is cheaper, the **Cash price** tile shows the campaign's price.
- The sale is also under **Price Lists**, as "Sale: …". Do not change it there: the card may then no longer be able to save it.

## Check it

Open the product on the shop, on a phone too. You see the deal price and the old price. Put the product in the cart and check the price.

**Is it not the deal price?** Open the product and look at its box **Price** ([chapter 3](03-products.md)). If it says the product also has a **Price Bangladesh** lower than the deal price, customers pay that number. Type the shop price again with **Remove "Price Bangladesh" when I save** ticked, and save.

## What the card says

| Text on the card | What it means |
|---|---|
| Scheduled | It starts by itself at the start time |
| Live | Customers see it now |
| Waiting | Another flash deal ends sooner and is shown first. This one takes over after that |
| Ended | The end time is over |
| Not shown | A date is missing, or the price list is a draft. The card says which |

Only one flash deal is shown at a time.

## When the quantity is reached

- The deal price of that product stops by itself. The normal price is back.
- Only real orders since the start date count. Cancelled orders do not count. Units that are returned later still count. All variants of a product count together, also units sold at another price.
- Do you want to sell more at the deal price? Type a higher quantity in the card and save. Do not add the product to the list again.
- "Can't cap" beside a product means that the deal price does not stop at the quantity. Watch that product yourself.
- The limit is not exact to the unit: somebody who already has the product in the cart can sometimes still order it at the deal price.

## Stop a deal early

Open the price list. Press **Edit** in the menu of the first box, set **Status** to **Draft** and press **Save**. The normal prices are back.

**Do not touch the price list "Bulk pricing".** It holds the bulk prices of the shop. Change or remove something there only when the card **Bulk prices** tells you to.
