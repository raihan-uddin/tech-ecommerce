# Showroom POS: screen specs

Part 3 of [`README.md`](./README.md) (issue #400). Each spec is what a designer needs to draw the frame: purpose, regions, controls, states, data, keyboard and scanner, what is written to the activity log, and notes for EN and বাংলা. The specs assume the recommendation of README §1.6 and the recommended answers of README §5; where an answer changes a screen, the spec says so.

All sample values are invented. Route names, table names and action names are proposals for the build.

---

## 0. Shared by every screen

### 0.1 Design language (B · Modern, as far as the repo describes it)

- **Shell:** the page background and soft cards of the new admin (`apps/admin/src/components/shell.tsx`: `surface-page` behind, `surface-card` for panels), the floating icon rail and the top bar. Figma 142:2 is the reference for their look.
- **POS focus layout (proposal for the designer):** inside a shift the rail is reduced to one "Leave POS" control, so that the sale has the full width and no stray tap leaves the counter. The top bar is replaced by the POS bar (0.2). The ⌘K command bar stays reachable.
- **Tokens only.** Colours by their semantic names (`docs/design/design-system.md` §3): `brand-primary` for the selected state and focus, **`brand-accent` only for the one button that commits money** (Pay, Complete sale), `status-success` / `status-warning` / `status-danger` with their text and soft variants for states, `text-primary` / `text-secondary` / `text-muted`, `border-default` / `border-strong`. Type, spacing, radius and shadow from the scales in §4 and §5 there. No hex and no px value is given here on purpose.
- **Components** from `packages/ui` where one exists: `Button`, `Badge`, `Price`, `QuantityStepper`, `StockBadge`, `PhoneInput`, `Tabs`, `Toast`, `Tooltip`, dialogs and drawers from `overlays`. New ones the POS needs: number pad, payment tile, cart line, shift badge, connection banner.
- **Sizes to draw:** desktop at 1440 and 1280, tablet at 834 landscape and portrait (the project's checkpoints, `docs/design/design-system.md` §6). No phone frame: a counter is not a phone.
- **Touch and keyboard both.** Every control can be reached by keyboard, has a visible focus ring (`focus-ring` token) and is large enough for a finger. Contrast AA (`docs/WORKFLOW.md` §7).
- **Both clients:** draw each frame once and show it in both clients' palettes. Nothing in a frame names a client.

### 0.2 The POS bar (top of every screen inside a shift)

```
+--------------------------------------------------------------------------------------+
| [<- Leave POS]  Showroom name · Counter 1   Shift open 10:02 · Staff name   EN | বাংলা |
|                                   [Held 2] [Sales] [Cash in/out] [Close shift]   (o)  |
+--------------------------------------------------------------------------------------+
```

| Element | Notes |
|---|---|
| Leave POS | Back to the admin. The shift stays open. Asks first when the cart has lines ("Hold this sale?"). |
| Showroom and counter | From POS settings. Read only. |
| Shift badge | "Shift open" with the opening time and the name of the person who opened it. |
| Language | EN and বাংলা, the staff member's own choice, kept per person. |
| Held | Count of held sales of this counter; opens POS-07. Hidden count when 0. |
| Sales | Opens POS-08. |
| Cash in/out | Opens POS-10. Only with `pos.manage`. |
| Close shift | Opens POS-11. |
| Connection dot `(o)` | Three states: connected, slow, no connection (0.4). Never colour alone: an icon and a word with it. |

### 0.3 Keyboard and scanner (proposal; keys to be tried in the browsers we support)

| Key | Does |
|---|---|
| `/` or `F2` | Focus on the product search |
| `Enter` in search | Add the highlighted result to the cart |
| `↑` `↓` | Move through results, or through cart lines when the focus is in the cart |
| `+` `-` | Quantity of the selected cart line up or down |
| `Delete` | Remove the selected cart line (asks once when the sale has a discount on it) |
| `F4` | Customer panel (POS-03) |
| `F6` | Discount dialog (POS-04) |
| `F8` | Hold the sale |
| `F9` | Pay (POS-05) |
| `Esc` | Close the open dialog or panel; never clears the cart |
| `Enter` on the payment screen | Complete the sale, only when the amount is covered and the key was pressed by a person: the Enter of a scan never completes a sale |

**Scanner.** A scanner that types like a keyboard sends the code and then Enter, much faster than a person types.

- On POS-02, when the focus is in no text field, typed characters go to the product search, so a scan works wherever the focus is.
- A code that matches exactly one variant's barcode, EAN / UPC or SKU **adds one piece to the cart at once**, with no result list. The same code again raises the quantity by one.
- An unknown code: the search field shows the code, the message "No product with this code", and a short error sound. Nothing is added.
- A code that matches several variants: the result list opens with those variants.
- Inside a serial number field (0.5) a scan fills that field and moves to the next empty one.
- Inside the payment screen, the customer panel or a dialog, a scan never adds a product.
- **On the payment screen (POS-05) a scan does nothing at all.** Characters that arrive at scanner speed, and the Enter that ends them, are ignored in every field: no amount or reference changes, no payment is added and no sale is completed.

### 0.4 States every screen has

| State | What is drawn |
|---|---|
| **Empty** | A short sentence and the next step, in place of the list. Each spec gives the sentence. |
| **Loading** | The frame of the screen at once, with skeleton rows where data comes. Buttons that would send something are off until the data is there. No full-screen spinner. |
| **Error** | In the place where it happened: what went wrong in one sentence, and "Try again". The cart and what was typed are kept. A refusal for a missing right says which right is missing and who has it ("Ask a Manager"), never just "Forbidden". |
| **Busy** (stock lock, HANDOFF §0-night) | "Someone else is changing this stock right now. Try again in a moment." with Try again. Nothing was written. |
| **No connection** | A banner under the POS bar across the full width: "No connection. Your sale is kept on this device. You can pay when the connection is back." The cart stays editable from what is already loaded, the search shows only products already loaded with their last known stock marked "may be out of date", and **Pay, Hold, Return, Cash in/out and Close shift are off**. When the connection returns, the banner goes, the cart is priced and checked against stock again, and any line that changed is marked (POS-02, "Line changed"). No sale is ever completed offline (README §1.4). |
| **Signed out** (session ended, two-factor asked again) | A sign-in dialog over the screen; after it the same screen with the same cart. |

### 0.5 Serial numbers (variant, off until #380 exists)

A product marked as tracked by serial number asks for one serial per piece: on the cart line a row "Serial numbers 1 of 2" opens fields, filled by scan or by hand. The sale cannot be completed while one is missing; a serial that is not in stock at this location or is already sold is refused by the server with a sentence on the line. The serials are printed on the receipt and the invoice under the line.

Until #380 exists this row is **not shown**. In that time a line has an optional free-text field "Serial number (for warranty)", printed on the receipt, not checked against anything. Draw both variants and label the first "after #380".

### 0.6 EN and বাংলা

- Every label, message and paper exists in both languages. Bangla text is longer and taller: leave room, never cut a label, and use the Bangla line height of `docs/design/design-system.md` §4.3.
- Digits are Latin in both languages; `৳` directly before the number; lakh grouping; no decimals (`docs/l10n/glossary.md` §1).
- Product names, brands, models, SKUs and serial numbers stay in English.
- Cash reads **Cash** in English and **ক্যাশ** in বাংলা. The wallets are written **bKash** and **Nagad** in Latin letters.
- Words from the glossary: sale total মোট, subtotal সাবটোটাল, quantity পরিমাণ, discount ছাড়, customer গ্রাহক, payment পেমেন্ট, invoice ইনভয়েস, warranty ওয়ারেন্টি, refund রিফান্ড, showroom শোরুম, VAT ভ্যাট, cancelled বাতিল, search খুঁজুন.
- **New words, reviewed by the localization specialist (`docs/l10n/glossary.md`, §9):** counter কাউন্টার, shift শিফট, open shift শিফট শুরু করুন, close shift শিফট বন্ধ করুন, hold হোল্ড করুন, held sales হোল্ড করা বিক্রি, sale বিক্রি, receipt রসিদ, amount received গ্রাহক দিয়েছেন, change to give back গ্রাহক ফেরত পাবেন, split payment ভাগ করে পেমেন্ট, card কার্ড, reference রেফারেন্স, exchange এক্সচেঞ্জ, counted গুনে পাওয়া ক্যাশ, difference পার্থক্য.

---

## POS-01 · Counter sign-in and open shift

**Purpose.** A staff member says at which counter they work and how much cash is in the drawer, so that every sale and every taka of this shift belongs to a person and a counter.

**Who.** `pos.sell`. Staff limited to a location see only that location's counters.

**How it is reached.** The rail entry "POS". The staff sign-in itself is the admin's existing one (email, password, two-factor); it is not drawn again here.

```
+----------------------------------------------------------+
|                    Open your shift                       |
|                                                          |
|  Showroom   [ Showroom name            v ]  (one: fixed) |
|  Counter    ( ) Counter 1   free                         |
|             ( ) Counter 2   open: other staff, since 9:40|
|                                                          |
|  Cash in the drawer now                                  |
|  [ ৳ 5,000        ]   Last shift left: ৳5,000            |
|                                                          |
|  [ Open shift ]                                          |
+----------------------------------------------------------+
```

| Control | Behaviour |
|---|---|
| Showroom | The stock locations that have a counter. With one location it is plain text. |
| Counter | One choice. A counter with an open shift of somebody else cannot be chosen; it shows who and since when. |
| Cash in the drawer now | Whole taka, required, 0 allowed. Next to it what the last shift of this counter **left in the drawer** when it closed ("Cash left in the drawer for the next shift" in POS-11), not what it counted. When the two differ, a line "Different from what the last shift left by ৳500" and a required reason field appear. |
| Open shift | Opens POS-02. |

**States.**
- *Own shift already open on this counter:* no form; "Your shift on Counter 1 is open since 10:02." with **Continue**. This is the normal case after a reload.
- *Own shift open on another counter:* "You have an open shift on Counter 2. Close it first." with a link to it.
- *No counter set up:* "No counter yet. An Owner adds one in Settings → POS." (POS-12).
- *POS switched off* for this installation: the rail entry is not shown at all.
- Loading, error, no connection: 0.4. A shift cannot be opened without a connection.

**Data.** Location name, counters with their state, the cash the last shift left in the chosen counter's drawer.

**Keyboard.** Focus starts on the counter list; `Enter` opens the shift when the form is complete.

**Activity log.** `pos.shift.open` with counter, location, opening cash, the difference from what the last shift left and its reason.

**Bangla.** "Cash in the drawer now" → ড্রয়ারে এখন কত ক্যাশ আছে (proposal).

---

## POS-02 · Sale

**Purpose.** Find or scan products, build the cart, optionally name the customer, give a discount within the person's rights, and go to payment.

**Who.** `pos.sell`, inside an open shift.

```
+--------------------------------------------------------------------------------------+
| POS bar (0.2)                                                                        |
+----------------------------------------------------+---------------------------------+
| [ Search by name, model, SKU or scan a barcode  ]  | Customer        [ Add customer ]|
|                                                    | Walk-in customer                |
| Results                                            +---------------------------------+
| +-----------+ +-----------+ +-----------+          | 1  Product name, model      [x] |
| | photo     | | photo     | | photo     |          |    SKU-0001                     |
| | Name      | | Name      | | Name      |          |    [-] 2 [+]   ৳4,500   ৳9,000  |
| | SKU       | | SKU       | | SKU       |          |    Warranty: 2 years            |
| | ৳4,500    | | ৳12,500   | | ৳850      |          | 2  Product name             [x] |
| | Here: 6   | | Here: 1   | | Here: 0   |          |    [-] 1 [+]  ৳12,500  ৳12,500  |
| +-----------+ +-----------+ +-----------+          |    Discount -৳500               |
|                                                    +---------------------------------+
| (before a search: the last products sold at this   | Subtotal               ৳21,500  |
|  counter, as quick picks)                          | Discount                 -৳500  |
|                                                    | Total                  ৳21,000  |
|                                                    | [Discount] [Coupon] [Note]      |
|                                                    | [ Hold ]        [ Pay ৳21,000 ] |
+----------------------------------------------------+---------------------------------+
```

At tablet width in portrait the cart becomes a bottom sheet with the total and Pay always visible.

**Left: search and results**

| Control | Behaviour |
|---|---|
| Search field | Finds by product name, brand, model (also without separators), SKU and barcode, in English or Bangla spelling, as the shop's search does. Results as the person types. Scanner: 0.3. |
| Result card | Photo, name, SKU, price, stock at this counter's location ("Here: 6") through `StockBadge` states, and with `stock.view` a second muted line "Other locations: 4". A tap adds one piece. |
| Result with no stock here | Shown, not addable. The card says "Not in stock here" and, when another location has it, where. It offers no way to sell it from the counter. |
| Product without a price ("price on request") | Shown, not addable: "No price set. Ask a Manager." |
| Variants | A product with several variants opens a small chooser first. Most products have one. |
| Quick picks | Before any search: the products sold most at this counter in the last days. May be left out of the first build; draw it as optional. |

**Right: customer and cart**

| Control | Behaviour |
|---|---|
| Customer block | "Walk-in customer" until one is chosen. **Add customer** opens POS-03. With a customer: name, phone, and "Change" / "Remove". When a product with a warranty is in the cart and no phone is given, a quiet hint: "Add a phone number so the warranty can be found later." It does not block the sale (README §5, question 8). |
| Cart line | Line number, name, SKU, quantity stepper, unit price, line total, remove. Under it, when present: the warranty text of the product, the line's discount, the serial number row (0.5). |
| Quantity stepper | Cannot go above the stock here; at the limit the plus is off and a line says "Only 2 in stock here". |
| Unit price | Read only. It is the shop's price for this channel on this day (README §5, question 6). It cannot be typed over; a lower price is a discount (POS-04). |
| Subtotal, discount, total | All amounts have their VAT in them. A line "VAT (N%, included in prices)" appears **only when a VAT rate above 0 is set**; draw both versions. |
| Discount | Opens POS-04 for the selected line or the whole sale. Hidden without `pos.discount`; then the button reads "Ask for a discount" and opens the approval part of POS-04. |
| Coupon | A field for a code; the server answers as the web cart does (not valid, ended, minimum order, not for these products). Shown only when coupons count at the counter (question 6). |
| Note | A free text on the sale, for staff only; printed nowhere. |
| Hold | Saves the cart as a held sale (POS-07), asks for an optional label ("the customer went to the ATM"), and empties the screen for the next customer. Off when the cart is empty. |
| Pay | The one accent button. Shows the total. Opens POS-05. Off when the cart is empty, a serial is missing, a line is flagged, or there is no connection. |

**States.**
- *Empty cart:* "Scan a product or search to start a sale."
- *No results:* "No product found for “…”. Check the spelling or search by SKU."
- *Line changed* (after a reconnect, after resuming a held sale, or when Pay is pressed): the line is marked with the reason, and Pay is off until staff confirm each one: "Price changed from ৳4,500 to ৳4,300", "Only 1 left here (you had 2)", "No longer sold".
- *Discount removed by a change:* when a line's quantity changes after an approved discount above the limit, the approval is void and the line says so.
- Loading, error, busy, no connection: 0.4.

**Data.** Products and prices for the POS channel; stock at this location and, with `stock.view`, elsewhere; warranty text; the customer when chosen. **No cost price and no margin** anywhere on this screen, for any role.

**Keyboard and scanner.** 0.3. After a product is added the focus returns to the search field.

**Activity log.** Building a cart writes nothing. Written: `pos.sale.hold`, `pos.sale.line_removed_after_approval` (a line with an approved discount removed), and the discount entries of POS-04.

**Bangla.** Product names stay English; "Here: 6" → এখানে: 6; "Walk-in customer" → সাধারণ গ্রাহক (proposal). The Pay button must fit "পেমেন্ট নিন ৳1,25,000".

---

## POS-03 · Customer (panel of POS-02)

**Purpose.** Attach the sale to a customer by mobile number, or add one in a few seconds. Always optional.

**Layout.** A drawer from the right over the cart.

| Control | Behaviour |
|---|---|
| Phone | `PhoneInput`. Any written form of a Bangladesh mobile number is understood (`01…`, `880…`, `+880…`, with spaces or dashes). Search starts when the number is complete. |
| Result | Name, phone, "Customer since 2026", number of earlier orders. **Use this customer.** |
| Not found | "No customer with this number." and a short form: name (required), email (optional). **Add and use.** The number is the customer's sign-in number later; one account per number. |
| Search by name | A second field for a name or an order number, for the customer who does not remember which number they used. |
| Continue without a customer | Closes the drawer. |

**States.** Loading while searching; a number that is not a valid mobile number is said under the field, not after sending; error and no connection as 0.4 (without a connection no customer can be searched or added).

**Data.** Needs `customers.view` (Sales / Showroom has it). Shows name, phone, order count. **No address list, no order values, no export.** No points, no referral code, no newsletter tick box (README §4).

**Activity log.** `pos.customer.create` when one is added. A search writes nothing.

**Bangla.** Customer names are shown as typed.

---

## POS-04 · Discount and approval (dialog of POS-02)

**Purpose.** A discount by hand on one line or on the whole sale, within the person's rights; a larger one only with a Manager's approval on the spot.

```
+----------------------------------------------+
| Discount on: Product name (line 2)           |
| ( ) Whole sale   (o) This line               |
|                                              |
| [ ৳ ] [ % ]     [ 500      ]                 |
| Price after discount   ৳12,000               |
| Your limit: 5%                               |
|                                              |
| Reason  [ Regular customer            v ]    |
|                                              |
| [ Cancel ]                    [ Apply ]      |
+----------------------------------------------+
```

| Control | Behaviour |
|---|---|
| Scope | Whole sale or the selected line. |
| Amount | In taka or in percent; the other is shown worked out. |
| Limit | The person's limit from settings, as a sentence. |
| Reason | Required. A short list from settings plus "Other" with a text. |
| Apply | Within the limit: applied at once. |

**Above the limit.** The dialog changes to "This needs a Manager's approval": a person with `pos.manage` signs in **in this dialog** with their own email, password and two-factor code; that sign-in approves this one discount on this one sale and does nothing else (it does not change who is signed in at the counter). Alternative when no Manager is near: **Hold and ask**, which holds the sale with the request on it.

**Below the shop's lowest price.** The server checks every discount against cost plus the shop's minimum margin. When it is too low, the dialog says only: "This price is below the shop's lowest price for this product." It never shows the cost, or how large a discount would be allowed. Whether an Owner may still approve it is the owner's decision; the recommended design is that nobody can at the counter.

**States.** A person without `pos.discount`: the dialog opens directly in the approval part. A wrong approval sign-in: the usual sign-in errors and lockout. Error and no connection: 0.4.

**Activity log.** `pos.discount.apply` (who, sale, line, amount, percent, reason), `pos.discount.approve` (who approved, for whom), `pos.discount.refuse` (below the lowest price or above the approver's own limit), `pos.discount.remove`.

**Bangla.** Discount → ছাড়. Reasons are settings texts with both languages.

---

## POS-05 · Payment

**Purpose.** Record how the customer paid, exactly for the sale's total, and complete the sale in one step.

**Who.** `pos.sell` inside an open shift (README §5, question 5). If the owner picks option b there, a Manager or Accounts signs in in a dialog as in POS-04 before Complete sale can be pressed, and the money is recorded in that person's name.

```
+--------------------------------------------------------------------------------------+
| <- Back to the sale                         Total to pay   ৳21,000                   |
+------------------------------------------+-------------------------------------------+
| How does the customer pay?               |  Cash                                     |
| [ Cash ] [ bKash ] [ Nagad ] [ Card ]    |  Amount received   [ ৳ 16,000 ]           |
|                                          |  [15,000] [15,500] [16,000] [20,000]      |
| Payments on this sale                    |  +---+---+---+                            |
|  Cash         ৳15,000              [x]   |  | 7 | 8 | 9 |                            |
|  bKash        ৳6,000  ref 9AB…     [x]   |  | 4 | 5 | 6 |                            |
|                                          |  | 1 | 2 | 3 |                            |
| Paid          ৳21,000                    |  | 0 | 00| < |                            |
| Still to pay       ৳0                    |  +---+---+---+                            |
|                                          |  Change to give back        ৳1,000        |
|                                          |                                           |
|                                          |  [ Add this payment ]                     |
|                                          |  [ Complete sale ]                        |
+------------------------------------------+-------------------------------------------+
```

**Ways to pay** (tiles; those switched on in POS-12, cash first):

| Tile | Fields | Rules |
|---|---|---|
| **Cash** (বাংলা: ক্যাশ) | Amount received; quick amounts (the exact amount and the next round notes); number pad. | "Change to give back" = received − what cash has to cover, shown large. Change is given only for cash. |
| **bKash**, **Nagad** | Amount; transaction id (required); sender's number, last 4 digits (optional). | Recorded by hand: staff look at the shop's own phone or statement and type what they see. A line under the fields says so: "Check the money on the shop's phone before you complete the sale." No request is sent to any gateway; the gateways are off and stay untouched. The amount cannot be more than what is still to pay. |
| **Card** | Amount; approval code from the card machine's slip (required); last 4 digits (optional). | The card machine is separate; nothing is sent to it. Never a field for a full card number. The amount cannot be more than what is still to pay. |

**Split.** "Add this payment" puts the entry into "Payments on this sale" and leaves "Still to pay" for the next way. A sale with one way to pay needs no "Add": the amount is filled with the total, and Complete sale is enough. An entry can be removed until the sale is completed.

**Complete sale** (accent, the only one on the screen). On only when "Still to pay" is ৳0. It sends **one request** with the sale's own id; the server writes the order (channel "Showroom POS", this location, this shift), takes the stock here, records the payment and its parts, the serial numbers, and the activity entry, all or nothing. Pressing twice, or again after a lost answer, sends the same id and cannot sell twice. Then POS-06.

**States.**
- *Refused by the server:* back to POS-02 with the lines marked (stock gone, price changed, serial refused). Nothing was recorded; the typed payments are kept.
- *Answer lost* (connection dropped after pressing): "We are checking whether the sale was saved." The screen asks the server with the same id when the connection is back and shows POS-06 or the unchanged payment screen. It never tells staff to enter the sale again.
- *Amount received lower than needed for cash alone:* allowed; it becomes a part payment and "Still to pay" shows the rest.
- *No way to pay switched on:* "No way to pay is set up. An Owner sets it in Settings → POS."
- Busy, error, no connection: 0.4. With no connection the tiles can be filled, Complete sale is off.

**Not on this screen:** pay later or on credit, a payment link, an advance for an order to be delivered (that is the phone-order path), points, vouchers, instalments.

**Data.** Total, the ways to pay that are on, what was entered. Nothing about the customer's earlier payments.

**Keyboard.** `1`–`4` choose a tile when the focus is in no field; digits go to the amount; `Enter` adds the payment, or completes the sale when nothing is left to pay; scanner-speed input is ignored and a scan's Enter never adds a payment or completes the sale (0.3); `Esc` goes back to the sale with everything kept.

**Activity log.** `pos.sale.complete` (order, counter, shift, total, each way to pay with its amount; the reference of a wallet or card payment masked to its last characters), written last in the same transaction.

**Bangla.** "Amount received" → গ্রাহক দিয়েছেন; "Change to give back" → গ্রাহক ফেরত পাবেন; "Still to pay" → আরও দিতে হবে (proposals). The number pad has Latin digits in both languages.

---

## POS-06 · Sale completed

**Purpose.** Confirm the sale, give the change, print the paper, start the next sale.

```
+----------------------------------------------------------+
|  (ok)  Sale completed · Order #10482                     |
|                                                          |
|  Total ৳21,000     Paid: Cash ৳15,000 · bKash ৳6,000     |
|  Change to give back   ৳1,000                            |
|                                                          |
|  [ Print receipt ]   [ A4 invoice ]   EN | বাংলা         |
|  Send the invoice by email  [ email            ] [Send]  |
|                                                          |
|  [ New sale ]                                            |
+----------------------------------------------------------+
```

| Control | Behaviour |
|---|---|
| Change to give back | Large, only when cash was more than needed. |
| Print receipt | Opens the browser's print for POS-R1. With "Print when a sale completes" on in POS-12 it opens by itself once. The drawer opens with the print when the printer is set up to do so; there is no drawer button in the first version. |
| A4 invoice | Opens the existing invoice PDF (POS-R2). |
| Paper language | EN or বাংলা for this print; starts with the counter's default from POS-12. |
| Send by email | Only when the customer has an email or one is typed; sends the invoice PDF. Optional in the first build; draw it as optional. |
| New sale | Focus is here. `Enter` starts the next sale with an empty cart. |

**States.** *Print cancelled or failed:* the sale is not touched; "Print again" stays available here and in POS-08. *Email failed:* a sentence next to the field. Loading: the order number appears first, the rest after.

**Activity log.** `pos.receipt.print` and `pos.invoice.print` for a **reprint** (the first print belongs to the sale); `pos.invoice.email`.

---

## POS-R1 · Paper: receipt on an 80 mm roll

**Purpose.** The customer's proof of purchase and of warranty.

**How it is made.** A print page drawn by the browser and sent through the printer's own driver, so Bangla and `৳` are printed in Hind Siliguri as on screen. One column, dark text on white, no colour, no photo, no background fill. The printable width depends on the printer; the design must still read well when it is a little narrower than the roll.

```
        [ shop logo, one colour ]
            Shop display name
      Showroom address, one or two lines
              Hotline number
        BIN / other legal ids (if set)
------------------------------------------
Receipt            Order #10482
27 Dec 2026, 14:32      Counter 1
Served by: Staff first name
Customer: Name · 01XXXXXXXXX   (if given)
------------------------------------------
Product name, model
 SKU-0001          2 x ৳4,500      ৳9,000
 S/N: ABC123, ABC124
 Warranty: 2 years
Product name
 SKU-0002          1 x ৳12,500    ৳12,500
 Discount                           -৳500
------------------------------------------
Subtotal                          ৳21,500
Discount                            -৳500
TOTAL                             ৳21,000
VAT (N%, included in prices)       ৳X,XXX   <- only when a rate is set
------------------------------------------
Cash                              ৳15,000
bKash  ref …7Q2                    ৳6,000
Amount received (Cash)            ৳16,000
Change                             ৳1,000
------------------------------------------
   Return and warranty text from settings
        Thank-you line from settings
      [ QR: order tracking page, optional ]
```

| Part | Source |
|---|---|
| Logo, name, address, hotline, legal ids | Business settings and the theme's logo. Only the ids that are filled in; an empty one is left off, not dashed (as on the invoice). |
| Order number | The order's display number: receipt, invoice and order have the same number. |
| Served by | The staff member's public name, as the shop already shows staff names; never an email. |
| Warranty line | The product's warranty text, in the paper's language, English when no Bangla exists. |
| Wallet or card reference | Last characters only. |
| Footer texts | POS-12, EN and বাংলা. The return sentence must say the same as the shop's policy page. |

**Variants to draw:** EN and বাংলা; with and without customer; with and without discount; with and without the VAT line; one way to pay and split; a long product name over two lines; the word **COPY** under the title on a reprint; a **return receipt** (title "Return", lines with minus amounts, "Refund approved by"; only with option b of README §5, question 12, also "Refund waiting for approval" with no amount paid out).

**Not on the receipt:** points earned, a referral code, a voucher, a newsletter or chat invitation, a cost price, the staff member's surname or email, the customer's address.

---

## POS-R2 · Paper: A4 invoice

The existing invoice (`apps/backend/src/lib/invoice/pdf.ts`), EN or বাংলা, opened from POS-06 and POS-08. No new design. What a counter sale needs on it, to be checked at build time rather than drawn: delivery method "Showroom" with no delivery address, the ways the sale was paid, serial numbers under each line, and the VAT line only when a rate is set.

---

## POS-07 · Held sales

**Purpose.** Put a sale aside while the customer decides or fetches money, and take it up again, on the same counter.

**Layout.** A drawer or a page with one list.

| Column | Notes |
|---|---|
| Label | What staff typed when holding; else the first product's name. |
| Customer | Name and phone, or "Walk-in customer". |
| Lines and total | "3 products · ৳21,000" at the price of the moment it was held. |
| Held by, at | Staff name and time; "2 h ago". |
| Waiting for approval | A badge when the sale holds a discount request (POS-04). A Manager opens it from here and approves or refuses. |
| Actions | **Resume** (loads it into POS-02; when the cart has lines, asks to hold those first), **Delete** (asks once; needs a reason). |

**Rules.** A held sale is a draft: it reserves **no stock** and keeps no price. On Resume it is priced and checked again, and changed lines are marked (POS-02, "Line changed"). Held sales of a shift must be resumed or deleted before the shift closes, or they are carried to the next shift of that counter and listed in the report (POS-11). A held sale older than a number of days from settings is deleted by the system and logged.

**States.** *Empty:* "No held sales." Loading, error, no connection (list is read only from what was loaded; Resume is off): 0.4.

**Data.** Held sales of this counter; with `pos.manage`, of every counter of the location.

**Activity log.** `pos.sale.hold`, `pos.sale.resume`, `pos.sale.held_delete` (with the reason; by the system when it is too old).

---

## POS-08 · Sales of this counter

**Purpose.** Find a completed sale to print it again or to start a return.

**Layout.** A page with a search row and a list; a sale opens in a side panel.

| Element | Notes |
|---|---|
| Search | Order number (typed, or scanned from a receipt when it carries a code), customer phone, serial number (after #380). |
| Filters | Today (default), this shift, a date range; way to pay; "with a return". |
| List row | Time, order number, customer or "Walk-in customer", total, ways to pay, staff, state badges: Completed, Part returned, Returned, Return waiting for approval. |
| Side panel | Lines with quantity, price, discount and serials; payments; who sold it; **Print receipt again**, **A4 invoice**, **Return or exchange** (opens POS-09). |

**Rules.** Staff with `pos.sell` see the sales of their own location's counters. Web and phone orders are not in this list; the search tells staff where they are ("This is a website order. Open it under Orders.").

**States.** *Empty today:* "No sales yet in this shift." *Nothing found:* "No sale found. Check the order number on the receipt." Loading, error, no connection (read only from what was loaded; print again works for a loaded sale, Return is off): 0.4.

**Activity log.** `pos.receipt.print` (reprint). Looking writes nothing.

---

## POS-09 · Return and exchange at the counter

**Purpose.** Take goods back at the counter, put them back into stock or aside, and give a replacement or a refund. **Nothing is taken back and no money is paid until a person with the refund right has approved it.**

**Who.** Find the sale, fill in the screen and ask: `pos.sell`. Approve, which creates and receives the return and completes the exchange or the refund: `refunds.create`, by default only the Owner. This is today's rule for every return and exchange (README §2.4). README §5, question 12 asks the owner whether a Manager may take goods back; with option b there, a Manager receives the goods and completes an exchange where no money goes back, and only money back waits for the Owner.

**Steps, as one screen with three parts.**

```
+--------------------------------------------------------------------------------------+
| Return · Order #10482 · 27 Dec 2026 · Customer name                                  |
+--------------------------------------------------------------------------------------+
| 1 What comes back                                                                    |
|  [x] Product name   bought 2   return [-] 1 [+]   S/N [ ABC123 v ]                   |
|      Reason [ Faulty on arrival v ]   Condition (o) Can be sold again  ( ) Faulty    |
|  [ ] Product name   bought 1                                                         |
+--------------------------------------------------------------------------------------+
| 2 What the customer gets                                                             |
|  (o) The same product again (replacement)     Here: 4                                |
|  ( ) Another product          [ search or scan ]                                     |
|  ( ) Money back                                                                      |
+--------------------------------------------------------------------------------------+
| 3 Money                                                                              |
|  Value coming back    ৳4,500      Value going out   ৳4,500      Difference   ৳0      |
|                                                                                      |
|  [ Cancel ]                                                  [ Ask for approval ]    |
+--------------------------------------------------------------------------------------+
```

| Part | Controls and rules |
|---|---|
| **Find the sale** | From POS-08, or by scanning the receipt or typing the order number or the customer's phone. A return without a found sale is not possible at the counter; the screen says to ask a Manager. |
| **1 What comes back** | Only lines of this sale, at most the quantity not yet returned. Reason: required, from the shop's list of return reasons. Condition: "Can be sold again" puts the piece back into this location's stock; "Faulty" does not, and it is kept aside for the supplier or the warranty. With #380: the serial of the returned piece is chosen or scanned and must belong to the sale. |
| Return period | When the sale is older than the shop's replacement period, a warning line: "Bought 12 days ago. The shop's period is 7 days." Staff with `pos.manage` may go on with a reason; others are told to ask a Manager. Faults after that are a warranty case, not a counter return; the screen says so. |
| **2 What the customer gets** | **Replacement** with the same product (needs stock here), **another product** (search or scan, same rules as POS-02), or **money back**. |
| **3 Money** | Value coming back (what the customer paid for these pieces, after the discount they had), value going out, difference. The button reads "Ask for approval" until the request is approved; for a signed-in person who holds `refunds.create` it reads "Approve", and no second sign-in is needed. After that, **customer pays more:** the button becomes "Take payment ৳2,000" and opens POS-05 for the difference. **Nothing to settle:** "Complete the exchange". **Money is owed to the customer** (money back, or a cheaper replacement): see below. |

**Approval, for every return and exchange.**
- The button reads **"Ask for approval"**. It saves a request with the lines, the reasons, what the customer gets and the amount; **no goods are received, no stock changes, no money is paid and the drawer does not open.** The sale shows "Return waiting for approval", and the customer keeps the goods until then.
- A person with `refunds.create` approves it either **here**, by their own sign-in in an approval dialog as in POS-04, or later from their own admin (the existing return and refund paths with all their rules). One approval covers the goods and the amount shown. Then the goods are received and the customer gets a return receipt. When money is owed, only then the screen shows **"Pay ৳4,500 from the drawer"** (for a sale paid in cash) or "Send ৳4,500 by bKash by hand and enter the reference" (for a wallet or card payment, sent by a person; nothing is sent by the system). Staff confirm with the amount actually given.
- A refund is never more than what was paid for the returned pieces. It is refused while the order has an open change or is cancelled, as everywhere else in the shop.
- There is **no** store credit, voucher or points as a way to give the value back.

**States.** *Everything on the sale already returned:* "This sale has been returned in full." *No stock for the replacement:* the first choice is off with "Not in stock here"; the others stay. *Approval refused:* the request closes with the approver's reason; nothing was received or paid. *Return waiting:* the screen can be left; the request is found again from POS-08 and in the shift report. Busy, error, no connection (no return can be started or completed): 0.4.

**Data.** The sale, its lines and payments, what was returned before, stock here for replacements.

**Stock.** Receiving the goods, the stock change, the return record and the activity entry are one transaction, as for a sale.

**Activity log.** `pos.return.request`, `pos.return.approve` / `pos.return.refuse` (who), `pos.return.receive` (lines, reasons, condition, serials), `pos.exchange.complete`, `pos.refund.pay` (way, amount, reference), `pos.return.late_override` (with the reason).

**Bangla.** Return → রিটার্ন, refund → রিফান্ড (glossary), exchange → এক্সচেঞ্জ (proposal). "Return waiting for approval" → রিটার্ন অনুমোদনের অপেক্ষায় (proposal).

---

## POS-10 · Cash in and cash out of the drawer (dialog)

**Purpose.** Record cash that enters or leaves the drawer without a sale (change money brought in, cash taken to the bank or the safe, a small expense), so that the end-of-day count can match.

**Who.** `pos.manage`. Others see the entry greyed out with "Ask a Manager".

| Control | Behaviour |
|---|---|
| Direction | Cash in or Cash out. |
| Amount | Whole taka, above 0. Cash out cannot be more than the cash the shift should hold. |
| Reason | Required: a short list from settings (Change money, To the bank, To the safe, Expense, Other) and a note. |
| Save | Adds the entry to the shift. An entry cannot be edited; a wrong one is corrected by an opposite entry with a note. |

Below the form: the list of this shift's cash entries with time, person, direction, amount, reason.

**States.** Empty list: "No cash in or out in this shift." Error and no connection (cannot be saved): 0.4.

**Activity log.** `pos.cash.in`, `pos.cash.out`.

---

## POS-11 · Close shift and the end-of-day cash report

**Purpose.** Count the drawer, compare it with what the sales say, explain a difference, and close. The same figures, per day and per showroom, are the report that #406 asks for: its totals must match the POS orders.

**Who.** The person who opened the shift, with `pos.sell`. Closing another person's shift: `pos.manage`. Reading other people's shifts and the day report: `payments.mark_paid` (Owner, Manager, Accounts).

```
+--------------------------------------------------------------------------------------+
| Close shift · Counter 1 · opened 10:02 by Staff name                                 |
+------------------------------------------+-------------------------------------------+
| Sales                                    | Count the cash in the drawer              |
|  Sales                 18     ৳2,40,500  |  (o) Total only   ( ) By note             |
|  Returns                1       -৳4,500  |  [ ৳ 96,000          ]                    |
|  Discounts given                -৳2,300  |                                           |
|                                          |  Should be          ৳96,500               |
| By way to pay                            |  Counted            ৳96,000               |
|  Cash                          ৳95,000   |  Difference           -৳500               |
|  bKash                       ৳1,02,000   |  Reason [ required when not 0         ]   |
|  Nagad                         ৳18,500   |                                           |
|  Card                          ৳25,000   |  Cash left in the drawer for the          |
|                                          |  next shift        [ ৳ 5,000 ]            |
| Cash in the drawer                       |  Cash taken out now     ৳91,000           |
|  Opening cash                   ৳5,000   |                                           |
|  + Cash sales                  ৳95,000   |  bKash, Nagad and card: I checked them    |
|  - Cash refunds                -৳4,500   |  against the phone and the machine [ ]    |
|  + Cash in                      ৳1,000   |                                           |
|  - Cash out                         ৳0   |  [ Print report ]      [ Close shift ]    |
|  = Should be                   ৳96,500   |                                           |
+------------------------------------------+-------------------------------------------+
| Open points: 1 held sale · 1 return waiting for approval                    [ View ] |
+--------------------------------------------------------------------------------------+
```

| Part | Notes |
|---|---|
| Sales, by way to pay | Read only, from the orders of this shift. Each row opens the list of those sales (POS-08, filtered). |
| Should be | Opening cash + cash sales − cash refunds paid + cash in − cash out. |
| Count | One total, or by note with a row per note value and a count field; the total is worked out. **Blind count (setting, recommended on):** until the count is entered, everything that gives the answer away is hidden, so the count is honest: on the right "Should be" and "Difference"; on the left the whole "Cash in the drawer" block ("Should be" and its parts), the Cash row under "By way to pay" and the Sales total. Print report is off until then. Draw both. |
| Difference | Counted − should be, with the status colours for short and over and always the sign and a word ("Short ৳500", "Over ৳200"). A reason is required when it is not 0. A difference above a limit from settings needs a `pos.manage` approval in the dialog. |
| Cash left for the next shift | Becomes the next opening suggestion in POS-01; the rest is "Cash taken out now". |
| Wallets and card | No count; one tick that staff compared the totals with the shop's phone and the card machine's day slip. A note field for a difference. |
| Open points | Held sales (carried to the next shift) and returns waiting for approval (stay open, they do not block closing). Closing is blocked only by a sale that is still being checked after a lost answer (POS-05). |
| Print report | The shift report on the 80 mm roll or A4: the same figures, the counter, the people, opening and closing time, signature lines for the cashier and the Manager. |
| Close shift | Asks once. After it the counter is free and the screen returns to POS-01. A closed shift cannot be opened again; a correction is a note by a Manager on the closed shift, logged. |

**Day report (same frame, read only).** For `payments.mark_paid` (Owner, Manager, Accounts): a date and showroom chooser, every shift of the day as a row (counter, person, sales, difference), and the day's totals by way to pay. Export as CSV. This is the "daily cash / bKash / card summary per showroom" of #406.

**States.** *No sales in the shift:* the figures are 0 and the shift can be closed. *Shift left open overnight:* a warning line "This shift was opened yesterday" in POS-01 and here; it closes as usual. Loading: figures as skeleton rows, Close off. Error, no connection (cannot be closed): 0.4.

**Data.** Never a cost or a margin. Sales staff see their own shift only.

**Activity log.** `pos.shift.close` (should be, counted, difference, reason, left in the drawer, taken out, the tick for wallets and card), `pos.shift.close_for_other`, `pos.shift.difference_approve`, `pos.shift.note`, `pos.report.export`.

**Bangla.** "Should be" → ক্যাশ থাকার কথা, "Counted" → গুনে পাওয়া ক্যাশ, "Short / Over" → কম / বেশি (proposals).

---

## POS-12 · POS settings

**Purpose.** What an Owner sets once. A page under Settings in the admin, not inside the POS. Draw it in the pattern of the other settings pages.

**Who.** Read: `settings.view`. Change: `settings.edit` (Owner).

| Card | Fields |
|---|---|
| **Showroom POS** | On or off for this shop (the feature flag of the installation shows the card at all). The sales channel "Showroom POS", read only, with its state: "linked to 1 location". |
| **Counters** | A list: name (EN and বাংলা), stock location, active or not; add, rename, switch off. A counter with an open shift cannot be switched off. |
| **Ways to pay** | Cash (always on), bKash, Nagad, Card: each on or off, and its order on the payment screen. A line of help: "These only name how the customer paid. They do not connect to a gateway." |
| **Discounts** | Limit in percent for staff with the discount right; the list of reasons (EN and বাংলা). The shop's minimum margin is shown as a link to where it is set, not repeated. |
| **Receipt** | Default paper language per counter; print when a sale completes (on or off); footer texts: return and warranty sentence, thank-you line (EN and বাংলা); show the tracking QR (on or off). A preview of POS-R1 beside the fields. |
| **Shift** | Blind count on or off; difference limit that needs approval; cash reasons for POS-10; days after which a held sale is deleted. |

**States.** Empty counters list: "No counter yet. Add the first one." Saving, saved, error per card. A change is live for the next sale; open shifts keep working.

**Activity log.** `settings.pos.update` with before and after per field; `pos.counter.create` / `update` / `disable`.

**Not here:** a VAT rate (it has one place, Business settings, and none is set until the lead confirms it), printer or drawer drivers (they belong to the computer), gateway keys.

---

## Flow

```mermaid
flowchart TD
  A[Admin sign-in] --> B[POS-01 Open shift]
  B --> C[POS-02 Sale]
  C -->|F4| D[POS-03 Customer]
  D --> C
  C -->|F6| E[POS-04 Discount and approval]
  E --> C
  C -->|F8 Hold| F[POS-07 Held sales]
  F -->|Resume| C
  C -->|F9 Pay| G[POS-05 Payment]
  G -->|refused: stock, price, serial| C
  G -->|Complete sale| H[POS-06 Sale completed]
  H --> R1[POS-R1 Receipt 80 mm]
  H --> R2[POS-R2 A4 invoice]
  H -->|New sale| C
  C --> I[POS-08 Sales of this counter]
  I --> J[POS-09 Return and exchange]
  J --> K{Approved by a person with the refund right?}
  K -->|yes, customer pays more| G
  K -->|yes, nothing to settle| P[Exchange completed]
  K -->|yes, money owed| L[Pay from the drawer or send by hand, recorded]
  K -->|not yet| M[Return waiting for approval]
  C --> N[POS-10 Cash in and out]
  C --> O[POS-11 Close shift and report]
  O --> B
```

## Checklist for the designer

1. Frames POS-01 to POS-12 and the two papers, each at 1440, 1280 and tablet landscape; POS-02 and POS-05 also in tablet portrait.
2. For every frame: the default state plus empty, loading, error and no connection (0.4); the refusal for a missing right where the spec names one.
3. EN and বাংলা for POS-02, POS-05, POS-06, POS-09, POS-11 and both papers at least; Latin digits and `৳` as in 0.6.
4. Both clients' palettes on POS-02 and POS-05.
5. The variants named in the specs: VAT line on and off; serial numbers before and after #380; one way to pay and split; blind count on and off; return receipt; reprint marked COPY.
6. Colours, type, spacing and radius from the design system's variables only; new components (number pad, payment tile, cart line, shift badge, connection banner) are added to the admin's component page, not drawn loose.
7. Nothing from README §4's dropped list: no points, vouchers, referral, newsletter, chat or dealer prices, on any frame or paper.
8. Invented sample data only: the repository and its issues are public.
