// Small, made-up fixtures: no real prices, costs or client data.
import { loadBrands } from "../src/brand.ts";
import { loadCategoryConfig } from "../src/category.ts";
import { parseCsv } from "../src/csv.ts";
import type { ErpRow, SnapshotProduct } from "../src/extract.ts";
import { toSnapshotProduct } from "../src/extract.ts";
import type { Research, StorePolicy } from "../src/merge.ts";

export const placeholder = /^PH-\d+$/;

export const policy: StorePolicy = {
  excludeErpCategories: ["PROJECTOR RENT"],
  metreName: /\bCABLE\b|\bCAT[ -]?6\b/i,
  codeTypo: /(?<=^DS-2C[ED]\w*[A-Z])O(?=T)/,
  skuFallbackPrefix: "PH-",
  publishRequiresPhoto: false,
};

export const brands = loadBrands(
  parseCsv(`brand,aliases,model_pattern
Hikvision,HIKVISION;HIK,^DS-(2C|7\\d)
Dahua,DAHUA,^DH-
Uniview,UNIVIEW;UNV,^IPC\\d{4}
Western Digital,WD;WESTERN DIGITAL,
TP-Link,TP-LINK;TP LINK,
`),
);

export const categories = loadCategoryConfig(
  parseCsv(`handle,parent,name_en,research_category
cctv-camera,,CCTV Camera,
ip-camera,cctv-camera,IP Camera,IP Camera
hd-analog-camera,cctv-camera,HD Analog Camera,HD Analog Camera
recorder,,Recorder,
nvr,recorder,NVR,NVR
accessories,,Accessories,
cctv-accessories,accessories,CCTV Accessories,CCTV Accessories
`),
  parseCsv(`erp_category,category_handle,refine,note
CCTV,cctv-camera,yes,mixed
NVR,nvr,no,
CCTV ACCESSORIES,cctv-accessories,no,
PROJECTOR RENT,cctv-accessories,no,
`),
  parseCsv(`pattern,category_handle,note
\\bNVR,nvr,
DS-2CE|\\bHAC-,hd-analog-camera,
DS-2CD|\\bIPC\\d,ip-camera,
`),
);

export function erpRow(over: Partial<ErpRow> = {}): ErpRow {
  return {
    id: 1,
    item_id: 2,
    model_name: "  DAHUA  DH-IPC-HFW1230S  2MP BULLET ",
    code: "DH-IPC-HFW1230S",
    erp_category: "CCTV ",
    sell_price: "1000.00",
    purchase_price: "800.00",
    warranty: null,
    image: null,
    stock: "-3",
    sold_120d: "4",
    ...over,
  };
}

export function snap(over: Partial<ErpRow> = {}): SnapshotProduct {
  return toSnapshotProduct(erpRow(over), placeholder);
}

export function research(over: Partial<Research> = {}): Research {
  return {
    id: 1,
    brand: "Dahua",
    model_number: "DH-IPC-HFW1230S",
    name: "Dahua DH-IPC-HFW1230S 2MP IR Bullet Network Camera",
    category: "IP Camera",
    subcategory: "Bullet",
    short_description: "A 2MP bullet camera for small sites.",
    key_specs: { Resolution: "2MP" },
    features: ["IR night vision"],
    image_url: "https://example.com/cam.png",
    source_url: "https://example.com/cam",
    confidence: "high",
    discontinued: false,
    notes: "",
    erp_sell_price: "1000.00",
    ...over,
  };
}
