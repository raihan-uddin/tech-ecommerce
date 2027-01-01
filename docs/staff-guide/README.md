# Staff guide: running the shop in the admin

Issue #103. For the owner, the manager and the showroom staff. It tells you how to do each daily job in the admin, in the order a normal week needs them. It is not a list of every button. If a screen does not match this guide, tell us: the admin changes with each release, and this guide is kept up to date from the project notes.

**Status:** written from the project notes, not yet checked step by step on the live server. The pictures come from a local test shop with made-up data. The Bangla pages (বাংলা) are in the folder `bn`; the chapters that have one link to it at the top.

`{ADMIN}` below means your admin address (for example `https://admin.<your domain>`). `{SHOP}` is your shop address, and `{PANEL}` the address of the new admin ([chapter 13](13-new-admin.md), for example `https://panel.<your domain>`).

## Chapters

| No. | Chapter | When you need it |
|---|---|---|
| 0 | [Before you start: sign in, roles, rules](00-start.md) (শুরু করার আগে) | Your first day |
| 1 | [Daily orders](01-orders.md) (প্রতিদিনের অর্ডার) | Every day |
| 2 | [The stock routine](02-stock.md) (স্টক) | Every day, and at every count |
| 3 | [Adding and editing products](03-products.md) (পণ্য) | When prices, photos or texts change |
| 4 | [Categories, brands and redirects](04-categories-redirects.md) (ক্যাটাগরি) | When the menu or addresses change |
| 5 | [Flash deals](05-flash-deals.md) (ফ্ল্যাশ ডিল) | When you run a short sale |
| 6 | [Coupons](06-coupons.md) (কুপন) | When you give a discount code |
| 7 | [Reviews, questions and demand](07-reviews-demand.md) (রিভিউ ও প্রশ্ন) | Every day or two |
| 8 | [Customers and privacy requests](08-customers-privacy.md) (গ্রাহক ও গোপনীয়তা) | When a customer asks |
| 9 | [Settings and staff roles](09-settings-roles.md) (সেটিংস ও রোল) | Owner and manager |
| 10 | [What not to do](10-dont.md) (যা করবেন না) | Read once, read again after a month |
| 11 | [The admin menu: what each entry is for and who sees it](11-menu-by-role.md) (মেনু ও রোল) | When you pick a role for someone, or a page is missing from their menu |
| 12 | [Home page, campaign pages and Google](12-home-google.md) (হোম পেজ, ক্যাম্পেইন ও Google) | When you change the home page, or once a week for Google |
| 13 | [The new admin (panel)](13-new-admin.md) | When you take part in the trial of the new admin |

## Training

Two sessions, recorded:

1. **Owner and manager:** chapters 0, 1, 2, 3, 5, 6, 9 and 10, then the owner's own test order from start to finish.
2. **Showroom staff:** chapters 0, 1, 2, 7 and 10, then a test order each, done alone.

Each trained person must do the steps of their own role alone on a test order before the session counts as done (who does what is in [chapter 1](01-orders.md)):

- **Sales / Showroom:** find the order, save the result of the call, write a note, cancel a second test order, switch on **Ready for pickup at the showroom**.
- **Order manager, Warehouse / Stock:** pack, enter the courier or **Own delivery**, mark as delivered, mark a pickup order as picked up.
- **Manager, Accounts:** record the money with **Cash received** and **Payment received**.

## When something is wrong

1. Is the shop open for customers? Open `{SHOP}`. If not, call the person who looks after the server (the runbook is `docs/runbooks/incident.md`).
2. Is only one thing wrong (a price, a photo, a text)? Fix it in the admin using the chapter for it.
3. Not sure? Do not guess on the live shop. Write down what you see, take a screenshot, and ask.
