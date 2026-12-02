# Arvex Technologies: ERP database analysis

- **Source:** local MySQL database `arvex` (the same Yii ERP as TMEBD's), analysed on 2 Dec 2026.
- **Data period:** first sale 31 Aug 2026, last sale 2 Dec 2026, so about 3 months of trading.

## 1. What the data says Arvex is

Arvex is a young **B2B wholesaler and importer** of CCTV supplies, not a retail shop:
- It buys hard disks locally and **imports generic CCTV accessories in bulk**.
- It sells mainly to TMEBD and to CCTV dealers across Bangladesh.

| | |
|---|---|
| Sales | 281 orders · ৳31.5 lakh · average ৳11,218 per order |
| Monthly | Sep ৳11.5 L · Oct ৳8.6 L · Nov ৳9.4 L (125 orders) |
| Buyers | 76 different customers |
| Biggest customer | **The Mihan Engineer’s (TMEBD)**: 150 orders, ৳12.3 lakh (39% of revenue) |
| Other buyers | CCTV dealers and shops in Mirpur, Elephant Road, Badda, Bogura, Comilla, Brahmanbaria, Chandpur, Rajbari, Chattogram |
| Products actually traded | **35** (of 1,618 in the product table) |
| Gross margin | 5.4% overall |

## 2. What it sells

| Category | Revenue | Notes |
|---|---|---|
| Hard disks (Toshiba 1/2/4/6 TB, WD 4/10 TB, 500 GB) | ≈ ৳16.6 lakh (53%) | Bought locally at a 2–5% margin |
| CCTV accessories (adapters, baluns, power supplies, racks, junction boxes, KVM/HDMI extenders) | ≈ ৳6.7 lakh | Mostly the import |
| Cameras (EZVIZ H6C ×201, Imou Ranger 2 Pro ×49, a few Hikvision) | ≈ ৳6.3 lakh | Wi-Fi cameras bought locally |
| Other | small | 1 monitor, KVM, 1 service charge |

Top products by revenue:
1. Toshiba 1 TB: ৳5.4 L
2. Toshiba 4 TB: ৳5.2 L
3. Toshiba S300 2 TB: ৳3.8 L
4. EZVIZ H6C: ৳3.4 L
5. Box adapter: ৳3.1 L
6. 500 GB HDD: ৳2.1 L
7. Video balun: ৳1.4 L
8. 2U server rack: ৳1.2 L

## 3. The foreign import

**PO261100001 · SHA Global · 2 Nov 2026 · ৳17.88 lakh.** This is Arvex's biggest purchase by far: one bulk shipment of generic CCTV accessories.

| Product | Imported | Sold so far | On hand | Unit cost | Sell price | Margin |
|---|---|---|---|---|---|---|
| 2KV 8MP black video balun | 10,000 | 740 | 9,260 | ৳65 | ৳85 | 31% |
| 2U server rack for CCTV | 500 | 69 | 431 | ৳1,550 | ৳1,800 | 16% |
| Camera junction box (plastic) | 500 | 321 | 179 | ৳67 | ৳130 | 94% |
| DVR adapter 12V 3A | 300 | 39 | 261 | ৳140 | ৳300 | 114% |
| DVR adapter 12V 5A | 300 | 35 | 265 | ৳200 | ৳290 | 45% |
| 8CH CCTV switching power supply | 120 | 31 | 89 | ৳560 | ৳950 | 70% |
| 4CH CCTV switching power supply | 120 | 17 | 103 | ৳425 | ৳650 | 53% |
| 16CH CCTV switching power supply | 20 | 8 | 12 | ৳790 | ৳1,550 | 96% |
| HDMI 60 m extender with KVM | 30 | 8 | 22 | ৳1,350 | ৳2,200 | 63% |
| HDMI 120 m KVM extender | 10 | 6 | 4 | ৳2,550 | ৳3,550 | 39% |
| 200 m HDMI KVM extender | 10 | 1 | 9 | ৳2,750 | ৳5,300 | 93% |

- **Imported products earn a 24.6% gross margin. Locally bought ones earn 3.1%.**
- About **৳20.2 lakh** of imported stock is left (at sell price; ৳15.4 lakh at cost). That's 83% of all Arvex stock value.
- **Slow sell-through:** at about one month of sales, 7% of the baluns and 14% of the racks have sold. At this rate the baluns last about a year, and the racks about 6 months.

## 4. Data problems to fix before building a store on it

1. **Catalogue copied from TMEBD:**
   - 1,198 of 1,212 Arvex products have exactly the same names as TMEBD products.
   - Only 35 are actually bought or sold by Arvex.
   - The store should show Arvex's real range, not TMEBD's catalogue.
2. **Customer list copied from TMEBD:** 1,222 of 1,247 Arvex customer records are identical to TMEBD's. Decide whether the two companies may share customer data. If not, separate it.
3. **Suppliers are stored in the customers table:** all 26 purchase orders point to `customers`, not `suppliers`.
4. **No import costing:**
   - `landed_cost` is empty on every purchase line.
   - There's no country of origin, and no freight, duty or C&F cost.
   - So the margins above are against the invoice price, and the true import margin is lower.
5. **Generic, unbranded names** ("2KV 8MP BLACK VIDEO BALUN", "2U SERVER RACK FOR CCTV"):
   - These need a proper product name, brand (Arvex's own label?), specs and **own photos**.
   - No manufacturer website will have them.
6. **Wrong categories and typos:**
   - Toshiba HDDs are filed under "Computer Accessories".
   - EZVIZ H6C is filed under "CCTV".
   - "VIDEO BALLOON" should be "video balun"; "RENGER 2PRO" should be "Imou Ranger 2 Pro".
   - Duplicate adapters exist ("CCD box adapter" vs "Box adapter 298").

## 5. What this means for the Arvex website

**Confirmed by the owner (2 Dec 2026): Arvex sells both wholesale to dealers and retail.** The site is one store with two modes. Retail customers see retail prices and the normal shop. Approved dealers sign in and see dealer prices plus the wholesale tools below:
- **Dealer accounts:**
  - dealer login and approval
  - **dealer price tiers** (retail / dealer / bulk)
  - minimum order quantities, carton and pack sizes (e.g. baluns per 100)
- **Wholesale buying tools:**
  - **quick bulk order** by model number
  - quotation and PO upload
  - credit and due tracking (the ERP already has total_due)
- **Home page:**
  - lead with the high-margin imported range: power supplies, baluns, racks, junction boxes, KVM extenders
  - then hard disks and Wi-Fi cameras
- **Stock and delivery:**
  - **stock on hand shown in quantities** (dealers plan by stock)
  - courier or cover-van delivery to other districts (the ERP has "Cover Van" and "By Road")
- **Clearing the import:**
  - **"Arvex Import" own-label product pages** with spec sheets and our own photos, to build a brand for the generic import
  - bulk-price promotions to move the slow import stock (9,260 baluns, 431 racks)

## 6. Open questions for the owner

1. ~~Wholesale or retail?~~ Both: dealer wholesale **and** retail (confirmed).
2. Who is SHA Global (import agent, or the overseas supplier itself), and which country do the goods come from?
3. Should the generic imports be sold under an **Arvex brand**?
4. Are dealer prices different from the `sell_price` in the ERP?
5. May Arvex and TMEBD share customer data, or should they be separated?
