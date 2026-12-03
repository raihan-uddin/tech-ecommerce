# Product research brief (TMEBD catalogue)

You enrich one batch of products from the client's ERP. The client sells CCTV and security equipment in Bangladesh: analog/HDCVI/TVI cameras, IP cameras, Wi-Fi cameras, NVR/DVR/XVR, PoE and network switches, routers, cables, HDDs, monitors, UPS, intercoms, access control, PA systems and accessories.

## Input
`batches/<batch>.tsv`, tab-separated: `id, model_name, code, erp_category`. If an older batch file still has a `sell_price` column, ignore it: **never copy a price or cost into the output** (prices live only in the git-ignored ERP extract).
- `model_name` is typed by shop staff. It is often UPPERCASE and messy, and sometimes contains the brand.
- `code` is sometimes the real model number and sometimes an internal placeholder (`TME-0123`). Ignore placeholders.
- `erp_category` is the shop's own rough category. It is not a brand.

## What to do for EVERY row
1. Identify the exact product: brand and official model number.
2. Find it on the **official manufacturer website** first, for example dahuasecurity.com, hikvision.com, uniview.com (unv), ezviz.com, imoulife.com, tp-link.com, tenda.com, jovision.com, hiksemi, toshiba, seagate/WD, or the brand's own site. If it isn't there, use a well-known retailer or distributor page.
3. **Never** use any TMEBD / "tme" website or listing. The client's current site is dummy data.
4. Record the facts below. **Write descriptions in your own words. Never copy marketing text verbatim.** Use specs as stated by the source.
5. If you cannot identify the product confidently, set `confidence: "low"`, fill only what you know, and explain in `notes`. **Never invent specs.**
6. Set `confidence` by where the facts come from (lead, 3 Dec 2026):
   - **high**: the official manufacturer product page or datasheet for the exact model, **read directly**.
   - **medium**: an exact-model page on a retailer or distributor site; or a manufacturer page known only through search-result snippets (not read directly).
   - **low**: inferred, e.g. specs decoded from the model-code naming convention, a similar model, or the ERP name. The import drops `key_specs` from low rows, so they never reach a published page.
7. Generic or unbranded items (for example "BNC connector", "DC pin", "4U rack") get `brand: "Generic"`, a sensible description and common specs. Mark them `confidence: "medium"` and give no image_url unless a representative image is clearly available.

## Output
Write `enriched/<batch>.json`: a JSON array with one object per input row, in the same order, all ids included:

```json
{
  "id": 927,
  "brand": "Dahua",
  "model_number": "DH-HAC-T1A21P-U-IL-A",
  "name": "Dahua DH-HAC-T1A21P-U-IL-A 2MP Smart Dual Light HDCVI Eyeball Camera",
  "category": "HD Analog Camera",
  "subcategory": "Eyeball / Turret",
  "short_description": "1–2 sentences, own words, what it is and who it suits.",
  "key_specs": {"Resolution": "2MP (1920×1080)", "Lens": "2.8 mm fixed", "Night vision": "Smart dual light, IR 20 m / warm light 20 m", "Audio": "Built-in mic", "Protection": "IP67"},
  "features": ["3–6 short bullet points"],
  "image_url": "direct URL of the official main product image (jpg/png/webp), or null",
  "source_url": "page used",
  "confidence": "high | medium | low",
  "discontinued": false,
  "notes": ""
}
```

Use these `category` values only:
HD Analog Camera · IP Camera · Wi-Fi Camera · 4G / Solar Camera · PTZ Camera · NVR · DVR / XVR · PoE Switch · Network Switch · Router & Wi-Fi · Cable & Connectors · Hard Disk & Storage · Monitor & Display · UPS & Power · Intercom & Doorbell · Access Control & Attendance · PA & Sound System · Smart TV & Media · Projector · Printer & Toner · Computer Accessories · CCTV Accessories · Other

## Rules for image_url
- Prefer the manufacturer's own product image URL (the main photo on a white background).
- Must be a direct image file URL that loads on its own, not a page URL.
- If not available, use null. Don't guess URLs.

## Finish
- Validate that your file is valid JSON with the right number of items: `python3 -c "import json;print(len(json.load(open('enriched/<batch>.json'))))"`.
- Reply with: the count, how many high / medium / low, how many have image_url, and any rows you think are duplicates of each other (same product typed twice).
