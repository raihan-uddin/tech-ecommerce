# বাংলা glossary and style guide

**Owner:** localization specialist · **Started:** 3 Dec 2026 · **Issues:** #54, #256, #257, #537, #487, #286

Use these words everywhere we write Bangla: storefront strings (`apps/storefront/messages/bn.json`), category names (`name_bn`), CMS pages, emails, SMS and PDFs. If a term you need is missing, add it here in the same PR as the string that uses it.

## 1. Rules

1. **Plain shop Bangla.** Write the way a customer talks to a shop on the phone, not textbook Bangla. Use the English loan word when that is what people say and search (ক্যামেরা, অর্ডার, ডেলিভারি, ওয়ারেন্টি). Avoid bookish forms: _পণ্যসমূহ_, _প্রদান করুন_, _সম্পন্ন করুন_, _অনুগ্রহপূর্বক_.
2. **English stays English** (Latin script, never transliterated):
   - brand and model names: Hikvision, Dahua, Imou, `DS-2CD1023G0E-I`
   - product names, specs and descriptions (owner decision, HANDOFF §2)
   - acronyms people type in English: NVR, DVR, XVR, PoE, IP, PTZ, Wi-Fi, 4G, UPS, HDD, SSD, LAN, HDMI, MP, TB, GB, OTP
   - so: _IP ক্যামেরা_, _PoE সুইচ_, _8 চ্যানেল NVR_, _4MP_, _2TB হার্ডডিস্ক_
   - exception: **সিসিটিভি** in running Bangla text and the category name, because that is how Bangla searchers write it ("সিসিটিভি ক্যামেরার দাম")
3. **Digits are Latin** on `/bn` (owner decision): `৳12,500`, `8 চ্যানেল`, `10 ডিসেম্বর 2026`. Never ০–৯. CI fails on Bangla digits in `bn.json` (`apps/storefront/test/messages.test.ts`) and in the admin's own strings (`apps/backend/src/admin/lib/__tests__/bangla-digits.unit.spec.ts`).
4. **Prices:** `৳` directly before the number, no space, lakh grouping, no decimals: `৳12,500`, `৳1,25,000`. Use `formatPrice` from `@technova/ui`; never format prices inside a message.
5. **Numbers and dates inside messages** must use the `latn` formats, because next-intl formats `bn` with Bangla digits by default:
   - `{count, number, latn}`, `{date, date, latn}`
   - in plurals write `{count, plural, other {{count, number, latn}টি পণ্য}}`, not `#`
   - CI rejects `#`, `{x, number}` and `{x, date}` without `latn` in `bn.json`
6. **Placeholders** (`{store}`, `{phone}`, `{category}`) stay exactly as in `en.json`. Bangla case endings attach with a hyphen after a Latin or placeholder word: `{store}-এ`, `Hikvision-এর`. With a Bangla word they join directly: `ক্যামেরার`.
7. **Encoding:** UTF-8, Unicode **NFC**. Never paste from Bijoy/SutonnyMJ or other ANSI fonts (the text looks like `Avgvi` or random Latin). CI checks NFC and the Bengali block in `bn.json`.
8. **Font:** Bangla text and `৳` use **Hind Siliguri** (token font stack). Line height 1.6 for Bangla body text. Check conjuncts (ক্ষ, ন্ত্র, স্ট, ক্স, ন্ড) at 390 px on a real phone.
9. **Address the customer as আপনি.** Buttons are short imperatives: _কার্টে যোগ করুন_, _অর্ডার করুন_.
10. **Punctuation:** sentences end with `।`; question mark `?`. No full stop on buttons, labels or headings. Ellipsis `…`.
11. **Spelling:** Bangla Academy standard: _ি_ not _ী_ in loan words (ক্যাটাগরি, ডেলিভারি, ফ্রি, ওয়ারেন্টি); _অ্যা_ for the English "a" sound (অ্যাকাউন্ট, অ্যাক্সেস, অ্যানালগ).

## 2. Products and categories

