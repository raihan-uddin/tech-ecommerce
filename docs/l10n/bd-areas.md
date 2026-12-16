# Upazila / Thana list (checkout address)

Issue #1285. Data for the checkout's "Upazila / Thana" field, keyed by the district ids in
`packages/ui/src/data/bd-geo.ts`.

**The field (issue #1297):** a searchable combobox (`packages/ui/src/AreaCombobox.tsx`) at checkout and in
the address book. Typing filters the district's list by the English or Bangla name
(`packages/ui/src/areaMatch.ts`: case, spaces and punctuation ignored, Bangla digits read as Latin, common
spelling variants folded, e.g. Kotwali / Kotowali / কোতোয়ালী / কোতয়ালী). Text that names an area exactly
selects it on Enter or when the field is left; any other text is kept as typed (the list's last item,
"Use “…” as my area"). A picked area is stored by its English name, as before. Without JavaScript, or
until the list has loaded, the field is a plain text input.

| File | What |
|---|---|
| `packages/ui/src/data/bd-areas.ts` | `areasFor(districtId, locale)`, types, `BD_AREAS` (import path `@technova/ui/areas`) |
| `packages/ui/src/data/bd-areas.data.ts` | Generated data. Do not edit by hand |
| `tools/geo/build_bd_areas.py` | Generator: `--dry-run` (report only), `--check` (exit 1 if the data file is stale) |
| `tools/geo/city_thanas.csv` | Metropolitan thanas (hand list, see sources) |
| `tools/geo/overrides.csv` | Small corrections to the upazila source, each with a reason |

**Counts:** 64 districts, **495 upazilas**, **107 city thanas** (Dhaka 50, Chattogram 15, Rajshahi 11, Gazipur 8, Khulna 8, Rangpur 6, Sylhet 5, Barishal 4).
Size: about 10.6 KB gzipped (minified), so it is one static module, not loaded per district.

## Sources and licences (retrieved 15 Dec 2026)

| Data | Source | Licence |
|---|---|---|
| Upazilas (EN + বাংলা) | [nuhil/bangladesh-geocode](https://github.com/nuhil/bangladesh-geocode), commit `c4b950b5cd2a65d42d75b12f7fad459e12777df6` (12 Nov 2026), `upazilas/upazilas.csv` and `districts/districts.csv` | MIT (© 2014 Nuhil Mehdy) |
| ↳ English names in that dataset | Bangladesh Bureau of Statistics geocodes, published as [COD-AB on HDX](https://data.humdata.org/dataset/cod-ab-bgd) (retrieved by the dataset 11 Nov 2026) | CC BY-IGO |
| ↳ Bangla names in that dataset | bangladesh.gov.bd district and upazila portals (collected 2019) | public information |
| Dhaka metropolitan thanas (DNCC + DSCC area) | Dhaka Metropolitan Police, [find your local police](https://dmp.gov.bd/find-your-local-police/) (49 stations) plus Hatirjheel (DMP's 50th thana, 2018; not on that page) | public information; robots.txt allows |
| Chattogram metropolitan thanas | Chattogram Metropolitan Police, [All Police Stations](https://cmp.gov.bd/old/index.php?cPath=295) | public information; robots.txt has no restrictions |
| Khulna metropolitan thanas (KMP) | Khulna District Portal, [ভৌগলিক পরিচিতি](https://khulna.gov.bd/pages/static-pages/69812047a31054345f1e0b98) (8 stations), cross-checked with KMP Commissioner Portal [এক নজরে](https://police.khulnadiv.gov.bd/pages/static-pages/6980f684a31054345f1ceb6e) (retrieved 15 Dec 2026; `kmp.police.gov.bd` returned HTTP 500) | public information; robots.txt has no Disallow rules |
| Rajshahi metropolitan thanas (RMP) | Rajshahi Metropolitan Police, [সকল ইউনিটসমূহ](https://rmp.gov.bd/pages/static-pages/695e3b08c4774958d7b7214e) (12 stations; retrieved 15 Dec 2026) | public information; robots.txt has no Disallow rules |
| Sylhet metropolitan thanas (SMP) | Sylhet Metropolitan Police Portal (linked from `smp.police.gov.bd`), [এক নজরে](https://police.sylhetdiv.gov.bd/pages/static-pages/696ca219c4774958d7b931b6) (6 stations; retrieved 15 Dec 2026) | public information; robots.txt 404 (no restrictions) |
| Barishal metropolitan thanas (BMP) | Barishal Metropolitan Police, [ইউনিট](https://bmp.police.gov.bd/unit) (4 stations; retrieved 15 Dec 2026) | public information; robots.txt allows (`Disallow:` empty) |
| Rangpur metropolitan thanas (RpMP) | Rangpur Metropolitan Police, [ইউনিট সমূহ](https://rpmp.gov.bd/index.php/home/units) (6 stations; retrieved 15 Dec 2026) | public information; robots.txt 404 (no restrictions) |
| Gazipur metropolitan thanas (GMP) | Gazipur Metropolitan Police, [gmp.gov.bd](https://gmp.gov.bd/) (`range-units/units_details.php?zone_id=1..8`, 8 stations; retrieved 15 Dec 2026) | public information; robots.txt 404 (no restrictions) |

Attribution: the MIT notice and the CC BY-IGO credit ("Bangladesh Bureau of Statistics, via OCHA HDX") are in
the generated file header and here. No site behind bot protection was used.

**Not included:** Mymensingh Metropolitan Police is not yet officially established by government gazette (the area remains under Mymensingh District Police, so customers pick `Mymensingh Sadar` or another upazila).
Thanas skipped because an upazila with the same name is already listed for that district: CMP's Karnaphuli (Chattogram), RMP's Paba (Rajshahi), and SMP's South Surma (already listed as `Dakkhin Surma` / `দক্ষিণ সুরমা` in Sylhet).

## Ids and order
- Upazila id: `<district>-<slug of English name>` (e.g. `barguna-amtali`); city thana id:
  `<district>-city-<slug>` (e.g. `dhaka-city-mirpur-model`). Ids are ASCII and stable: upazila ids come
  from the source's English name before overrides, city thana ids from the `slug` column, so fixing a label
  never changes an id.
- Order: city thanas first, then upazilas, each sorted by English name (also on `/bn`).
- `areasFor()` returns `{ value, label, group }`; `group` is `"city"` or `"upazila"`. The combobox lists
  city thanas then upazilas in this order, without group headings; a grouped list can use `group` later.

## Corrections applied to the source (`tools/geo/overrides.csv`)
| Upazila | Source | Used | Why |
|---|---|---|---|
| Cox's Bazar Sadar | Coxs Bazar Sadar | Cox's Bazar Sadar | apostrophe as in the district |
| Narayanganj Sadar | নারায়নগঞ্জ সদর | নারায়ণগঞ্জ সদর | match the district spelling |
| Munshiganj Sadar | মুন্সিগঞ্জ সদর | মুন্সীগঞ্জ সদর | match the district spelling |
| Shariatpur Sadar | শরিয়তপুর সদর | শরীয়তপুর সদর | match the district spelling |
| Keraniganj | কেরাণীগঞ্জ | কেরানীগঞ্জ | form on dhaka.gov.bd |
| Dupchanchia | দুপচাচিঁয়া | দুপচাঁচিয়া | chandrabindu on the wrong letter |

## Bangla spellings to review (localization specialist)
**City thanas:** DMP, CMP, SMP and GMP had no official Bangla list on the retrieved pages, so common
forms were used; KMP, RMP, BMP and RpMP had official Bangla lists (with minor portal typos/variants
normalized). Most likely to need a look:
- DMP / CMP: ভাষানটেক (or ভাসানটেক), কোতোয়ালী (or কোতোয়ালি), কামরাঙ্গীরচর, তেজগাঁও শিল্পাঞ্চল, শেরেবাংলা নগর,
  দারুস সালাম, গেন্ডারিয়া, বায়েজিদ বোস্তামী, আকবরশাহ, ডবলমুরিং.
- KMP: খানজাহান আলী (portal writes খানজাহানআলী), কোতোয়ালী (portal writes কোতয়ালী), হরিণটানা (portal typo হড়িণটানা), লবণচরা (portal writes লবনচড়া).
- RMP: কাটাখালি (from `rmp.gov.bd`; also কাটাখালী), শাহমখদুম (or শাহ মখদুম).
- SMP: বিমানবন্দর (or এয়ারপোর্ট), কোতোয়ালী মডেল, শাহপরাণ.
- RpMP: কোতয়ালী (from `rpmp.gov.bd`; or কোতোয়ালী).
- GMP: কোনাবাড়ী (or কোনাবাড়ি), পূবাইল (or পুবাইল), বাসন, গাছা, সদর.

**Upazilas (source form, possible official form):** লক্ষীছড়ি (লক্ষ্মীছড়ি), সীতাকুন্ড (সীতাকুণ্ড),
হরিণাকুন্ডু (হরিণাকুণ্ডু), গংগাচড়া (গঙ্গাচড়া), টুংগীপাড়া (টুঙ্গিপাড়া), টংগীবাড়ি (টঙ্গীবাড়ি),
বোরহান উদ্দিন (বোরহানউদ্দিন), ওসমানী নগর (ওসমানীনগর), তেতুলিয়া (তেঁতুলিয়া), তালতলি (তালতলী),
কাঠালিয়া (কাঁঠালিয়া), বরিশাল সদর (English has "(Kotwali)"), নেছারাবাদ (English has "(Swarupkathi)").

Fix a spelling by adding a row to `tools/geo/overrides.csv` (upazilas) or editing `city_thanas.csv`, then run
`python3 tools/geo/build_bd_areas.py` and the `packages/ui` tests.

Delivery fees stay district-based; this list does not change pricing.
