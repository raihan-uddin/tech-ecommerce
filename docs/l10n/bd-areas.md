# Upazila / Thana list (checkout address)

Issue #1285. Data for the checkout's "Upazila / Thana" select, keyed by the district ids in
`packages/ui/src/data/bd-geo.ts`.

| File | What |
|---|---|
| `packages/ui/src/data/bd-areas.ts` | `areasFor(districtId, locale)`, types, `BD_AREAS` (import path `@technova/ui/areas`) |
| `packages/ui/src/data/bd-areas.data.ts` | Generated data. Do not edit by hand |
| `tools/geo/build_bd_areas.py` | Generator: `--dry-run` (report only), `--check` (exit 1 if the data file is stale) |
| `tools/geo/city_thanas.csv` | Metropolitan thanas (hand list, see sources) |
| `tools/geo/overrides.csv` | Small corrections to the upazila source, each with a reason |

**Counts:** 64 districts, **495 upazilas**, **65 city thanas** (Dhaka 50, Chattogram 15).
Size: about 10.6 KB gzipped (minified), so it is one static module, not loaded per district.

## Sources and licences (retrieved 15 Dec 2026)

| Data | Source | Licence |
|---|---|---|
| Upazilas (EN + বাংলা) | [nuhil/bangladesh-geocode](https://github.com/nuhil/bangladesh-geocode), commit `c4b950b5cd2a65d42d75b12f7fad459e12777df6` (12 Nov 2026), `upazilas/upazilas.csv` and `districts/districts.csv` | MIT (© 2014 Nuhil Mehdy) |
| ↳ English names in that dataset | Bangladesh Bureau of Statistics geocodes, published as [COD-AB on HDX](https://data.humdata.org/dataset/cod-ab-bgd) (retrieved by the dataset 11 Nov 2026) | CC BY-IGO |
| ↳ Bangla names in that dataset | bangladesh.gov.bd district and upazila portals (collected 2019) | public information |
| Dhaka metropolitan thanas (DNCC + DSCC area) | Dhaka Metropolitan Police, [find your local police](https://dmp.gov.bd/find-your-local-police/) (49 stations) plus Hatirjheel (DMP's 50th thana, 2018; not on that page) | public information; robots.txt allows |
| Chattogram metropolitan thanas | Chattogram Metropolitan Police, [All Police Stations](https://cmp.gov.bd/old/index.php?cPath=295) | public information; robots.txt has no restrictions |

Attribution: the MIT notice and the CC BY-IGO credit ("Bangladesh Bureau of Statistics, via OCHA HDX") are in
the generated file header and here. No site behind bot protection was used.

**Not included (yet):** metropolitan thanas of Khulna, Rajshahi, Sylhet, Barishal, Rangpur, Gazipur and
Mymensingh. No official list was checked in this pass; customers there pick their upazila (for example
"Khulna" district → "Dighalia"), and the city corporation areas fall under the Sadar upazilas.
CMP's Karnaphuli thana is left out because Karnaphuli is already listed as an upazila of Chattogram.

## Ids and order
- Upazila id: `<district>-<slug of English name>` (e.g. `barguna-amtali`); city thana id:
  `<district>-city-<slug>` (e.g. `dhaka-city-mirpur-model`). Ids are ASCII and stable: upazila ids come
  from the source's English name before overrides, city thana ids from the `slug` column, so fixing a label
  never changes an id.
- Order: city thanas first, then upazilas, each sorted by English name (also on `/bn`).
- `areasFor()` returns `{ value, label, group }`; `group` is `"city"` or `"upazila"`. The UI kit `Select` has
  no option groups, so the labels carry no prefix; a grouped select can use `group` later.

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
**City thanas:** all 65 Bangla names in `tools/geo/city_thanas.csv` are the common forms; no official
Bangla list was found on the DMP or CMP sites (DMP's Bangla beat PDF has no text layer). Most likely to need a
look: ভাষানটেক (or ভাসানটেক), কোতোয়ালী (or কোতোয়ালি), কামরাঙ্গীরচর, তেজগাঁও শিল্পাঞ্চল, শেরেবাংলা নগর,
দারুস সালাম, গেন্ডারিয়া, বায়েজিদ বোস্তামী, আকবরশাহ, ডবলমুরিং.

**Upazilas (source form, possible official form):** লক্ষীছড়ি (লক্ষ্মীছড়ি), সীতাকুন্ড (সীতাকুণ্ড),
হরিণাকুন্ডু (হরিণাকুণ্ডু), গংগাচড়া (গঙ্গাচড়া), টুংগীপাড়া (টুঙ্গিপাড়া), টংগীবাড়ি (টঙ্গীবাড়ি),
বোরহান উদ্দিন (বোরহানউদ্দিন), ওসমানী নগর (ওসমানীনগর), তেতুলিয়া (তেঁতুলিয়া), তালতলি (তালতলী),
কাঠালিয়া (কাঁঠালিয়া), বরিশাল সদর (English has "(Kotwali)"), নেছারাবাদ (English has "(Swarupkathi)").

Fix a spelling by adding a row to `tools/geo/overrides.csv` (upazilas) or editing `city_thanas.csv`, then run
`python3 tools/geo/build_bd_areas.py` and the `packages/ui` tests.

Delivery fees stay district-based; this list does not change pricing.