| English                            | বাংলা                       | Note                                         |
| ---------------------------------- | --------------------------- | -------------------------------------------- |
| CCTV                               | সিসিটিভি                    | Latin "CCTV" only inside product names/specs |
| CCTV camera                        | সিসিটিভি ক্যামেরা            |                                              |
| IP camera                          | IP ক্যামেরা                  |                                              |
| HD analog camera                   | HD অ্যানালগ ক্যামেরা          |                                              |
| Wi-Fi camera                       | Wi-Fi ক্যামেরা               |                                              |
| PTZ camera                         | PTZ ক্যামেরা                 |                                              |
| 4G / solar camera                  | 4G / সোলার ক্যামেরা          |                                              |
| bullet / dome camera               | বুলেট / ডোম ক্যামেরা          |                                              |
| indoor / outdoor                   | ইনডোর / আউটডোর              |                                              |
| night vision / colour night vision | নাইট ভিশন / কালার নাইট ভিশন |                                              |
| recorder                           | রেকর্ডার                     |                                              |
| NVR / DVR / XVR                    | NVR / DVR / XVR             | never transliterate                          |
| channel (8-channel NVR)            | চ্যানেল (8 চ্যানেল NVR)       |                                              |
| PoE                                | PoE                         |                                              |
| resolution (filter)                | রেজোলিউশন                   | values stay Latin: _4 MP_                    |
| lens (filter)                      | লেন্স                        | values stay Latin: _2.8 mm_                  |
| IP rating (filter)                 | IP রেটিং                    |                                              |
| HDD bays (filter)                  | HDD বে                      |                                              |
| PoE ports / PoE budget (filter)    | PoE পোর্ট / PoE বাজেট        |                                              |
| PoE switch / network switch        | PoE সুইচ / নেটওয়ার্ক সুইচ      |                                              |
| router                             | রাউটার                      |                                              |
| hard disk                          | হার্ডডিস্ক                    | one word                                     |
| memory card                        | মেমোরি কার্ড                 |                                              |
| storage                            | স্টোরেজ                      |                                              |
| UPS / power supply                 | UPS / পাওয়ার সাপ্লাই         |                                              |
| signal (spec label)                | সিগন্যাল                     | values: _IP_, _HD অ্যানালগ_, _হাইব্রিড_         |
| bitrate (estimate) (spec label)    | বিটরেট (আনুমানিক)            |                                              |
| compression (spec label)           | কম্প্রেশন                    | values stay Latin: _H.265_                   |
| protection (spec label)            | সুরক্ষা                      | weather / impact rating, e.g. _IP67_         |
| audio (spec label)                 | অডিও                        |                                              |
| power (spec label)                 | পাওয়ার                      | values stay Latin: _12V DC_, _PoE_           |
| max HDD per bay (spec label)       | প্রতি বে-তে সর্বোচ্চ HDD      |                                              |
| colour at night (spec label)       | কালার নাইট ভিশন             | same term as colour night vision             |
| access control                     | অ্যাক্সেস কন্ট্রোল              |                                              |
| attendance machine                 | হাজিরা মেশিন                |                                              |
| intercom / doorbell                | ইন্টারকম / ডোরবেল            |                                              |
| monitor / projector                | মনিটর / প্রজেক্টর             |                                              |
| smart TV                           | স্মার্ট টিভি                  |                                              |
| sound system                       | সাউন্ড সিস্টেম                |                                              |
| accessories                        | অ্যাক্সেসরিজ                  |                                              |
| cable & connectors                 | ক্যাবল ও কানেক্টর             |                                              |
| category                           | ক্যাটাগরি                    |                                              |
| brand                              | ব্র্যান্ড                      |                                              |
| model                              | মডেল                        |                                              |
| specification(s)                   | স্পেসিফিকেশন                 |                                              |
| description                        | বিবরণ                       |                                              |
| other                              | অন্যান্য                      |                                              |

Category names for TMEBD are in `clients/tmebd/import/categories.csv` (`name_bn`).

## 3. Stock, price and warranty

