# 11. The admin menu: what each entry is for and who sees it (মেনু ও রোল)

[এই পেজটি বাংলায় পড়ুন](bn/11-menu-by-role.md)

Every entry of the admin menu, what it is for, and which roles see it. Use it when you choose a role for a new staff member, or when someone asks "why can't I see that page?".

- The menu shows a staff member only the entries their role can open. The rest are hidden, so nobody is offered a page that can only say "no access".
- **Hiding is not the lock.** The server checks every request against the role. A person who types the address of a hidden page gets the page frame and a "no access" answer, never the data.
- Seeing an entry does not mean being able to change things on it. Many roles can look and not edit. What each role can and cannot do is shown in **Settings → Roles & staff** when you pick a role.
- The table lists the ten roles that come with the shop. The Owner can also make new roles in **Settings → Roles & staff** ([chapter 9](09-settings-roles.md)). They are not in the table: a person with such a role sees the entries that its permissions open.
- **Developer / our support** is our support account. It works only while you give it support access (**Settings → Roles & staff**), for a set time.

This chapter is checked by an automatic test against the menu rules in the code (`apps/backend/src/lib/rbac/menu.ts`). If the menu, a permission or a default role changes, the test fails until the tables below are updated, so this chapter cannot go out of date.

The roles: Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Writer, Support (read-only), Developer / our support. "All roles" means all ten.

## Orders

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Orders | `/orders` | Every order: open one to call the customer, pack, ship, mark paid or delivered. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Support (read-only), Developer / our support |
| Order queue | `/order-queue` | Today's work list: new orders to call, pack and hand to the courier, with invoice printing. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Support (read-only), Developer / our support |
| Cash on delivery | `/cash-on-delivery` | Delivered parcels whose cash is not recorded yet, by courier or person; record the cash of several orders at once. | Owner, Manager, Accounts |
| Shipments | `/shipments` | Every parcel and where it is: waiting for a courier, on the way, on hold, delivered or coming back, and the cash couriers still collect. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Support (read-only), Developer / our support |
| Draft Orders | `/draft-orders` | Start an order for a phone or showroom customer before it is confirmed. | Owner, Manager, Order manager, Sales / Showroom, Accounts, Support (read-only), Developer / our support |

## Products and catalogue

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Products | `/products` | Add and edit products, variants, prices and photos. | All roles |
| Products overview | `/products-overview` | One list of all products with stock, missing texts, missing photos and products to check. | All roles |
| Spec attributes | `/attributes` | The specification fields (resolution, lens, channels) products can be filled in with and filtered by. | All roles |
| Brands | `/brands` | Brand names, logos and brand pages. | All roles |
| Collections | `/collections` | Hand-picked groups of products. | All roles |
| Categories | `/categories` | The category tree customers browse. | All roles |
| Comparisons | `/comparisons` | Side-by-side comparison pages for two products. | All roles |
| Media library | `/media` | Every uploaded photo and file, to reuse or replace. | All roles |

## Stock

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Inventory | `/inventory` | Stock items and how many are at each location. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Support (read-only), Developer / our support |
| Stock by location | `/stock-by-location` | One table of products against showrooms and warehouses; change a quantity in place. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Support (read-only), Developer / our support |
| Stock count | `/stock-count` | Upload a counted stock sheet and apply the differences. | Owner, Manager, Warehouse / Stock, Developer / our support |
| Reservations | `/reservations` | Units held for orders that are not shipped yet. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Support (read-only), Developer / our support |

## Customers and demand

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Customers | `/customers` | Find a customer by name, phone or email; see their orders and addresses. | Owner, Manager, Order manager, Sales / Showroom, Accounts, Support (read-only), Developer / our support |
| Customer Groups | `/customer-groups` | Groups of customers, for example dealers. | Owner, Manager, Order manager, Sales / Showroom, Accounts, Support (read-only), Developer / our support |
| Demand | `/demand` | "Notify me" alerts, product requests, contact messages, installation requests and quotations. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Content & SEO, Support (read-only), Developer / our support |
| Reviews & questions | `/reviews` | Approve reviews and answer customers' product questions. | Owner, Manager, Sales / Showroom, Content & SEO, Developer / our support |

## Offers and prices

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Promotions | `/promotions` | Coupon codes and automatic discounts. | Owner |
| Campaigns | `/campaigns` | Dates and budgets that promotions run under. | Owner |
| Price Lists | `/price-lists` | Special prices for a period or a group; flash deals are made here. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Support (read-only), Developer / our support |

