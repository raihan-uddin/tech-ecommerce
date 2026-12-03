import json, sys
sys.path.insert(0, '.')
from gen_C_launch import LAUNCH
from gen_C_p4 import P4E
epics = LAUNCH + P4E
left = [
 "B13 Payment gateways (admin settings, EMI add-on switch, COD rules incl. partial advance and OTP threshold, refunds via providers): area D",
 "B14 Shipments & courier APIs (booking, labels, webhooks, status mapping, auto-pick rule, COD reconciliation, courier performance, delivery zones/fees from A16): area D. C-11/C-22 only expose buttons and status mapping hooks",
 "B15 Package Builder rules (storage calc, recorder matching, cable/PoE estimate, guards, ready-made packages, builder insights) and A12 PC Builder rules: area D. C-10 takes only the 'Installation prices' tab data + API as the brief assigns installation bands to C; D's B15 screen should reuse C-10's API",
 "B07 Apps & integrations hub, webhooks/API, Daraz, Tally/QuickBooks, WhatsApp, SMS gateway, Meta, Merchant Center, live chat, Zapier: area D (POS and barcode printer cards are referenced by C-24/C-26)",
 "A09 SEO center (title templates, issues, redirects, sitemaps, IndexNow, AI bot switches, Search Console/Merchant/Bing/Business Profile connections): area D. C-03 product SEO widget and C-04 filter pages call D's redirect and sitemap APIs",
 "A20 Pages, blog, guides, authors and menus (mega menu editor): area D (Payload)",
 "A07 promo banners and home content sections at launch (if edited in Payload before C-35 exists): area D; layout preset switch is C-14",
 "Storefront Notify me button, Request this product modal (S-03), account alerts page (F-31), stock-state UI (S-01/S-02), similar-in-stock: area B. C-06 drafted a single `demand` module; B should consume it rather than create a second one",
 "Reviews & Q&A module, storefront review/Q&A UI and verified-buyer logic: area B; C-07 is only the admin moderation UI",
 "Brand module: drafted in C-03 (backend + admin). Area B brand pages and area A import (brand parsed from model_name) should consume it, not duplicate it",
 "Cost price import from ERP into C-03's `variant_cost` module and 12-month sales history for the Demand 'Sold (12 m)' column: area A import",
 "Phone-unique accounts, social login flows (F-22d), OTP later: area B; C-15 only stores the A18 settings",
 "Hero A/B/C, login A/B/C, header styles, home sections as components: area B; C-14 wires the switches and loads only the selected one",
 "packages/tokens generation from Figma Theme Colors (10 modes) + Appearance: area A; C-14 consumes it at runtime",
 "Admin domain, Cloudflare WAF rules for admin, backups/daily export infra: area A",
 "Price history storage is drafted in C-03 (cash/card price sub); PDP price-history chart and price-drop alerts UI: area B",
 "Email/WhatsApp/SMS sending used by C-06 restock and C-28 automations: area D",
 "GA4/Search Console data for C-21 and C-33: area D connectors",
]
oq = [
 "Demand board timing: brief puts Demand (B16) at launch, but docs/package-builder-spec.md §5/§7.4 puts 'Request form + Demand board' in a later phase. Drafted as launch (S3, p0 for alerts/settings). Confirm.",
 "Expected stock state needs a purchase order to exist, but purchasing is P4. Drafted a light 'expected restock' record at launch (C-05) to be migrated to real POs in C-25. OK?",
 "Installation at launch: builders are post-launch (P2). Where does installation pricing appear at launch (cart add-on for CCTV items? quote only?). Drafted C-10 in S4 as p1. Also need TMEBD's real band values and site-survey owner.",
 "Returns/RMA at launch: native Medusa returns (p1) plus a warranty-claim tracker (p1) are drafted for S5. Is the warranty tracker needed for launch or P4?",
 "Coupons at launch: drafted C-13 (Medusa native promotions, p1). Does TMEBD want any coupons/campaigns at launch?",
 "Medusa admin cannot hide its own pages per role; limited roles will still see some native pages that return 403. Acceptable for launch?",
 "Staff login by phone: invites can go by phone (link via WhatsApp), but Medusa login uses email. Do staff need phone-number login at launch (custom auth provider) or is email fine?",
 "Role matrix defaults to confirm with the owner: Manager refund limit amount; whether Accounts may see cost price; whether Content editors may publish without approval; whether Developer / our support may export customers (drafted: no).",
 "Break-glass when the Owner cannot be reached: drafted as not possible in the app (contract/ops only). Confirm.",
 "Staff 2FA is now drafted as required for all staff at launch (C-02, S4, p0) via a custom TOTP step, with Cloudflare Access as fallback. Confirm required for every role, including Sales / Showroom.",
 "Theme palettes: decision says curated presets only, but A08 shows editable hex values. Confirm no free hex picking (new palettes = new Figma mode + release).",
 "Theme Colors has 10 modes; I could only confirm 7 palette names from Figma frames (Blue+Orange, Emerald+Amber, Crimson+Sky, Yellow+Black, Violet+Pink, Mihan, Arvex). The full mode list needs a Figma variables read (use_figma) by area A.",
 "Shopper dark mode: on at launch for TMEBD, or off (A08 still says 'Coming soon')?",
 "Header styles: is V1 'alternative header + vertical mega menu' (12:3164) a supported header preset, or only v2 mega menu? Card style options are not defined in Figma: which card styles exist?",
 "Login style A/B exist only on the generic Desktop page (47:19610), not in the master 283:1159. Should all three remain switchable?",
 "Bangla admin UI: does Medusa admin support Bengali? Research sub drafted (C-01, p2).",
 "Loyalty points (A15/B11, promotions points multiplier): earning and redemption rules are not specified anywhere.",
 "POS has no Figma screens (only a B07 connector card). Design needed before C-26.",
 "Copilot 'Find competitor prices' (B06) could mean scraping Star Tech/Ryans; must not bypass bot protection. Keep, use an official source, or drop?",
 "Spec recommendation §5.12 billing/plans per client (super-admin) not drafted: with one installation per client it is a release/licensing matter. Confirm it stays out of the backlog.",
 "A01/A10 show 14 showrooms; TMEBD and Arvex each have one shop. Confirm real locations (and whether a warehouse exists) for stock locations.",
 "Arvex dealer/B2B mode (later) builds on C-30 B2B accounts (P4). Should B2B accounts move earlier for Arvex?",
]
out = {"area": "C", "epics": epics, "left_to_others": left, "open_questions": oq}
json.dump(out, open('C.json', 'w'), ensure_ascii=False, indent=1)