| English                                | বাংলা                                  | Note                                         |
| -------------------------------------- | -------------------------------------- | -------------------------------------------- |
| in stock                               | স্টকে আছে                               |                                              |
| low stock                              | স্টক সীমিত                              | badge; long form _অল্প কয়েকটি বাকি_           |
| out of stock                           | স্টকে নেই                               |                                              |
| notify me (button)                     | স্টকে এলে জানান                         | email at launch                              |
| we'll email you when it's back         | স্টকে এলে আমরা আপনাকে ইমেইল করব         |                                              |
| request this product                   | পণ্যটির জন্য অনুরোধ করুন                   |                                              |
| similar items in stock                 | স্টকে থাকা একই ধরনের পণ্য                |                                              |
| price                                  | দাম                                    | not _মূল্য_ in UI; _মূল্য_ is fine in legal text |
| call for price                         | দাম জানতে কল করুন                       |                                              |
| price on request                       | দাম জানতে যোগাযোগ করুন                  |                                              |
| regular price / special price          | নিয়মিত দাম / বিশেষ দাম                 |                                              |
| cash price / card price                | ক্যাশে দাম / কার্ডে দাম                  |                                              |
| cost price (admin)                     | কেনা দাম                               | not _ক্রয়মূল্য_                                 |
| selling price (admin)                  | বিক্রির দাম                             | not _বিক্রয়মূল্য_                               |
| margin                                 | মার্জিন                                 |                                              |
| VAT                                    | ভ্যাট                                   | BIN / TIN stay Latin                         |
| prices include / exclude N% VAT        | দামে N% ভ্যাট অন্তর্ভুক্ত / দামের সাথে N% ভ্যাট যোগ হবে | shown only when the shop's VAT rate is above 0 |
| warranty                               | ওয়ারেন্টি                               | never _গ্যারান্টি_ (different legal meaning)   |
| 1 year warranty                        | 1 বছরের ওয়ারেন্টি                       |                                              |
| official warranty                      | অফিশিয়াল ওয়ারেন্টি                      | claim needs TMEBD approval                   |
| replacement / service warranty         | রিপ্লেসমেন্ট / সার্ভিস ওয়ারেন্টি           |                                              |
| genuine product                        | আসল পণ্য                                | claim needs TMEBD approval                   |
| installation                           | ইনস্টলেশন                               | both clients install (owner, 12 Dec 2026)     |
| installation available, we'll call you | ইনস্টলেশন সুবিধা আছে, আমরা আপনাকে কল করব |                                              |
| Package Builder                        | প্যাকেজ বিল্ডার                          | post-launch                                  |

## 4. Cart, checkout, delivery and payment

| English                         | বাংলা                                |
| ------------------------------- | ------------------------------------ |
| cart                            | কার্ট                                 |
| add to cart                     | কার্টে যোগ করুন                        |
| buy now                         | এখনই কিনুন                            |
| your cart is empty              | আপনার কার্ট খালি                      |
| quantity                        | পরিমাণ                               |
| remove                          | সরিয়ে ফেলুন                           |
| continue shopping               | কেনাকাটা চালিয়ে যান                  |
| added to your cart (drawer)     | কার্টে যোগ হয়েছে                    |
| subtotal / total                | সাবটোটাল / মোট                       |
| checkout (page title)           | চেকআউট                               |
| proceed to checkout             | চেকআউটে যান                           |
| place order                     | অর্ডার করুন                           |
| order / order number            | অর্ডার / অর্ডার নম্বর                   |
| thank you, your order is placed | ধন্যবাদ! আপনার অর্ডারটি গ্রহণ করা হয়েছে |
| we'll call you to confirm       | অর্ডার নিশ্চিত করতে আমরা আপনাকে কল করব |
| delivery                        | ডেলিভারি                             |
| delivery method                 | ডেলিভারি পদ্ধতি                       |
| home delivery                   | হোম ডেলিভারি                         |
| delivery address                | ডেলিভারির ঠিকানা                     |
| delivery charge                 | ডেলিভারি চার্জ                        |
| inside Dhaka / outside Dhaka    | ঢাকার ভেতরে / ঢাকার বাইরে            |
| store pickup                    | শোরুম থেকে পিকআপ                      |
| free                            | ফ্রি                                  |
| courier                         | কুরিয়ার                               |
| our own team (delivers without a courier) | আমাদের নিজস্ব টিম        |
| tracking number                 | ট্র্যাকিং নম্বর                         |
| track order                     | অর্ডার ট্র্যাক করুন                      |
| payment / payment method        | পেমেন্ট / পেমেন্ট পদ্ধতি                |
| payment failed                  | পেমেন্ট ব্যর্থ হয়েছে                     |
| payment cancelled               | পেমেন্ট বাতিল হয়েছে                     |
| retry payment (button)          | আবার চেষ্টা করুন                        |
| cash on delivery (COD)          | ক্যাশ অন ডেলিভারি                     |
| pay at showroom                 | শোরুমে পেমেন্ট                         |
| showroom                        | শোরুম                                 |

