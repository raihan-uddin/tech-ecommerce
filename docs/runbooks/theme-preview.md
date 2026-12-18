# Theme preview: a preview link or the preview bar

Use it when staff ask about **Admin → Settings → Theme & layout → Preview draft**, a preview link that does not open, or a shop that keeps showing the "Preview of an unpublished theme" bar. Background: issue 358, `docs/architecture/modules-and-apis.md` §1.9.

**How it works:**

1. **Preview draft** makes a link that works for **60 seconds**.
2. Opening it exchanges it, once, for a **30-minute preview session**. The session lives only in an HttpOnly cookie in that browser.
3. That browser then shows the **saved** draft with the preview bar. **Exit preview** ends the session.
4. Every other visitor sees the live shop. Preview pages are never cached and never indexed.
5. A draft that switches the **Package Builder** on opens the builder for the previewing browser only: its pages, prices, PDF quote and Add to cart (issue 1423). Shoppers still get a 404 until it is published.
6. The **browser tab icon and app icons** (square mark) are not previewed: they change only when the theme is published, because browsers keep icons in their own cache.

## A leaked link

**What it shows:** a copied preview link (chat, screenshot, browser history, a log) shows only the **draft look**: colours, hero version, feature switches and logos, and the Package Builder when the draft switches it on. It gives no admin access, no customer or order data and no way to change anything.

**How long it works:** the link is dead **60 seconds** after it was made. A session that someone started with it before then lasts at most 30 minutes.

**Ending it sooner:**

- Change the staff member's role so it has neither theme.view nor theme.edit, or switch the account off. Every link and session of that person stops working at once, because access is checked on every page.
- Rotating `COOKIE_SECRET` (`rotate-secrets.md`) also ends every preview. It ends other signed tokens too, so do it only for a real secret leak.

## The link does not open

- **"This preview link has expired or is not valid":** the link is over a minute old, or the person's role lost theme access. Click **Preview draft** again.
- **404 on the shop for `/api/theme-preview`:** Caddy was not reloaded after the release that added the preview. Reload it: `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.
- **503 "Theme preview is not set up":** `COOKIE_SECRET` or `STOREFRONT_URL` is missing from the backend env file.
- **The preview shows the live look on some pages:** Cloudflare served its own copy of that page. The "Shop pages" cache rule must skip requests with the `tn_theme_preview` cookie (`and not http.cookie contains "tn_theme_preview"`). Customers are not affected.

## The bar does not go away

Click **Exit preview**. Otherwise the session ends by itself after 30 minutes. Clearing the site's cookies also ends it.