## Shop pages and search

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Home banners | `/home-banners` | The pictures and links on the home page. | Owner, Manager, Content & SEO, Writer, Support (read-only), Developer / our support |
| Campaign pages | `/campaign-pages` | Sale and campaign landing pages and the offers page. | Owner, Manager, Accounts, Content & SEO, Writer, Support (read-only), Developer / our support |
| Shop by need | `/shop-by-need` | The "shop by need" tiles on the home page. | Owner, Manager, Content & SEO, Writer, Support (read-only), Developer / our support |
| Builder rules | `/builder-rules` | Rules and installation prices of the CCTV package builder, and the locks and door parts of the Security builder. | Owner, Manager, Accounts, Developer / our support |
| Redirects | `/redirects` | Send an old web address to a new one. | Owner, Manager, Content & SEO, Writer, Support (read-only), Developer / our support |
| SEO Center | `/seo` | Search engine checks: pages hidden from search, missing texts, sitemaps. | Owner, Manager, Content & SEO, Writer, Support (read-only), Developer / our support |

## Settings

| Menu entry | Address | What it is for | Who sees it |
|---|---|---|---|
| Store | `/settings/store` | Shop name, default currency and sales channel. | Owner, Manager, Accounts, Developer / our support |
| Business & legal | `/settings/business` | Shop address, phones, VAT, free delivery, payment and courier settings, integrations. | Owner, Manager, Accounts, Content & SEO, Developer / our support |
| Notifications | `/settings/notifications` | The texts of emails and messages the shop sends. | Owner, Manager, Accounts, Developer / our support |
| Theme & layout | `/settings/theme` | Colours and home page layout of the shop. | Owner, Manager, Content & SEO, Support (read-only), Developer / our support |
| Roles & staff | `/settings/staff-roles` | Invite staff, give each one a role, switch an account off. | Owner, Manager |
| Users | `/settings/users` | Medusa's own list of staff accounts and pending invites. | Owner, Manager |
| Activity log | `/settings/activity-log` | Who changed what, and when. | Owner, Manager, Accounts, Developer / our support |
| Sign-in log | `/settings/sign-in-log` | Who signed in to the admin, and who tried. | Owner |
| System status | `/settings/system-status` | Whether the parts of the shop are working, how many emails wait to be sent, how many could not be sent, and how many private files still wait to be deleted. | Owner, Manager, Accounts, Developer / our support |
| Tax Regions | `/settings/tax-regions` | Medusa's tax page. VAT is set in Business & legal. | Owner, Manager, Accounts, Developer / our support |
| Return Reasons | `/settings/return-reasons` | The reasons staff pick when a product comes back. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Support (read-only), Developer / our support |
| Refund Reasons | `/settings/refund-reasons` | The reasons staff pick when money is given back. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Support (read-only), Developer / our support |
| Sales Channels | `/settings/sales-channels` | Where products are sold (the web shop). | All roles |
| Product Types | `/settings/product-types` | Types used to group products. | All roles |
| Product Tags | `/settings/product-tags` | Tags used to group products. | All roles |
| Locations & Shipping | `/settings/locations` | Showrooms and warehouses, and the delivery options and charges of each. | Owner, Manager, Order manager, Sales / Showroom, Warehouse / Stock, Accounts, Content & SEO, Support (read-only), Developer / our support |
| Publishable API Keys | `/settings/publishable-api-keys` | The key the shop website uses. Technical. | Owner |
| Secret API Keys | `/settings/secret-api-keys` | Keys for other systems. Technical. | Owner |
| Workflows | `/settings/workflows` | A technical log of background jobs. | Owner |
| Translations | `/settings/translations` | Medusa's translation page for product texts. | All roles |

## Always in the menu

These entries are not hidden for any role. Each staff member can open them; what they can change there still depends on the role.

- **Search** and the notification bell at the top.
- **Settings → Profile:** your own name and language.
- **Settings → Regions:** the country and currency the shop sells in. Only roles with the settings permission can change it.

A role that cannot open **Settings → Store** is taken to the first settings page it can open (Business & legal, Roles & staff or Activity log), or to Profile.

## Never in the menu

- **Announcements** (`/settings/announcements`) belongs to Medusa's hosted service and does nothing here, so it is hidden for everyone.

## Pages of an entry

An entry opens a list. The pages behind it (one order, one product, one customer) follow the same role rules, and some cards on them appear only for some roles:

- **Cost price and margin** on a product variant: only roles with *View cost prices and margins* (Owner, Manager, Accounts, Developer / our support). Sales / Showroom sees selling prices, never cost.
- **History** cards (who changed this order, product or stock): only roles that can open the Activity log.
- **Personal data** on a customer (export, erase): Owner only.