### Order status

| English                     | বাংলা                      |
| --------------------------- | -------------------------- |
| pending                     | অপেক্ষমাণ                   |
| confirmed                   | কনফার্ম হয়েছে               |
| processing                  | প্রস্তুত হচ্ছে                 |
| shipped (our own team or a courier) | পাঠানো হয়েছে       |
| handed to courier (courier step only) | কুরিয়ারে দেওয়া হয়েছে |
| ready for pickup            | শোরুম থেকে নেওয়ার জন্য প্রস্তুত |
| in transit                  | পথে আছে                    |
| out for delivery            | ডেলিভারি দিতে বের হয়েছে     |
| delivered                   | ডেলিভারি হয়েছে             |
| cancelled                   | বাতিল                      |

## 5. Account and address

| English                                      | বাংলা                                |
| -------------------------------------------- | ------------------------------------ |
| login / sign in                              | লগইন                                 |
| register                                     | রেজিস্টার                             |
| login / register                             | লগইন / রেজিস্টার                      |
| logout                                       | লগআউট                                |
| my account                                   | আমার অ্যাকাউন্ট                        |
| my orders                                    | আমার অর্ডার                           |
| name / full name                             | নাম / পুরো নাম                        |
| mobile number                                | মোবাইল নম্বর                          |
| email (optional)                             | ইমেইল (ঐচ্ছিক)                        |
| password / forgot password?                  | পাসওয়ার্ড / পাসওয়ার্ড ভুলে গেছেন?       |
| address                                      | ঠিকানা                               |
| division / district / upazila / thana / area | বিভাগ / জেলা / উপজেলা / থানা / এলাকা |
| house, road, area                            | বাসা, রোড, এলাকা                     |
| select                                       | নির্বাচন করুন                          |
| save                                         | সেভ করুন                              |
| required                                     | আবশ্যক                                |

Place names: `packages/ui/src/data/bd-geo.ts` (official Bangla spellings of the 8 divisions and 64 districts).

## 6. Browsing, search and messages

| English                                   | বাংলা                              |
| ----------------------------------------- | ---------------------------------- |
| home                                      | হোম                                |
| search / search products                  | খুঁজুন / পণ্য খুঁজুন                      |
| no products found                         | কোনো পণ্য পাওয়া যায়নি               |
| filter / clear all                        | ফিল্টার / সব মুছুন                    |
| show results / show 17 results            | ফলাফল দেখুন / 17টি ফলাফল দেখুন     |
| sort by                                   | সাজান                              |
| price: low to high / high to low          | দাম: কম থেকে বেশি / বেশি থেকে কম   |
| newest                                    | নতুন                                |
| show all {category}                       | সব {category} দেখুন                 |
| show more / show less                     | আরও দেখুন / কম দেখুন                 |
| compare                                   | তুলনা করুন                           |
| share                                     | শেয়ার করুন                          |
| contact us                                | যোগাযোগ করুন                        |
| call {phone}                              | কল করুন {phone}                     |
| opening hours                             | খোলার সময়                          |
| closed                                    | বন্ধ                                |
| something went wrong                      | কিছু একটা সমস্যা হয়েছে               |
| try again                                 | আবার চেষ্টা করুন                     |
| page not found                            | পেজটি পাওয়া যায়নি                  |
| this field is required                    | এই ঘরটি পূরণ করুন                    |
| enter a valid mobile number (01XXXXXXXXX) | সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX) |

