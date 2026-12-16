# CCTV Package Builder: build plan

Status: **approved by the owner on 15 Dec 2026** ("go with your recommendation"); decisions below. Product spec: [package-builder-spec.md](../package-builder-spec.md). Figma: page "📦 TMEBD — Package Builder" (283:1161), admin B15 Builder rules.

## What the customer gets

1. **Quick quote:** three questions (place, how many cameras, indoor or outdoor) and a complete package with one price, in three taps or fewer.
2. **Full builder, 7 steps:** Place → Cameras → System (analog / IP / Wi-Fi) → Recorder → Storage → Accessories & installation → Review.
3. **Ready-made packages:** "Shop 4-camera", "Home 2-camera" and similar, built by the same rules, which also give the home page's "Shop by place" tiles somewhere to go.
4. **Cart:** the package is one group in the cart; edit it in the builder or remove it as a whole.
5. **Later in the plan:** PDF quotation, shared package link, book a site survey or ask an engineer.

Every package follows the spec's rules: no out-of-stock or incompatible part, analog cameras to an XVR/DVR and IP cameras to an NVR, cameras fit the recorder's channels, PoE ports and power budget, a hard disk that fits the bays and maximum size, recording days shown as estimates, totals equal to the sum of the lines plus installation.

## Which shop first

**Arvex**, because it is live and installs (owner decision 12 Dec, `features.installation`). The builder is the same code for both shops and switches on per shop with `features.packageBuilder`, so TMEBD gets it when it goes live. Arvex sells TMEBD's catalogue, so the product data work serves both.

## Product data (the critical path)

What the live Arvex catalogue has today (published products, 15 Dec):

| Attribute | Products with a value | Gap |
|---|---|---|
| Signal type (analog / IP / Wi-Fi) | 213 | check every camera and recorder has one |
| Channels (recorders) | 100 | — |
| Hard disk bays | 78 | — |
| **Maximum disk size per bay** | **0** | needed for every recorder |
| PoE ports | 60 | — |
| **PoE power budget** | **33** | needed for every PoE switch and PoE NVR |
| Resolution | to check | needed for the storage estimate |

Plan: the data agent fills the gaps from the makers' own datasheets (no guessing, no bot-protected sites: the #1248 rule), and every value it cannot confirm goes to the admin "Needs check" tab for staff. Products without the values the rules need are simply not offered by the builder, so a gap never produces a wrong package.

## Phases

| Phase | Work | Issues | Who |
|---|---|---|---|
| **A · Engine** (≈ 4 days) | Builder attributes filled and imported; rules engine and compatibility API; CCTV rules (recorder, channels, balun, power, PoE, disk); storage estimate; installation bands; Builder rules admin screen (B15) | #548, #551, #554, #557, #560, #566 | data-112 (data), feeds (rules engine), admin-1076 (admin screen) |
| **B · Customer flow** (≈ 5 days) | Hub, Quick quote, 7-step builder with package summary and compatibility panel, ready-made packages, Bangla, phone layouts | #575, #578, #582, #585, #588, #591, #595, #563, #598 | wishlist-compare and errors-850 (storefront) |
| **C · After the builder** (≈ 3 days) | Package group in the cart, PDF quotation, shared link, site-survey / ask-an-engineer leads, accessibility and e2e tests, success metrics | #594, #597, #600, #610, #601, #569 | feeds, admin-1076, a storefront agent |
| Later | WhatsApp / email the quote, saved packages in the account, Security, Network and PC builders | #603, #607, #225, #604 … | after this plan |

At most three agents work at once. Phase B starts on the engine's API contract while phase A finishes, so the total is about **2–2½ weeks**, with a **first release to Arvex after phases A and B** (Quick quote, full builder, ready-made packages, add the package to the cart) and phase C in the next release. These are estimates; the lead reports against them at each release.

Each phase ships behind `features.packageBuilder` (off) and is switched on for Arvex only when the first release (including #594 and #1328) has passed review, the e2e tests and a check on a phone. No owner input is outstanding (16 Dec).

## Decisions (owner, 15 Dec 2026)

1. **Installation price (owner, 16 Dec, replaces the bands for Arvex):** installation is priced over the phone. Builder rules (B15) get an "Installation pricing" setting: by price bands (kept for other clients) or confirmed by phone (Arvex). With "by phone" the builder, Quick quote and cart show "Installation: price confirmed over the phone", with no amount and nothing added to the total (#1328). **Answered; no longer blocks the switch.** Built in #1328 (setting `installation.pricing`; client preset `builder.installationPricing` in client.json).
2. **Site surveys and call-backs (owner, 16 Dec):** admin staff handle "Ask an engineer" and "Book a site survey" requests and take action. The builder promises no response time (a test scans the builder copy, EN and বাংলা) and shows no survey fee while installation is priced by phone. **Answered; no longer blocks the switch.**
3. **Quote price (owner, 15 Dec, changed the same day):** a quote is not a price promise. It says "Prices and stock are confirmed when you place the order"; the cart and checkout always use the live price and stock, and when a part has changed since the quote, the builder shows the new price and the reason. No 7-day hold.
4. **First release:** phases A + B to Arvex first (Quick quote, full builder, ready-made packages, package in the cart); phase C (PDF quote, shared link, leads) in the next release.