# validation
MS = {"S0 · Foundation","S1 · Catalogue import & Home","S2 · Category, filters & search","S3 · Product page & stock states","S4 · Cart, checkout & accounts","S5 · Payments, couriers & orders","S6 · Theme & Layout","S7 · CMS, content & Bangla","S8 · Hardening & launch","P2 · CCTV Package Builder","P3 · Security, Network & PC builders","P4 · Admin growth","Arvex rollout"}
LB = set("type:epic, type:feature, type:chore, type:client-input, type:research, area:storefront, area:admin, area:backend, area:cms, area:infra, area:data, area:seo, area:integration, area:design, area:builder, priority:p0, priority:p1, priority:p2, platform:mobile, client:tmebd, client:arvex, phase:post-launch".split(", "))
ids = {e['id'] for e in epics}
n=0
for e in epics:
    assert e['milestone'] in MS, e['id']
    assert set(e['labels']) <= LB, (e['id'], set(e['labels'])-LB)
    assert sum(l.startswith('priority') for l in e['labels'])==1, e['id']
    for d in e['depends_on']: assert d in ids, (e['id'], d)
    for s in e['subs']:
        n+=1
        assert s['milestone'] in MS, s['title']
        assert set(s['labels']) <= LB, (s['title'], set(s['labels'])-LB)
        assert sum(l.startswith('priority') for l in s['labels'])==1, s['title']
        assert sum(l.startswith('type') for l in s['labels'])==1, s['title']
        assert not any(c.isdigit() for c in s['title'].split(':')[0]), s['title']
print(len(epics), 'epics', n, 'subs')
import re, collections
titles=[s['title'] for e in epics for s in e['subs']]+[e['title'] for e in epics]
print('dup titles', [t for t,c in collections.Counter(titles).items() if c>1])
print('titles with digits', [t for t in titles if re.search(r'\d', t)])