Days: সোমবার, মঙ্গলবার, বুধবার, বৃহস্পতিবার, শুক্রবার, শনিবার, রবিবার.
Months: জানুয়ারি, ফেব্রুয়ারি, মার্চ, এপ্রিল, মে, জুন, জুলাই, আগস্ট, সেপ্টেম্বর, অক্টোবর, নভেম্বর, ডিসেম্বর.

### Pages and footer

| English              | বাংলা                |
| -------------------- | -------------------- |
| About us             | আমাদের সম্পর্কে        |
| Contact              | যোগাযোগ              |
| Delivery information | ডেলিভারি তথ্য         |
| Payment              | পেমেন্ট               |
| Returns & warranty   | রিটার্ন ও ওয়ারেন্টি    |
| Warranty policy      | ওয়ারেন্টি নীতি        |
| Privacy policy       | গোপনীয়তা নীতি        |
| Terms & conditions   | শর্তাবলি              |
| How to buy           | কীভাবে কিনবেন        |
| Order tracking help  | অর্ডার ট্র্যাকিং সহায়তা |
| Help Center          | সহায়তা কেন্দ্র         |
| FAQ                  | সাধারণ জিজ্ঞাসা        |
| Send us a message    | আমাদের মেসেজ পাঠান    |
| Company              | কোম্পানি              |
| Customer care        | গ্রাহক সেবা           |
| Follow us            | আমাদের সাথে থাকুন     |
| Get directions       | ম্যাপে দেখুন (never _দিকনির্দেশনা_) |
| All rights reserved  | সর্বস্বত্ব সংরক্ষিত      |

## 7. `/bn` SEO

- **Slugs stay English** and identical to the English page: `/bn/cctv-camera/ip-camera` (technical-seo-spec §2). No Bangla slugs.
- **hreflang:** `bn-BD` ↔ `en-BD` + `x-default` (English) on every translated page (`src/i18n/alternates.ts`). Untranslated pages are not published under `/bn` (#537).
- **Title patterns** (Latin digits, month name in Bangla, store name from settings). The Bangla possessive (_-এর / -র_) changes with the word, so generated titles avoid it:
  - category: `{Category}: বাংলাদেশে দাম ({Month} {Year}) | {Store}` → `সিসিটিভি ক্যামেরা: বাংলাদেশে দাম (ডিসেম্বর 2026) | TMEBD`
  - product: `{Model}: বাংলাদেশে দাম | {Store}`
  - a hand-written SEO title in admin may use the natural form: `সিসিটিভি ক্যামেরার দাম বাংলাদেশে (ডিসেম্বর 2026)`
- `lang="bn"` on `<html>` for `/bn` pages.

## 8. Needs TMEBD approval

Anything that is a promise or a number: prices, delivery charges and times, warranty terms, return rules, "official warranty", "genuine products", "trained technicians", opening hours, legal IDs. These come from admin settings or TMEBD's texts; we never invent them. Draft policy pages are in `clients/tmebd/content/` and are marked **TMEBD to confirm**.

## 9. Admin (staff screens)

Our admin extensions show one language at a time (EN / বাংলা switch). Staff Bangla is the same plain shop Bangla as on the website, with a few more loan words that staff actually use. Role names and permission labels are in `packages/permissions/default-matrix.json`.

| English                               | বাংলা                        | not                                                                        |
| ------------------------------------- | ---------------------------- | -------------------------------------------------------------------------- |
| role / roles                          | রোল                          | ভূমিকা                                                                      |
| staff                                 | স্টাফ                         | কর্মী                                                                       |
| Owner (role)                          | মালিক                        |                                                                            |
| invite / invite staff                 | আমন্ত্রণ / স্টাফ আমন্ত্রণ করুন     |                                                                            |
| page                                  | পেজ                          | পাতা                                                                       |
| status                                | স্ট্যাটাস                      | অবস্থা                                                                      |
| edit                                  | এডিট করুন                     | সম্পাদনা করুন                                                                |
| update                                | আপডেট করা                    | হালনাগাদ করা                                                               |
| done                                  | হয়ে গেছে                     | সম্পন্ন                                                                      |
| confirm (staff action, e.g. COD call) | কনফার্ম করা                   | নিশ্চিত করা (fine in customer text: _অর্ডার নিশ্চিত করতে আমরা আপনাকে কল করব_) |
| mark as …                             | … বলে মার্ক করুন               | চিহ্নিত করুন                                                                 |
| switch on / off; on / off             | চালু করুন / বন্ধ করুন; চালু / বন্ধ |                                                                            |
| not set up (integration)              | সেট করা হয়নি                 | চালু হয়নি                                                                   |
| delete                                | মুছে ফেলুন                     |                                                                            |
| activity log                          | অ্যাক্টিভিটি লগ                | কাজের লগ, কার্যকলাপের লগ                                                    |
| refund                                | রিফান্ড                       |                                                                            |
| order handling                        | অর্ডার হ্যান্ডলিং               | অর্ডার পরিচালনা                                                             |
| button                                | বাটন                         | বোতাম                                                                      |
| sales                                 | সেলস                         | বিক্রয়                                                                      |
| integration                           | ইন্টিগ্রেশন                    |                                                                            |
| sandbox / live (integration mode) | স্যান্ডবক্স (শুধু টেস্ট, আসল কিছু হয় না) / লাইভ | One text for email, payments and couriers. It must not say what is "sent" (true for email only). |
| unsaved changes | পরিবর্তন সেভ হয়নি | অসংরক্ষিত পরিবর্তন |
| leave without saving / stay here | সেভ না করে যান / এখানে থাকুন | |
| box (form field) | ঘর | ফিল্ড, ক্ষেত্র |
| enter a valid … (form error) | সঠিক … দিন (_সঠিক ইমেইল ঠিকানা দিন_) | বৈধ |
| must be … or more / or less | … বা তার বেশি / কম হতে হবে | |
| up to … (limit) | সর্বোচ্চ … | |
| cash received (COD order, staff button) | ক্যাশ পেয়েছি | |
| provider / sender / reply-to email (integration fields) | প্রোভাইডার / প্রেরক / উত্তর পাঠানোর ইমেইল | |
| API key / Measurement ID (integration fields) | API কী / মেজারমেন্ট আইডি | |
| guest (ordered without signing in) | গেস্ট | অতিথি |

CMS (articles, pages, menus; issue 1804):

| English | বাংলা | not |
| --- | --- | --- |
| article | লেখা | আর্টিকেল, গাইড |
| author / an author's role (their job) | লেখক / পেশা | রোল (staff rights), পদবি |
| title, heading | শিরোনাম | |
| slug / handle / path | স্লাগ / হ্যান্ডেল / পাথ | |
| body (main text) | মূল লেখা | |
| featured | ফিচার্ড | |
| alt text | অল্ট টেক্সট (ছবির বর্ণনা) | |
| share image | শেয়ার করার ছবি | |
| layout (the blocks of a page) | পেজের অংশ | |
| where a link goes | লিংক কোথায় যাবে | গন্তব্য |

Point of sale (proposed, issue 400):

| English | বাংলা | not |
| --- | --- | --- |
| counter | কাউন্টার | |
| shift; open / close shift | শিফট; শিফট শুরু করুন / শিফট বন্ধ করুন | |
| cash drawer | ড্রয়ার | |
| hold / held sale / resume | হোল্ড করুন / হোল্ড করা বিক্রি / আবার চালু করুন | |
| receipt | রসিদ | |
| sale | বিক্রি | |
| card | কার্ড | |
| reference | রেফারেন্স | |
| return waiting for approval | রিটার্ন অনুমোদনের অপেক্ষায় | |
| amount received | গ্রাহক দিয়েছেন (receipt line: ক্যাশ দিয়েছেন) | |
| change due (change to give back) | গ্রাহক ফেরত পাবেন (receipt line: ফেরত) | ফেরত দিন (reads as "return it") |
| still to pay | আরও দিতে হবে | বাকি (in a shop: sold on credit) |
| split payment | ভাগ করে পেমেন্ট | |
| walk-in customer | সাধারণ গ্রাহক | শোরুমের গ্রাহক |
| cash in / cash out | ক্যাশ জমা / ক্যাশ তোলা | |
| should be / counted / difference (cash count) | ক্যাশ থাকার কথা / গুনে পাওয়া ক্যাশ / পার্থক্য | |
| short / over (cash count) | কম / বেশি | |
| exchange | এক্সচেঞ্জ | |
| ask for approval | অনুমোদন চান | |
| refund approval / waiting for refund approval | রিফান্ড অনুমোদন / রিফান্ড অনুমোদনের অপেক্ষায় | |
| refund approved by | রিফান্ড অনুমোদন করেছেন | |
| serial number | সিরিয়াল নম্বর | |

The return and warranty sentences on the receipt are not in this list: they need the client's approved text (§8).

Brand and product names stay Latin here too: WhatsApp, Google, Google Maps, Pathao, Steadfast. Medusa's own button names stay in English and are quoted: _আগে ওপরে "Fulfill items" দিয়ে পণ্য প্যাক করুন_.

## 10. Emails and messages to customers

- Explaining what happens next: use the polite future, _করবেন_ (_পণ্য হাতে পাওয়ার পর ক্যাশে পেমেন্ট করবেন।_). Keep _করুন_ for buttons and direct requests.
- Each sentence needs its subject, and a sentence must not turn the English meaning round. "If you did not ask for this" is _আপনি যদি অর্ডারটি বাতিল করতে না বলে থাকেন_, not _আপনি বাতিল করতে না চাইলে_.
- Contact details, the showroom address and opening hours come from business settings (#367), never from the template text.

## 11. Invoice (PDF)

Printed from the admin order page (#345), `apps/backend/src/lib/invoice/pdf.ts`. Order, delivery and payment words are the ones in §4.

| English                                        | বাংলা                                     |
| ---------------------------------------------- | ----------------------------------------- |
| invoice / invoice no.                          | ইনভয়েস / ইনভয়েস নম্বর                      |
| date                                           | তারিখ                                     |
| customer                                       | গ্রাহক                                     |
| product (column)                               | পণ্য                                       |
| discount                                       | ছাড়                                       |
| VAT (N%) / VAT (N%, included in prices)        | ভ্যাট (N%) / ভ্যাট (N%, দামে অন্তর্ভুক্ত)      |
| trade licence                                  | ট্রেড লাইসেন্স                              |
| please keep this invoice for warranty service  | ওয়ারেন্টি সার্ভিসের জন্য ইনভয়েসটি রেখে দিন |

SKU, TIN, BIN and DBID stay Latin. The VAT line is printed only when the shop's VAT rate is above 0.

## 12. Launch review decisions (4 Dec 2026)

One pass over storefront, content pages, admin, emails, invoice and `client.json`. Where the same thing was written two ways, this is the one we use now.

| Topic | Use | Not | Where it applied |
| --- | --- | --- | --- |
| order / delivery **status** (customer and staff) | স্ট্যাটাস | অবস্থা | account tabs, account panel, track page, contact page, admin. (_অবস্থা_ stays for "condition" in a sentence, not as the label.) |
| a **page** (also pagination) | পেজ | পাতা, পৃষ্ঠা | account and category pagination: _আগের পেজ_, _পরের পেজ_ |
| **save** (customer screens too) | সেভ করুন / সেভ হয়েছে | সংরক্ষণ, সংরক্ষিত | account, address book, reset password |
| **edit** | এডিট করুন | সম্পাদনা | address book |
| **delete** | মুছে ফেলুন | মুছুন (for a record) | address book. A filter is cleared with _মুছুন_ (_ফিল্টার মুছুন_, _সব মুছুন_). |
| **with** | সাথে | সঙ্গে | admin messages |
| leave a box empty (admin) | ফাঁকা রাখুন | খালি রাখুন | admin |
| **pay** | পেমেন্ট করুন | পরিশোধ করুন | order confirmation |
| total to pay | মোট দিতে হবে | মোট পরিশোধযোগ্য | checkout |
| take the order from the showroom | অর্ডার নেওয়া / নিয়ে নিন | সংগ্রহ, গ্রহণ করা (for goods) | checkout, order page, account steps. _গ্রহণ করা হয়েছে_ stays for "your order is placed". |
| order confirmation (email, document) | অর্ডার কনফার্মেশন | নিশ্চিতকরণ | checkout hint, order page |
| delivery address | ডেলিভারির ঠিকানা | ডেলিভারি ঠিকানা | checkout, account, email, invoice |
| cash price | ক্যাশে দাম | ক্যাশ দাম | product page (same as admin) |
| call for price | দাম জানতে কল করুন | দামের জন্য কল করুন | product card |
| proceed to checkout (button) | চেকআউটে যান | অর্ডার করতে এগিয়ে যান | cart |
| place order (button) | অর্ডার করুন | অর্ডার কনফার্ম করুন | checkout |
| get directions | ম্যাপে দেখুন | দিকনির্দেশনা দেখুন | order page, footer |
| TIN / BIN / DBID (footer, contact page) | TIN / BIN (ভ্যাট) / DBID | টিআইএন, বিআইএন, ডিবিআইডি | stay Latin like the invoice |
| accessories | অ্যাক্সেসরিজ | এক্সেসরিজ | home hero |
| apply (filters, sort) | অ্যাপ্লাই করুন | প্রয়োগ করুন | filter sheet, category form |
| availability (filter heading) | স্টক | প্রাপ্যতা | category filter |
| breadcrumb (screen reader label) | আপনি এখানে আছেন | ব্রেডক্রাম্ব | product, category |
| cookie banner: accept / reject | সম্মতি দিন / সম্মতি দেব না | প্রত্যাখ্যান করুন | consent banner |
| "sign in with" (phone or email tabs) | যা দিয়ে লগইন করবেন | লগইন করুন | sign-in form |
| new customer? | নতুন গ্রাহক? | নতুন? | sign-in form |
| address book | ঠিকানার তালিকা | ঠিকানা বই | account |
| subtotal | সাবটোটাল | উপমোট | account order page |
| photo coming soon | ছবি শিগগিরই আসছে | শীঘ্রই | product card |
| step "done" (cart steps, order timeline) | সম্পন্ন | | fine as a label; _হয়ে গেছে_ is for admin ("done" lead stage) |
| error-monitoring service (privacy page) | ওয়েবসাইটের ত্রুটি ধরার সার্ভিস, ত্রুটির রিপোর্ট | কারিগরি সমস্যা পর্যবেক্ষণ | privacy page |
| "if you didn't ask for this" email line | কিছু করতে হবে না | ইমেইলটি উপেক্ষা করুন | reset-password email |
| home security (promo eyebrow) | বাসার নিরাপত্তা | বাড়ির নিরাপত্তা | `client.json`, same word as the address label _বাসা_ |

Also settled: the pickup words in §4 are _শোরুম থেকে পিকআপ_ (place) and _নেওয়ার জন্য প্রস্তুত_ (status); "Place order" is the checkout button and "Order confirmed" the page title.

## 13. Second launch review (4 Dec 2026)

Covers text merged after the first review: payments, couriers, Theme & Layout, header cart, contact form, FAQ.

| Topic | Use | Not | Where it applied |
| --- | --- | --- | --- |
| bKash | bKash | বিকাশ | brand names stay Latin (rule 2), like SSLCOMMERZ: checkout payment step |
| Pathao (admin) | Pathao | পাঠাও | connector field labels, like the order helper |
| payment provider (customer) | পেমেন্ট সার্ভিস | পেমেন্ট সেবা | checkout error. _সেবা_ stays in _গ্রাহক সেবা_ only. |
| shopper (admin, theme screen) | গ্রাহক | ক্রেতা | one word for the customer everywhere |
| product (admin theme screen, feature help) | পণ্য, পণ্যের পেজ | প্রোডাক্ট | admin |
| "do not pay again" warnings | one warning, then the next step as its own sentence ended with । | a colon between two instructions | payment return page |
| button that confirms a risky choice | a comma: _আমি পেমেন্ট করিনি, চেকআউটে ফিরে যান_ | a colon | payment return page, courier "book again" button |
| cash | ক্যাশ (ক্যাশে পেমেন্ট, ক্যাশ দিন) | নগদ | everywhere: নগদ reads as the wallet, which we write Nagad |
